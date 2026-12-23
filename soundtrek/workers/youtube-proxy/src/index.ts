import { Innertube } from "youtubei.js/cf-worker";
import { isBlockedVideo } from "../../../src/utils/blockedVideos";
import { findOstVideo, CONFIDENT, type OstVideo } from "../../../src/utils/ostVideo";

export interface Env {
  YOUTUBE_CACHE: KVNamespace;
  YOUTUBE_API_KEY: string;
  SUPABASE_URL: string;
  SUPABASE_ANON_KEY: string;
  // IGDB (via Twitch OAuth) — used by the admin "Import from IGDB" flow, which
  // mirrors scripts/ingest.ts. Set with `wrangler secret put TWITCH_CLIENT_ID`
  // and `wrangler secret put TWITCH_CLIENT_SECRET`.
  TWITCH_CLIENT_ID: string;
  TWITCH_CLIENT_SECRET: string;
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    if (url.pathname === "/catalog") {
      return catalog(env);
    }

    // Admin "Import from IGDB" — search IGDB for games by name (mirrors the
    // metadata parsing in scripts/ingest.ts).
    if (url.pathname === "/igdb-search") {
      const q = url.searchParams.get("q") ?? "";
      return igdbSearch(q, env);
    }

    // Admin "Surprise me" — a random recent indie game to add.
    if (url.pathname === "/igdb-random-indie") {
      return igdbRandomIndie(env);
    }

    // Admin "Import from IGDB" — find a YouTube OST playlist (mirrors
    // searchYouTube in scripts/ingest.ts) and full-OST video (enrich-video-ids.ts).
    if (url.pathname === "/youtube-search") {
      const q = url.searchParams.get("q") ?? "";
      return youtubeSearch(q, env);
    }

    // Admin "Composer Bios" — artist photo candidates. Deezer's API is public
    // but sends no CORS headers, so the browser can't call it directly.
    if (url.pathname === "/deezer-artists") {
      const q = url.searchParams.get("q") ?? "";
      return deezerArtists(q);
    }

    const infoMatch = url.pathname.match(/^\/playlist-info\/([A-Za-z0-9_-]+)$/);
    if (infoMatch) {
      return playlistInfo(infoMatch[1], env);
    }

    const videoInfoMatch = url.pathname.match(/^\/video-info\/([A-Za-z0-9_-]+)$/);
    if (videoInfoMatch) {
      return videoInfo(videoInfoMatch[1], env);
    }

    const match = url.pathname.match(/^\/playlist\/([A-Za-z0-9_-]+)$/);
    if (!match) {
      return new Response("Not found", { status: 404, headers: CORS_HEADERS });
    }

    const playlistId = match[1];
    // Version suffix (v2) busts entries cached before spam-video filtering.
    const cacheKey = `playlist:v2:${playlistId}`;

    const cached = await env.YOUTUBE_CACHE.get(cacheKey);
    if (cached) {
      return new Response(cached, {
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/json",
          "Cache-Control": "public, max-age=86400",
        },
      });
    }

    const items: { videoId: string; title: string; unavailable: boolean }[] = [];
    let pageToken: string | undefined;

    do {
      const pageUrl = new URL(
        "https://www.googleapis.com/youtube/v3/playlistItems",
      );
      pageUrl.searchParams.set("part", "snippet");
      pageUrl.searchParams.set("playlistId", playlistId);
      pageUrl.searchParams.set("maxResults", "50");
      pageUrl.searchParams.set("key", env.YOUTUBE_API_KEY);
      if (pageToken) pageUrl.searchParams.set("pageToken", pageToken);

      const ytRes = await fetch(pageUrl.toString());
      if (!ytRes.ok) {
        return new Response("Upstream error", {
          status: ytRes.status,
          headers: CORS_HEADERS,
        });
      }

      const data = (await ytRes.json()) as {
        items?: any[];
        nextPageToken?: string;
      };

      for (const item of data.items ?? []) {
        const videoId = item.snippet.resourceId.videoId as string;
        // Spam injected into third-party playlists — drop it entirely rather
        // than flagging it, since it's only "unavailable" while set private.
        if (isBlockedVideo(videoId, item.snippet.videoOwnerChannelId)) continue;
        const title = item.snippet.title as string;
        const unavailable =
          title === "Deleted video" || title === "Private video";
        items.push({ videoId, title, unavailable });
      }

      pageToken = data.nextPageToken;
    } while (pageToken);

    const body = JSON.stringify(items);
    await env.YOUTUBE_CACHE.put(cacheKey, body, { expirationTtl: 86400 });

    return new Response(body, {
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "application/json",
        "Cache-Control": "public, max-age=86400",
      },
    });
  },
};

