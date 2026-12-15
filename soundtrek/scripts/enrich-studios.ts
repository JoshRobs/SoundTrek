/**
 * SoundTrek studio enrichment from IGDB
 *
 * Fills each studio's page details (igdb_id, description, logo_url, country,
 * founded_year, status, websites) from its IGDB company record and stamps
 * enriched_at. Studios edited in the admin (edited_at set) keep their values;
 * IGDB only fills their empty fields.
 *
 * Matching: a studio's existing igdb_id if set (use this to fix a bad or
 * missing match by hand), else its entry in IGDB_ID_OVERRIDES, else IGDB's
 * exact company name (our studio names
 * came from IGDB, so this hits ~99%), else the IGDB slug, else a
 * case-insensitive name match. When several IGDB companies share a name, the
 * one whose games overlap ours wins. Unmatched studios are listed and left
 * un-stamped so the next run retries them.
 *
 * Parent companies are NOT applied. IGDB's parent data is current-ownership
 * and often noisy (Bungie → Sony, Rare → Activision), and parent_id decides
 * whose page a game rolls up into. Suggestions that differ from the current
 * parent are written to scripts/.studio-parent-suggestions.txt for review;
 * approved ones go into link-studio-parents.ts.
 *
 * Usage:
 *   npx tsx scripts/enrich-studios.ts --dry-run       # match and report, write nothing
 *   npx tsx scripts/enrich-studios.ts                 # studios not yet enriched
 *   npx tsx scripts/enrich-studios.ts --force         # re-enrich every studio
 *   npx tsx scripts/enrich-studios.ts --only=capcom   # one studio, by slug
 *   npx tsx scripts/enrich-studios.ts --limit=50
 */

import { createClient } from "@supabase/supabase-js";
import { writeFileSync } from "fs";
import "dotenv/config";

const TWITCH_CLIENT_ID = requireEnv("TWITCH_CLIENT_ID");
const TWITCH_CLIENT_SECRET = requireEnv("TWITCH_CLIENT_SECRET");
const SUPABASE_URL = requireEnv("VITE_SUPABASE_URL");
const SUPABASE_SERVICE_KEY = requireEnv("SUPABASE_SERVICE_KEY");

const DRY_RUN = process.argv.includes("--dry-run");
const FORCE = process.argv.includes("--force");
const ONLY = process.argv.find((a) => a.startsWith("--only="))?.split("=")[1];
const LIMIT = parseInt(
  process.argv.find((a) => a.startsWith("--limit="))?.split("=")[1] ?? "100000",
);

