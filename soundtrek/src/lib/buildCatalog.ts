import { supabase, SOUNDTRACK_LIST_COLUMNS } from "@/lib/supabase";
import type { Soundtrack } from "@/types/soundtrack";

/**
 * The whole soundtracks table, fetched once per build and shared by every
 * prerendered page.
 *
 * vite-ssg imports the server bundle once and renders all ~6,600 routes from
 * it, so this module's state lives for the whole build. Before, each page ran
 * its own queries (soundtrack pages 5–6, composer and category pages a scan of
 * a column across the table), which cost hundreds of MB of Supabase egress per
 * deploy. One `select *` here is ~5MB.
 *
 * Prerender only: in the browser this would download every full row, so it
 * throws there. Callers guard with `import.meta.env.SSR`.
 */
let catalog: Promise<Soundtrack[]> | null = null;

export function getBuildCatalog(): Promise<Soundtrack[]> {
  if (!import.meta.env.SSR) {
    return Promise.reject(new Error("getBuildCatalog is prerender-only"));
  }
  // A failed fetch isn't cached, so the next page retries rather than every
  // remaining page rendering empty.
  catalog ??= fetchCatalog().catch((e) => {
    catalog = null;
    throw e;
  });
  return catalog;
}

async function fetchCatalog(): Promise<Soundtrack[]> {
  // PostgREST caps a select at 1000 rows, so page through the table. Ordered
  // like the table's physical (insertion) order, which is the order the
  // unordered `.limit()` queries in the browser roughly see.
  const PAGE = 1000;
  const rows: Soundtrack[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("soundtracks")
      .select("*")
      .order("created_at", { ascending: true })
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...((data ?? []) as Soundtrack[]));
    if (!data || data.length < PAGE) return rows;
  }
}

/** Find a soundtrack by slug, or by id for legacy UUID links. */
export async function findBuildSoundtrack(
  slugOrId: string,
): Promise<Soundtrack | null> {
  const rows = await getBuildCatalog();
  return (
    rows.find((s) => s.slug === slugOrId) ??
    rows.find((s) => s.id === slugOrId) ??
    null
  );
}

const LIST_COLUMNS = SOUNDTRACK_LIST_COLUMNS.split(",") as (keyof Soundtrack)[];

/**
 * A row cut down to SOUNDTRACK_LIST_COLUMNS: what a browser list query would
 * have returned. Lists rendered from the build catalog go through this, so the
 * state embedded in each prerendered page stays as small as before.
 */
export function toListRow(s: Soundtrack): Soundtrack {
  const row: Partial<Soundtrack> = {};
  for (const key of LIST_COLUMNS) (row as Record<string, unknown>)[key] = s[key];
  return row as Soundtrack;
}

/** Descending `total_likes`, as `.order("total_likes", { ascending: false })`. */
export function byTotalLikesDesc(a: Soundtrack, b: Soundtrack): number {
  return (b.total_likes ?? 0) - (a.total_likes ?? 0);
}