// Soundtracks catalog, cached in KV so Supabase egress is ~1 fetch per day
// instead of ~2MB per visitor. Public data only — no auth is forwarded, so
// nothing user-specific can ever end up in the shared cache. Admin pages
// bypass this entirely and read Supabase directly (see loadAll's fresh flag).
//
// The full refetch (~2.5MB) happens once a day. In between, an hourly row
// count (a HEAD request: no body) refetches early when soundtracks are added
// or removed, so new ones still show up within the hour. Edits to existing
// rows (and like counts) can lag by up to a day; bump CATALOG_KEY to force
// an immediate refresh.
const CATALOG_KEY = "catalog:v2"; // v2: list columns instead of select=*
const CATALOG_MAX_AGE = 24 * 3600; // full refetch at least once a day
const CATALOG_CHECK_INTERVAL = 3600; // row-count check at most once an hour
const CATALOG_BROWSER_TTL = 900; // repeat visitors skip the worker too

// Kept in step with SOUNDTRACK_LIST_COLUMNS in src/lib/supabase.ts: every
// column a card or the player needs. The browser's catalog consumers (explore
// menu, games, search) read nothing else; the full row is only needed by the
// soundtrack page and the admin, which query Supabase themselves.
const CATALOG_COLUMNS =
  "id,slug,game_title,studio,composers,console,release_year,cover_image_url,cover_image_url_hd,youtube_playlist_id,youtube_video_id,source_type,spotify_id,spotify_type,streaming_links,genre_tags,theme_tags,likes,rating_count,total_likes,created_at";

interface CatalogMeta {
  count: number; // rows in the table at the last full fetch
  fetchedAt: number; // ms: last full fetch
  checkedAt: number; // ms: last time the count was confirmed unchanged
}

class UpstreamError extends Error {
  constructor(readonly status: number) {
    super(`Supabase HTTP ${status}`);
  }
}

function supabaseHeaders(env: Env): Record<string, string> {
  return {
    apikey: env.SUPABASE_ANON_KEY,
    Authorization: `Bearer ${env.SUPABASE_ANON_KEY}`,
  };
}

async function catalog(env: Env): Promise<Response> {
  const now = Date.now();
  const { value: cached, metadata } =
    await env.YOUTUBE_CACHE.getWithMetadata<CatalogMeta>(CATALOG_KEY);

  try {
    if (cached && metadata && now - metadata.fetchedAt < CATALOG_MAX_AGE * 1000) {
      if (now - metadata.checkedAt < CATALOG_CHECK_INTERVAL * 1000) {
        return catalogResponse(cached);
      }
      if ((await countSoundtracks(env)) === metadata.count) {
        await env.YOUTUBE_CACHE.put(CATALOG_KEY, cached, {
          metadata: { ...metadata, checkedAt: now } satisfies CatalogMeta,
          expirationTtl: CATALOG_MAX_AGE * 2,
        });
        return catalogResponse(cached);
      }
    }

    const rows = await fetchCatalogRows(env);
    const body = JSON.stringify(rows);
    await env.YOUTUBE_CACHE.put(CATALOG_KEY, body, {
      metadata: { count: rows.length, fetchedAt: now, checkedAt: now } satisfies CatalogMeta,
      // Outlives CATALOG_MAX_AGE so a stale copy can still be served if
      // Supabase is down when the daily refetch comes due.
      expirationTtl: CATALOG_MAX_AGE * 2,
    });
    return catalogResponse(body);
  } catch (e) {
    // Serve the stale copy rather than fail: the browser's fallback is to
    // download every row from Supabase itself, which is what this avoids.
    if (cached) return catalogResponse(cached);
    const status = e instanceof UpstreamError ? e.status : 502;
    return new Response("Upstream error", { status, headers: CORS_HEADERS });
  }
}