const SUGGESTIONS_FILE = "scripts/.studio-parent-suggestions.txt";

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing env var: ${name}`);
  return val;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

// ── Types ─────────────────────────────────────────────────────────────────────

interface StudioRow {
  id: string;
  slug: string;
  name: string;
  parent_id: string | null;
  igdb_id: number | null;
  enriched_at: string | null;
  edited_at: string | null;
  description: string | null;
  description_source: string | null;
  logo_url: string | null;
  country: string | null;
  founded_year: number | null;
  status: string | null;
  websites: { type: string; url: string }[];
}

interface IGDBCompany {
  id: number;
  name: string;
  slug: string;
  description?: string;
  country?: number;
  start_date?: number;
  start_date_format?: number;
  status?: { name: string };
  logo?: { image_id: string };
  websites?: { url: string; type?: { type: string } }[];
  parent?: { id: number; name: string };
  developed?: number[];
  published?: number[];
}

type MatchMethod = "igdb_id" | "name" | "slug" | "name (case-insensitive)";

// ── Lookup tables ─────────────────────────────────────────────────────────────

// ISO 3166-1 numeric (IGDB's country field) → alpha-2, which the frontend can
// turn into a localized name with Intl.DisplayNames. Covers every code in the
// catalog as of 2026-12 plus common neighbours; unknown codes are logged and
// left NULL rather than guessed.
const COUNTRY_ALPHA2: Record<number, string> = {
  32: "AR", 36: "AU", 40: "AT", 51: "AM", 56: "BE", 76: "BR", 100: "BG", 112: "BY",
  124: "CA", 152: "CL", 156: "CN", 158: "TW", 170: "CO", 191: "HR", 196: "CY",
  203: "CZ", 208: "DK", 233: "EE", 246: "FI", 250: "FR", 276: "DE", 300: "GR",
  344: "HK", 348: "HU", 352: "IS", 356: "IN", 360: "ID", 372: "IE", 376: "IL",
  380: "IT", 392: "JP", 398: "KZ", 410: "KR", 428: "LV", 440: "LT", 442: "LU",
  458: "MY", 470: "MT", 484: "MX", 504: "MA", 528: "NL", 554: "NZ", 578: "NO",
  604: "PE", 608: "PH", 616: "PL", 620: "PT", 642: "RO", 643: "RU", 682: "SA",
  688: "RS", 702: "SG", 703: "SK", 704: "VN", 705: "SI", 710: "ZA", 724: "ES",
  752: "SE", 756: "CH", 764: "TH", 784: "AE", 792: "TR", 804: "UA", 818: "EG",
  826: "GB", 840: "US", 858: "UY", 862: "VE",
};

// IGDB website_types.type ("Official Website", "App Store (iPhone)"), with
// non-alphanumerics stripped → the short type stored in studios.websites.
const WEBSITE_TYPES: Record<string, string> = {
  OfficialWebsite: "official",
  Wikipedia: "wikipedia",
  CommunityWiki: "wiki",
  Twitter: "twitter",
  Bluesky: "bluesky",
  Facebook: "facebook",
  Instagram: "instagram",
  YouTube: "youtube",
  Twitch: "twitch",
  Discord: "discord",
  Subreddit: "reddit",
  Steam: "steam",
  Itch: "itch",
  GOG: "gog",
  Epic: "epic",
};

// Studios whose name doesn't match IGDB's, pinned by studio slug → IGDB
// company id after checking them by hand. Consulted only when the studio has
// no igdb_id of its own. Duplicates of another studio belong in
// merge-studios.ts, not here. "cabob" isn't on IGDB.
const IGDB_ID_OVERRIDES: Record<string, number> = {
  ubisoft: 104, // "Ubisoft Entertainment"
  "h-a-n-d-inc": 18556, // "h.a.n.d. Inc."
  "eat-sleep-play-inc": 2402, // "Eat Sleep Play"
};

// Only statuses that tell us something. IGDB gives "active" to every company
// nobody has marked otherwise (even long-gone ones), so it can't be told apart
// from "unknown" and is stored as NULL.
const STATUSES = new Set(["defunct", "merged", "renamed"]);

// IGDB labels almost every company link "Official Website", including
// Wikipedia pages, social profiles and web.archive.org snapshots of dead
// studios' sites, so the host decides the type when it's a known service.
const HOST_TYPES: [RegExp, string][] = [
  [/(^|\.)wikipedia\.org$/, "wikipedia"],
  [/^web\.archive\.org$/, "archive"],
  [/(^|\.)(twitter|x)\.com$/, "twitter"],
  [/(^|\.)bsky\.app$/, "bluesky"],
  [/(^|\.)facebook\.com$/, "facebook"],
  [/(^|\.)instagram\.com$/, "instagram"],
  [/(^|\.)(youtube\.com|youtu\.be)$/, "youtube"],
  [/(^|\.)twitch\.tv$/, "twitch"],
  [/(^|\.)(discord\.gg|discord\.com)$/, "discord"],
  [/(^|\.)reddit\.com$/, "reddit"],
  [/(^|\.)linkedin\.com$/, "linkedin"],
  [/(^|\.)(steampowered\.com|steamcommunity\.com)$/, "steam"],
  [/(^|\.)itch\.io$/, "itch"],
  [/(^|\.)(fandom\.com|wikia\.com)$/, "wiki"],
];

// A usable absolute URL, adding https:// to bare domains ("www.foo.com");
// null for anything else.
function normalizeUrl(raw: string): URL | null {
  const s = raw.trim();
  const withScheme = /^https?:\/\//i.test(s) ? s : /^[\w-]+(\.[\w-]+)+(\/|$)/.test(s) ? `https://${s}` : null;
  if (!withScheme) return null;
  try {
    return new URL(withScheme);
  } catch {
    return null;
  }
}
const DATE_FORMAT_TBD = 7; // IGDB date_formats: 0 YYYYMMDD … 2 YYYY … 7 TBD

// ── IGDB ──────────────────────────────────────────────────────────────────────

const COMPANY_FIELDS = [
  "id", "name", "slug", "description", "country", "start_date",
  "start_date_format", "status.name", "logo.image_id", "websites.url",
  "websites.type.type", "parent.name", "developed", "published",
].join(", ");

let igdbToken = "";

