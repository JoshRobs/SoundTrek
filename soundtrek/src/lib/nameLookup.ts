import { supabase } from "@/lib/supabase";
import { getBuildCatalog } from "@/lib/buildCatalog";
import { toSlug } from "@/utils/slug";
import type { Soundtrack } from "@/types/soundtrack";

/**
 * Turns a composer or category URL slug back into its display name
 * ("koji-kondo" → "Koji Kondo").
 *
 * Names live only inside soundtrack rows, so resolving one means looking
 * across the whole table. That used to happen per page: every prerendered
 * composer and category page scanned a column of the table (~150KB each, for
 * ~2,300 pages per build). Now the slug → name map is built once and reused.
 * At prerender time it comes from the shared build catalog (no extra
 * queries). In the browser it's one scan of the column per session.
 */
export type NameKind = "composer" | "genre" | "theme" | "console";

const COLUMN = {
  composer: "composers",
  genre: "genre_tags",
  theme: "theme_tags",
  console: "console",
} as const;

function namesIn(row: Partial<Soundtrack>, kind: NameKind): string[] {
  if (kind === "composer") return row.composers ?? [];
  if (kind === "genre") return row.genre_tags ?? [];
  if (kind === "theme") return row.theme_tags ?? [];
  return row.console ? [row.console] : [];
}

interface NameMap {
  names: Map<string, string>;
  builtAt: number;
}

const maps = new Map<NameKind, Promise<NameMap>>();

// In the browser, a slug missing from a map older than this triggers one
// rescan, so a soundtrack added mid-session (e.g. from the admin, then
// clicking through to its new composer) still resolves.
const RESCAN_AFTER_MS = 60_000;

/**
 * The display name for `slug`, or null when no soundtrack carries it. Throws
 * if the lookup query fails, so a network blip isn't mistaken for "no such
 * name".
 */
export async function resolveName(
  kind: NameKind,
  slug: string,
): Promise<string | null> {
  const map = await getMap(kind);
  const name = map.names.get(slug);
  if (name !== undefined) return name;
  if (import.meta.env.SSR || Date.now() - map.builtAt < RESCAN_AFTER_MS) {
    return null;
  }
  maps.delete(kind);
  return (await getMap(kind)).names.get(slug) ?? null;
}

function getMap(kind: NameKind): Promise<NameMap> {
  let map = maps.get(kind);
  if (!map) {
    map = buildMap(kind).catch((e) => {
      maps.delete(kind);
      throw e;
    });
    maps.set(kind, map);
  }
  return map;
}

async function buildMap(kind: NameKind): Promise<NameMap> {
  const rows = import.meta.env.SSR
    ? await getBuildCatalog()
    : await scanColumn(kind);
  // First spelling wins when two names share a slug, as the old per-page
  // scans did.
  const names = new Map<string, string>();
  for (const row of rows) {
    for (const name of namesIn(row, kind)) {
      const slug = toSlug(name);
      if (!names.has(slug)) names.set(slug, name);
    }
  }
  return { names, builtAt: Date.now() };
}

// Just the one narrow column, paged: PostgREST caps a select at 1000 rows.
// Same order as the build catalog, so when two spellings share a slug
// ("Eric Chevalier" / "Éric Chevalier") the browser picks the one the
// prerendered page did.
async function scanColumn(kind: NameKind): Promise<Partial<Soundtrack>[]> {
  const PAGE = 1000;
  const rows: Partial<Soundtrack>[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("soundtracks")
      .select(COLUMN[kind])
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as Partial<Soundtrack>[]));
    if (!data || data.length < PAGE) return rows;
  }
}