// Exact row count from a HEAD request: PostgREST returns it in Content-Range
// ("*/3018") with no body.
async function countSoundtracks(env: Env): Promise<number> {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/soundtracks?select=id`, {
    method: "HEAD",
    headers: { ...supabaseHeaders(env), Prefer: "count=exact" },
  });
  if (!res.ok) throw new UpstreamError(res.status);
  const total = Number(res.headers.get("Content-Range")?.split("/")[1]);
  if (!Number.isFinite(total)) throw new UpstreamError(502);
  return total;
}

async function fetchCatalogRows(env: Env): Promise<unknown[]> {
  // PostgREST caps responses at 1000 rows — page through like the client did.
  const PAGE = 1000;
  const rows: unknown[] = [];
  for (let from = 0; ; from += PAGE) {
    const res = await fetch(
      `${env.SUPABASE_URL}/rest/v1/soundtracks?select=${CATALOG_COLUMNS}&order=created_at.asc,id.asc`,
      { headers: { ...supabaseHeaders(env), Range: `${from}-${from + PAGE - 1}` } },
    );
    if (!res.ok) throw new UpstreamError(res.status);
    const page = (await res.json()) as unknown[];
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

function catalogResponse(body: string): Response {
  return new Response(body, {
    headers: {
      ...CORS_HEADERS,
      "Content-Type": "application/json",
      "Cache-Control": `public, max-age=${CATALOG_BROWSER_TTL}`,
    },
  });
}

// Playlist metadata (title, item count) — used by the admin link checker.
// Cached briefly so repeated checks are cheap but corrections show up fast.
// Deezer artist search → { results: [{ id, name, fans, picture }] } for the
// admin composer image picker. Artists without a real photo are dropped —
// Deezer serves a generic silhouette for those, recognisable by an empty
// image hash ("/images/artist//").
async function deezerArtists(query: string): Promise<Response> {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: {
        ...CORS_HEADERS,
        "Content-Type": "application/json",
        ...(status === 200 ? { "Cache-Control": "public, max-age=86400" } : {}),
      },
    });

  const q = query.trim();
  if (!q) return json({ error: "missing query" }, 400);

  try {
    const res = await fetch(
      `https://api.deezer.com/search/artist?q=${encodeURIComponent(q)}&limit=10`,
    );
    if (!res.ok) return json({ error: `Deezer HTTP ${res.status}` }, 502);
    const data = (await res.json()) as {
      data?: { id: number; name: string; nb_fan: number; picture_xl?: string }[];
      error?: { message?: string };
    };
    if (data.error) return json({ error: data.error.message ?? "Deezer error" }, 502);

    const results = (data.data ?? [])
      .filter((a) => a.picture_xl && !a.picture_xl.includes("/images/artist//"))
      .map((a) => ({ id: a.id, name: a.name, fans: a.nb_fan, picture: a.picture_xl! }));
    return json({ results });
  } catch {
    return json({ error: "Deezer unreachable" }, 502);
  }
}