async function getIGDBToken(): Promise<string> {
  const res = await fetch(
    `https://id.twitch.tv/oauth2/token?client_id=${TWITCH_CLIENT_ID}&client_secret=${TWITCH_CLIENT_SECRET}&grant_type=client_credentials`,
    { method: "POST" },
  );
  const data = (await res.json()) as { access_token?: string };
  if (!data.access_token) throw new Error("Failed to get IGDB token");
  return data.access_token;
}

// IGDB allows 4 requests/second; spacing every call keeps us under it.
async function igdb<T>(endpoint: string, body: string): Promise<T[]> {
  await sleep(260);
  const res = await fetch(`https://api.igdb.com/v4/${endpoint}`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${igdbToken}`,
      "Client-ID": TWITCH_CLIENT_ID,
      "Content-Type": "text/plain",
    },
    body,
  });
  if (!res.ok) throw new Error(`IGDB ${endpoint} failed: ${res.status} ${await res.text()}`);
  return res.json() as Promise<T[]>;
}

function quote(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

// Fetches companies where `field` is one of `values`, 50 values per request,
// grouped by the value they matched.
async function companiesWhere(
  field: "id" | "name" | "slug",
  values: (string | number)[],
): Promise<Map<string, IGDBCompany[]>> {
  const out = new Map<string, IGDBCompany[]>();
  for (let i = 0; i < values.length; i += 50) {
    const chunk = values.slice(i, i + 50);
    const list = chunk.map((v) => (typeof v === "number" ? String(v) : quote(v))).join(",");
    const rows = await igdb<IGDBCompany>(
      "companies",
      `fields ${COMPANY_FIELDS}; where ${field} = (${list}); limit 500;`,
    );
    for (const r of rows) {
      const key = String(r[field]);
      if (!out.has(key)) out.set(key, []);
      out.get(key)!.push(r);
    }
  }
  return out;
}

// ── Matching ──────────────────────────────────────────────────────────────────

function normTitle(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

// Several IGDB companies can share a name ("Santa Monica Studio" has a 2-game
// duplicate). Pick the one whose credited games overlap ours most, falling
// back to the one with the most games.
async function disambiguate(studio: StudioRow, candidates: IGDBCompany[]): Promise<IGDBCompany> {
  const { data } = await supabase
    .from("soundtrack_studios")
    .select("soundtracks(game_title)")
    .eq("studio_id", studio.id);
  // A many-to-one embed comes back as an object at runtime; without generated
  // DB types supabase-js types it as an array, so accept either.
  type Embedded = { game_title: string } | { game_title: string }[] | null;
  const ours = new Set(
    ((data ?? []) as unknown as { soundtracks: Embedded }[])
      .flatMap((r) => (Array.isArray(r.soundtracks) ? r.soundtracks : r.soundtracks ? [r.soundtracks] : []))
      .map((s) => normTitle(s.game_title)),
  );

  const size = (c: IGDBCompany) => (c.developed?.length ?? 0) + (c.published?.length ?? 0);
  let best = candidates[0];
  let bestScore = -1;
  let bestOverlap = 0;
  for (const c of candidates) {
    const ids = [...new Set([...(c.developed ?? []), ...(c.published ?? [])])].slice(0, 500);
    let overlap = 0;
    if (ids.length && ours.size) {
      const games = await igdb<{ name: string }>("games", `fields name; where id = (${ids.join(",")}); limit 500;`);
      overlap = games.filter((g) => ours.has(normTitle(g.name))).length;
    }
    const score = overlap * 100000 + size(c);
    if (score > bestScore) {
      best = c;
      bestScore = score;
      bestOverlap = overlap;
    }
  }
  console.log(
    `  ? ${studio.name}: ${candidates.length} IGDB companies share the name → #${best.id} ` +
      `(${size(best)} games, ${bestOverlap}/${ours.size} of ours)`,
  );
  return best;
}

// ── Mapping IGDB → studios columns ────────────────────────────────────────────

const unknownCountries = new Map<number, string[]>();

