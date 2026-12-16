import { createClient } from "@supabase/supabase-js";
import { config } from "dotenv";
import { writeFileSync } from "fs";
import { GAMES } from "../src/games/catalog";

config();

const supabase = createClient(
  process.env.VITE_SUPABASE_URL!,
  process.env.VITE_SUPABASE_ANON_KEY!,
);

const BASE = "https://soundtrek.app";

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function url(loc: string, lastmod?: string): string {
  return lastmod
    ? `  <url><loc>${loc}</loc><lastmod>${lastmod}</lastmod></url>`
    : `  <url><loc>${loc}</loc></url>`;
}

async function main() {
  // PostgREST caps a select at 1000 rows, so page through the table —
  // otherwise the sitemap silently stops at the first 1000 soundtracks.
  const PAGE_SIZE = 1000;
  async function fetchAll<T>(table: string, columns: string): Promise<T[]> {
    const rows: T[] = [];
    for (let from = 0; ; from += PAGE_SIZE) {
      const { data, error } = await supabase
        .from(table)
        .select(columns)
        .order(columns.split(",")[0].trim())
        .range(from, from + PAGE_SIZE - 1);
      if (error) throw error;
      rows.push(...((data ?? []) as T[]));
      if (!data || data.length < PAGE_SIZE) break;
    }
    return rows;
  }

  const [soundtracks, studios, credits] = await Promise.all([
    fetchAll<{
      id: string;
      slug: string | null;
      composers: string[] | null;
      genre_tags: string[] | null;
      theme_tags: string[] | null;
      console: string | null;
      created_at: string | null;
    }>("soundtracks", "id, slug, composers, genre_tags, theme_tags, console, created_at"),
    fetchAll<{ id: string; slug: string; parent_id: string | null }>(
      "studios",
      "id, slug, parent_id",
    ),
    // Developer credits only, matching what studio pages list.
    fetchAll<{ soundtrack_id: string; studio_id: string; role: string }>(
      "soundtrack_studios",
      "soundtrack_id, studio_id, role",
    ),
  ]);

  const staticUrls = [
    url(`${BASE}/`),
    url(`${BASE}/about`),
    url(`${BASE}/catalog`),
    url(`${BASE}/top`),
    url(`${BASE}/top-composers`),
    url(`${BASE}/studios`),
    url(`${BASE}/explore`),
    url(`${BASE}/games`),
    ...GAMES.filter((g) => g.status !== "soon").map((g) => url(`${BASE}/games/${g.id}`)),
  ];

  const soundtrackUrls = soundtracks.map((s) =>
    url(`${BASE}/soundtrack/${s.slug ?? s.id}`, s.created_at?.split("T")[0]),
  );

  // Listing pages (composer, studio, category), each dated by the newest
  // soundtrack on it, so crawlers revisit the ones that actually changed.
  // Paths must match the prerendered routes in vite.config.ts exactly —
  // anything else is served the homepage's HTML.
  const listingDates = new Map<string, string>();
  function addListing(path: string, createdAt: string | null) {
    const day = createdAt?.split("T")[0] ?? "";
    const prev = listingDates.get(path);
    if (prev === undefined || day > prev) listingDates.set(path, day);
  }
  // A studio page lists its divisions' games too, so each credit also dates
  // every ancestor studio's page.
  const studioById = new Map(studios.map((s) => [s.id, s]));
  const createdAt = new Map(soundtracks.map((s) => [s.id, s.created_at]));
  for (const c of credits) {
    if (c.role !== "developer") continue;
    const seen = new Set<string>(); // guards against a parent_id cycle
    for (
      let st = studioById.get(c.studio_id);
      st && !seen.has(st.id);
      st = st.parent_id ? studioById.get(st.parent_id) : undefined
    ) {
      seen.add(st.id);
      addListing(`/studio/${st.slug}`, createdAt.get(c.soundtrack_id) ?? null);
    }
  }

  for (const s of soundtracks) {
    for (const c of s.composers ?? []) addListing(`/composer/${toSlug(c)}`, s.created_at);
    for (const t of s.genre_tags ?? []) addListing(`/category/genre/${toSlug(t)}`, s.created_at);
    for (const t of s.theme_tags ?? []) addListing(`/category/theme/${toSlug(t)}`, s.created_at);
    if (s.console) addListing(`/category/console/${toSlug(s.console)}`, s.created_at);
  }
  const listingUrls = [...listingDates]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([path, day]) => url(`${BASE}${path}`, day || undefined));

  const allUrls = [...staticUrls, ...soundtrackUrls, ...listingUrls];

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${allUrls.join("\n")}
</urlset>`;

  writeFileSync("public/sitemap.xml", xml);
  console.log(`✓ sitemap.xml — ${allUrls.length} URLs`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