async function playlistInfo(playlistId: string, env: Env): Promise<Response> {
  const cacheKey = `playlist-info:${playlistId}`;

  const cached = await env.YOUTUBE_CACHE.get(cacheKey);
  if (cached) {
    return new Response(cached, {
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const apiUrl = new URL("https://www.googleapis.com/youtube/v3/playlists");
  apiUrl.searchParams.set("part", "snippet,contentDetails");
  apiUrl.searchParams.set("id", playlistId);
  apiUrl.searchParams.set("key", env.YOUTUBE_API_KEY);

  const ytRes = await fetch(apiUrl.toString());
  if (!ytRes.ok) {
    return new Response("Upstream error", {
      status: ytRes.status,
      headers: CORS_HEADERS,
    });
  }

  const data = (await ytRes.json()) as { items?: any[] };
  const item = data.items?.[0];
  if (!item) {
    // Valid response but no such playlist — deleted or private.
    return new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const body = JSON.stringify({
    title: item.snippet.title as string,
    channel: item.snippet.channelTitle as string,
    itemCount: item.contentDetails?.itemCount as number | undefined,
  });
  await env.YOUTUBE_CACHE.put(cacheKey, body, { expirationTtl: 3600 });

  return new Response(body, {
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

// Video metadata (title, channel, duration) — used by the admin link checker.
// oEmbed can't provide duration, so this goes through the Data API instead.
async function videoInfo(videoId: string, env: Env): Promise<Response> {
  const cacheKey = `video-info:${videoId}`;

  const cached = await env.YOUTUBE_CACHE.get(cacheKey);
  if (cached) {
    return new Response(cached, {
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const apiUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
  apiUrl.searchParams.set("part", "snippet,contentDetails");
  apiUrl.searchParams.set("id", videoId);
  apiUrl.searchParams.set("key", env.YOUTUBE_API_KEY);

  const ytRes = await fetch(apiUrl.toString());
  if (!ytRes.ok) {
    return new Response("Upstream error", {
      status: ytRes.status,
      headers: CORS_HEADERS,
    });
  }

  const data = (await ytRes.json()) as { items?: any[] };
  const item = data.items?.[0];
  if (!item) {
    // Valid response but no such video — deleted or private.
    return new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const body = JSON.stringify({
    title: item.snippet.title as string,
    channel: item.snippet.channelTitle as string,
    duration: item.contentDetails?.duration as string | undefined,
  });
  await env.YOUTUBE_CACHE.put(cacheKey, body, { expirationTtl: 3600 });

  return new Response(body, {
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

// ── IGDB import (mirrors scripts/ingest.ts) ─────────────────────────────────
//
// The admin "Add Soundtrack" page uses these to auto-fill the form from IGDB +
// YouTube, exactly as the bulk ingest script does — just for one manually named
// game at a time. Parsing logic below is kept in lockstep with ingest.ts.

interface IGDBGame {
  id: number;
  name: string;
  rating?: number;
  rating_count?: number;
  first_release_date?: number;
  cover?: { url: string };
  platforms?: { name: string }[];
  genres?: { name: string; id: number }[];
  involved_companies?: {
    company: { id: number; name: string };
    developer: boolean;
    publisher: boolean;
    porting?: boolean;
    supporting?: boolean;
  }[];
}

// Every credited company with its roles, in IGDB's order: the shape the
// set_soundtrack_credits database function takes (scripts/igdb-companies.ts).
function parseCompanies(game: IGDBGame) {
  return (game.involved_companies ?? [])
    .filter((c) => c.company?.name)
    .map((c) => ({
      igdb_id: c.company.id,
      name: c.company.name,
      developer: !!c.developer,
      publisher: !!c.publisher,
      porting: !!c.porting,
      supporting: !!c.supporting,
    }));
}

// Bayesian weighted rating: pulls low-vote games toward the mean (C=70, m=500).
function computePopularity(
  rating: number | undefined,
  ratingCount: number | undefined,
): number | null {
  if (!rating || !ratingCount) return null;
  const C = 70;
  const m = 500;
  return (ratingCount / (ratingCount + m)) * rating + (m / (ratingCount + m)) * C;
}

function parseCoverUrl(coverUrl: string): string {
  return `https:${coverUrl.replace("t_thumb", "t_cover_big")}`;
}

function parseCoverUrlHd(coverUrl: string): string {
  return `https:${coverUrl.replace("t_thumb", "t_cover_big_2x")}`;
}

function parseDeveloper(game: IGDBGame): string {
  const dev = game.involved_companies?.find((c) => c.developer);
  const pub = game.involved_companies?.find((c) => c.publisher);
  return dev?.company.name ?? pub?.company.name ?? "Unknown";
}

function parsePlatform(game: IGDBGame): string {
  const platforms = game.platforms?.map((p) => p.name) ?? [];
  const console_ = platforms.find(
    (p) => !["PC", "Mac", "Linux", "Android", "iOS"].includes(p),
  );
  return console_ ?? platforms[0] ?? "Unknown";
}

function parseReleaseYear(game: IGDBGame): number {
  if (!game.first_release_date) return 0;
  return new Date(game.first_release_date * 1000).getFullYear();
}

// Twitch app-access token, cached in KV. IGDB tokens live ~60 days; we cache
// for whatever expires_in reports, minus a buffer, so we mint one rarely.
async function getIGDBToken(env: Env, forceRefresh = false): Promise<string> {
  if (!forceRefresh) {
    const cached = await env.YOUTUBE_CACHE.get("igdb-token");
    if (cached) return cached;
  }

  const res = await fetch(
    `https://id.twitch.tv/oauth2/token?client_id=${env.TWITCH_CLIENT_ID}&client_secret=${env.TWITCH_CLIENT_SECRET}&grant_type=client_credentials`,
    { method: "POST" },
  );
  const data = (await res.json()) as {
    access_token?: string;
    expires_in?: number;
    message?: string;
  };
  if (!data.access_token) {
    throw new Error(`Failed to get IGDB token: ${data.message ?? `HTTP ${res.status}`}`);
  }

  const ttl = Math.max((data.expires_in ?? 3600) - 3600, 300);
  await env.YOUTUBE_CACHE.put("igdb-token", data.access_token, {
    expirationTtl: ttl,
  });
  return data.access_token;
}

// POST an Apicalypse query to IGDB. A cached token can be revoked long before
// its KV entry expires (secret rotated, Twitch-side invalidation), which would
// otherwise 401 every request until the TTL ran out — so on 401 we mint a
// fresh token and retry once.
async function igdbFetch<T>(
  env: Env,
  endpoint: string,
  body: string,
): Promise<T | { error: string }> {
  const send = (token: string) =>
    fetch(`https://api.igdb.com/v4/${endpoint}`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Client-ID": env.TWITCH_CLIENT_ID,
        "Content-Type": "text/plain",
      },
      body,
    });

  try {
    let r = await send(await getIGDBToken(env));
    if (r.status === 401) r = await send(await getIGDBToken(env, true));
    if (!r.ok) {
      const detail = (await r.text()).slice(0, 200);
      return { error: `IGDB request failed: ${r.status} ${detail}`.trim() };
    }
    return (await r.json()) as T;
  } catch (e) {
    return { error: (e as Error).message };
  }
}

// Shared field selection + row mapping so /igdb-search and /igdb-random-indie
// return an identical candidate shape (mirrors scripts/ingest.ts).
const IGDB_FIELDS = `fields name, rating, rating_count, first_release_date, cover.url,
         platforms.name, genres.name, genres.id,
         involved_companies.company.id,
         involved_companies.company.name,
         involved_companies.developer,
         involved_companies.publisher,
         involved_companies.porting,
         involved_companies.supporting;`;

function mapIgdbGame(game: IGDBGame) {
  return {
    igdb_id: game.id,
    game_title: game.name,
    studio: parseDeveloper(game),
    companies: parseCompanies(game),
    console: parsePlatform(game),
    release_year: parseReleaseYear(game),
    cover_image_url: game.cover ? parseCoverUrl(game.cover.url) : null,
    cover_image_url_hd: game.cover ? parseCoverUrlHd(game.cover.url) : null,
    genre_tags: game.genres?.map((g) => g.name.toLowerCase()) ?? [],
    rating: game.rating ?? null,
    rating_count: game.rating_count ?? null,
    popularity: computePopularity(game.rating, game.rating_count),
  };
}

async function igdbSearch(query: string, env: Env): Promise<Response> {
  const q = query.trim();
  if (!q) {
    return new Response(JSON.stringify({ error: "missing query" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) {
    return new Response(
      JSON.stringify({ error: "IGDB credentials not configured on worker" }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }

  // Short KV cache so repeat searches don't hammer IGDB. Keyed on the raw query.
  // Version suffix busts older entries (v2: stopword fallback; v3: companies).
  const cacheKey = `igdb-search:v3:${q.toLowerCase()}`;
  const cached = await env.YOUTUBE_CACHE.get(cacheKey);
  if (cached) {
    return new Response(cached, {
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  const escaped = q.replace(/["\\]/g, "\\$&");

  const runQuery = (body: string) => igdbFetch<IGDBGame[]>(env, "games", body);

  // Primary: `search` ranks by relevance (no `sort` allowed alongside it).
  // version_parent = null drops editions/ports so we surface the base game.
  let games = await runQuery(`
    search "${escaped}";
    ${IGDB_FIELDS}
    where version_parent = null;
    limit 12;
  `.trim());

  if (!Array.isArray(games)) {
    return new Response(JSON.stringify({ error: games.error }), {
      status: 502,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // IGDB's full-text `search` silently strips common stopwords, so single-word
  // titles that ARE stopwords ("Below", "Inside", "Control", "Journey", "Limbo")
  // return nothing. Fall back to a substring match (not stopword-filtered),
  // pulling the most-rated matches, then float exact/prefix name matches to top.
  if (games.length === 0) {
    const fallback = await runQuery(`
      ${IGDB_FIELDS}
      where name ~ *"${escaped}"* & version_parent = null;
      sort rating_count desc;
      limit 20;
    `.trim());
    if (Array.isArray(fallback)) {
      const ql = q.toLowerCase();
      const tier = (g: IGDBGame) => {
        const n = g.name.toLowerCase();
        if (n === ql) return 0;
        if (n.startsWith(ql)) return 1;
        return 2;
      };
      games = fallback
        .sort((a, b) => tier(a) - tier(b) || (b.rating_count ?? 0) - (a.rating_count ?? 0))
        .slice(0, 12);
    }
  }

  const results = games.map(mapIgdbGame);

  const out = JSON.stringify({ results });
  await env.YOUTUBE_CACHE.put(cacheKey, out, { expirationTtl: 3600 });

  return new Response(out, {
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}

// A random recent indie game (genre 32) that plausibly has an OST — filtered to
// ones with a cover and some ratings, released in the last few years. Randomness
// comes from a random offset into the matching set; never cached so each call
// returns something different. The frontend skips any already in our catalog.
async function igdbRandomIndie(env: Env): Promise<Response> {
  if (!env.TWITCH_CLIENT_ID || !env.TWITCH_CLIENT_SECRET) {
    return new Response(
      JSON.stringify({ error: "IGDB credentials not configured on worker" }),
      { status: 500, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }

  const INDIE_GENRE = 32;
  const MIN_RATING_COUNT = 5;
  const now = Math.floor(Date.now() / 1000);
  const windowStart = now - 5 * 365 * 24 * 3600; // last ~5 years = "new"
  const where =
    `genres = (${INDIE_GENRE}) & cover != null & version_parent = null` +
    ` & first_release_date != null & first_release_date < ${now}` +
    ` & first_release_date > ${windowStart} & rating_count >= ${MIN_RATING_COUNT}`;

  const igdb = <T>(endpoint: string, body: string) => igdbFetch<T>(env, endpoint, body);

  const LIMIT = 20;

  // How many games match, so we can land on a random window within the set.
  const countRes = await igdb<{ count: number }>("games/count", `where ${where};`);
  if (!("count" in countRes)) {
    return new Response(JSON.stringify({ error: countRes.error }), {
      status: 502,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }
  const total = countRes.count;
  const maxOffset = Math.max(0, total - LIMIT);
  const offset = Math.floor(Math.random() * (maxOffset + 1));

  const games = await igdb<IGDBGame[]>(
    "games",
    `${IGDB_FIELDS} where ${where}; sort first_release_date desc; limit ${LIMIT}; offset ${offset};`,
  );
  if (!Array.isArray(games)) {
    return new Response(JSON.stringify({ error: games.error }), {
      status: 502,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // Shuffle so the frontend's "first not already in catalog" isn't biased toward
  // the newest in the window.
  for (let i = games.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [games[i], games[j]] = [games[j], games[i]];
  }

  const out = JSON.stringify({ results: games.map(mapIgdbGame) });
  return new Response(out, {
    // No cache — each click should surface a fresh random game.
    headers: { ...CORS_HEADERS, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

type YouTubeSearchData = {
  items?: {
    id: { kind: string; videoId?: string; playlistId?: string };
    snippet?: { title?: string };
  }[];
  error?: { message: string; code: number };
};

class YouTubeApiError extends Error {
  constructor(message: string, readonly code: number) {
    super(message);
  }
}

async function searchYouTubeApi(
  params: Record<string, string>,
  env: Env,
): Promise<NonNullable<YouTubeSearchData["items"]>> {
  const qs = new URLSearchParams({ part: "snippet", relevanceLanguage: "en", ...params, key: env.YOUTUBE_API_KEY });
  const res = await fetch(`https://www.googleapis.com/youtube/v3/search?${qs}`);
  const data = (await res.json()) as YouTubeSearchData;
  if (data.error) throw new YouTubeApiError(data.error.message, data.error.code);
  return data.items ?? [];
}

// Long-form full-OST video for a game — the exact queries, scoring and client
// (youtubei.js / Innertube, no API key or quota) that scripts/enrich-video-ids.ts
// uses, via the shared src/utils/ostVideo.ts, so the admin import picks the same
// video the script would. retrieve_player: false skips fetching YouTube's player
// JS, which search doesn't need.
async function searchOstVideo(gameTitle: string): Promise<OstVideo | null> {
  const yt = await Innertube.create({ retrieve_player: false });
  return findOstVideo(
    async (q) => (await yt.search(q, { type: "video" })).videos,
    gameTitle,
  );
}

async function youtubeSearch(query: string, env: Env): Promise<Response> {
  const q = query.trim();
  if (!q) {
    return new Response(JSON.stringify({ error: "missing query" }), {
      status: 400,
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  // Cache by game title — the playlist search costs 100 Data API units and the
  // video search up to three Innertube calls, so repeats should never redo
  // them. Version suffix (v4) busts entries from the old Data API video search.
  const cacheKey = `youtube-search:v4:${q.toLowerCase()}`;
  const cached = await env.YOUTUBE_CACHE.get(cacheKey);
  if (cached) {
    return new Response(cached, {
      headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
    });
  }

  let playlistId: string | null = null;
  let video: OstVideo | null = null;
  try {
    // Playlist lookup mirrors searchYouTube in scripts/ingest.ts.
    const [items, found] = await Promise.all([
      searchYouTubeApi({ q: `${q} full OST complete soundtrack`, maxResults: "5" }, env),
      searchOstVideo(q),
    ]);
    playlistId = items.find((i) => i.id.kind === "youtube#playlist")?.id.playlistId ?? null;
    video = found;
  } catch (e) {
    const code = e instanceof YouTubeApiError ? e.code : undefined;
    return new Response(
      JSON.stringify({ error: (e as Error).message, code }),
      { status: 502, headers: { ...CORS_HEADERS, "Content-Type": "application/json" } },
    );
  }

  let result: {
    youtube_video_id: string | null;
    youtube_playlist_id: string | null;
    source_type: "video" | "playlist";
    video_title: string | null;
    // Score below CONFIDENT — the enrich script flags these "⚠ low confidence".
    low_confidence: boolean;
  } | null = null;

  // youtube_video_id is only ever the scored full-OST video, exactly as
  // enrich-video-ids.ts sets it — null when nothing clears MIN_SCORE, never a
  // stand-in like the playlist's first track.
  if (playlistId || video) {
    result = {
      youtube_playlist_id: playlistId,
      youtube_video_id: video?.videoId ?? null,
      source_type: playlistId ? "playlist" : "video",
      video_title: video?.title ?? null,
      low_confidence: !!video && video.score < CONFIDENT,
    };
  }

  const out = JSON.stringify({ result });
  await env.YOUTUBE_CACHE.put(cacheKey, out, { expirationTtl: 86400 });

  return new Response(out, {
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });
}