function toColumns(studio: StudioRow, c: IGDBCompany) {
  let country: string | null = null;
  if (c.country != null) {
    country = COUNTRY_ALPHA2[c.country] ?? null;
    if (!country) {
      if (!unknownCountries.has(c.country)) unknownCountries.set(c.country, []);
      unknownCountries.get(c.country)!.push(studio.name);
    }
  }

  const foundedYear =
    c.start_date != null && c.start_date_format !== DATE_FORMAT_TBD
      ? new Date(c.start_date * 1000).getUTCFullYear()
      : null;

  const status = c.status?.name && STATUSES.has(c.status.name) ? c.status.name : null;

  // Dedupe URLs that differ only by scheme, www. or a trailing slash (IGDB
  // often lists both http:// and https:// versions), keeping the https one.
  const websites = new Map<string, { type: string; url: string }>();
  for (const w of c.websites ?? []) {
    const parsed = w.url ? normalizeUrl(w.url) : null;
    if (!parsed) continue;
    const url = parsed.href;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
    const key = url.toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/+$/, "");
    const rawType = w.type?.type ?? "";
    const type =
      HOST_TYPES.find(([re]) => re.test(host))?.[1] ??
      WEBSITE_TYPES[rawType.replace(/[^A-Za-z0-9]/g, "")] ??
      (rawType.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "other");
    const prev = websites.get(key);
    if (!prev || (!prev.url.startsWith("https:") && url.startsWith("https:"))) {
      websites.set(key, { type, url });
    }
  }

  const fromIgdb = {
    description: c.description?.trim() || null,
    logo_url: c.logo?.image_id
      ? `https://images.igdb.com/igdb/image/upload/t_logo_med/${c.logo.image_id}.png`
      : null,
    country,
    founded_year: foundedYear,
    status,
    websites: [...websites.values()],
  };

  // A studio edited in the admin keeps its values; IGDB only fills the gaps.
  const keepEdits = studio.edited_at != null;
  const pick = <K extends keyof typeof fromIgdb>(key: K): (typeof fromIgdb)[K] => {
    const ours = studio[key] as (typeof fromIgdb)[K];
    const empty = ours == null || (Array.isArray(ours) && ours.length === 0);
    return keepEdits && !empty ? ours : fromIgdb[key];
  };

  const description = pick("description");
  const keptOurDescription = keepEdits && studio.description != null;

  return {
    id: studio.id,
    slug: studio.slug,
    name: studio.name, // keep our display name; IGDB's may differ in case/suffix
    igdb_id: c.id,
    description,
    // The studio page credits IGDB only under IGDB's own text.
    description_source: keptOurDescription
      ? studio.description_source
      : description
        ? "igdb"
        : null,
    logo_url: pick("logo_url"),
    country: pick("country"),
    founded_year: pick("founded_year"),
    status: pick("status"),
    websites: pick("websites"),
    enriched_at: new Date().toISOString(),
  };
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function loadStudios(): Promise<StudioRow[]> {
  const PAGE_SIZE = 1000;
  const rows: StudioRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("studios")
      .select(
        "id, slug, name, parent_id, igdb_id, enriched_at, edited_at, " +
          "description, description_source, logo_url, country, founded_year, status, websites",
      )
      .order("id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as StudioRow[]));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows;
}

async function main() {
  const all = await loadStudios();
  const byId = new Map(all.map((s) => [s.id, s]));
  let targets = all.filter((s) => (ONLY ? s.slug === ONLY : FORCE || !s.enriched_at));
  targets = targets.slice(0, LIMIT);
  if (targets.length === 0) {
    console.log(ONLY ? `No studio with slug "${ONLY}".` : "Every studio is already enriched (use --force to redo).");
    return;
  }
  console.log(`Enriching ${targets.length} studio(s)${DRY_RUN ? " (dry run)" : ""}…`);

  igdbToken = await getIGDBToken();

  // 1. Match.
  const matched = new Map<string, { company: IGDBCompany; method: MatchMethod }>();
  const pending = new Set(targets.map((s) => s.id));
  const take = async (
    method: MatchMethod,
    field: "id" | "name" | "slug",
    keyOf: (s: StudioRow) => string | number | null,
  ) => {
    const todo = targets.filter((s) => pending.has(s.id) && keyOf(s) != null);
    if (!todo.length) return;
    const found = await companiesWhere(field, todo.map((s) => keyOf(s)!));
    for (const s of todo) {
      const candidates = found.get(String(keyOf(s)));
      if (!candidates?.length) continue;
      const company = candidates.length > 1 ? await disambiguate(s, candidates) : candidates[0];
      matched.set(s.id, { company, method });
      pending.delete(s.id);
    }
  };
  await take("igdb_id", "id", (s) => s.igdb_id ?? IGDB_ID_OVERRIDES[s.slug] ?? null);
  await take("name", "name", (s) => s.name);
  await take("slug", "slug", (s) => s.slug);
  for (const s of targets.filter((t) => pending.has(t.id))) {
    // `~` is IGDB's case-insensitive equality.
    const rows = await igdb<IGDBCompany>(
      "companies",
      `fields ${COMPANY_FIELDS}; where name ~ ${quote(s.name)}; limit 10;`,
    );
    if (!rows.length) continue;
    const company = rows.length > 1 ? await disambiguate(s, rows) : rows[0];
    matched.set(s.id, { company, method: "name (case-insensitive)" });
    pending.delete(s.id);
  }

  // 2. One IGDB company per studio (igdb_id is UNIQUE). A second claim usually
  //    means two of our studios are the same company; report it for merging.
  const claimed = new Map<number, string>(); // igdb id → studio name
  for (const s of all) {
    if (s.igdb_id != null && !matched.has(s.id)) claimed.set(s.igdb_id, s.name);
  }
  const conflicts: string[] = [];
  const updates: ReturnType<typeof toColumns>[] = [];
  const accepted: { studio: StudioRow; company: IGDBCompany }[] = [];
  for (const s of targets) {
    const m = matched.get(s.id);
    if (!m) continue;
    const owner = claimed.get(m.company.id);
    if (owner && owner !== s.name) {
      conflicts.push(`${s.name} and ${owner} both match IGDB #${m.company.id} "${m.company.name}"`);
      continue;
    }
    claimed.set(m.company.id, s.name);
    updates.push(toColumns(s, m.company));
    accepted.push({ studio: s, company: m.company });
  }

  // Parent suggestions, compared by IGDB id (our "Ubisoft" is IGDB's
  // "Ubisoft Entertainment") and named the way the studio page would.
  const suggestions: string[] = [];
  for (const { studio, company } of accepted) {
    if (!company.parent) continue;
    const current = studio.parent_id ? byId.get(studio.parent_id) : undefined;
    const currentIgdb = current ? (matched.get(current.id)?.company.id ?? current.igdb_id) : null;
    if (currentIgdb === company.parent.id) continue;
    const ours = claimed.get(company.parent.id);
    suggestions.push(
      `${studio.name} → ${ours ?? `${company.parent.name} (new studio)`}` +
        (current ? `   (currently: ${current.name})` : ""),
    );
  }

  // 3. Report.
  const byMethod = new Map<string, number>();
  for (const { method } of matched.values()) byMethod.set(method, (byMethod.get(method) ?? 0) + 1);
  console.log(`\nMatched ${matched.size}/${targets.length}: ${[...byMethod].map(([k, v]) => `${v} by ${k}`).join(", ")}`);
  const withCount = (key: keyof ReturnType<typeof toColumns>) =>
    updates.filter((u) => {
      const v = u[key];
      return Array.isArray(v) ? v.length > 0 : v != null;
    }).length;
  console.log(
    `Fields: description ${withCount("description")}, logo ${withCount("logo_url")}, country ${withCount("country")}, ` +
      `founded ${withCount("founded_year")}, status ${withCount("status")}, websites ${withCount("websites")}`,
  );
  const unmatched = targets.filter((s) => pending.has(s.id));
  if (unmatched.length) {
    console.log(`\nNo IGDB match (${unmatched.length}); set studios.igdb_id by hand and rerun:`);
    for (const s of unmatched) console.log(`  - ${s.name}  [${s.slug}]`);
  }
  if (conflicts.length) {
    console.log(`\nSkipped, IGDB company already claimed (${conflicts.length}); likely duplicates to merge:`);
    for (const c of conflicts) console.log(`  - ${c}`);
  }
  if (unknownCountries.size) {
    console.log("\nUnmapped IGDB country codes (left NULL; add to COUNTRY_ALPHA2):");
    for (const [code, names] of unknownCountries) console.log(`  - ${code}: ${names.join(", ")}`);
  }
  if (suggestions.length) {
    writeFileSync(SUGGESTIONS_FILE, suggestions.sort().join("\n") + "\n");
    console.log(`\n${suggestions.length} IGDB parent suggestions written to ${SUGGESTIONS_FILE} (not applied).`);
  }

  if (DRY_RUN) {
    console.log("\n--dry-run: nothing written.");
    for (const u of updates.slice(0, 3)) {
      console.log(JSON.stringify({ ...u, description: u.description?.slice(0, 80) }, null, 1));
    }
    return;
  }

  // 4. Write, 200 rows per upsert. id/slug/name are included only because an
  //    upsert must satisfy NOT NULL; they're written back unchanged.
  for (let i = 0; i < updates.length; i += 200) {
    const chunk = updates.slice(i, i + 200);
    const { error } = await supabase.from("studios").upsert(chunk, { onConflict: "id" });
    if (error) throw error;
    console.log(`✓ wrote ${Math.min(i + 200, updates.length)}/${updates.length}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
