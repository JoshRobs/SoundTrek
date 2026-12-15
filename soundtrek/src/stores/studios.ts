import { ref } from "vue";
import { defineStore, acceptHMRUpdate } from "pinia";
import { supabase } from "@/lib/supabase";
import type { StudioStats } from "@/types/soundtrack";

const COLUMNS =
  "id, slug, name, parent_id, parent_slug, parent_name, logo_url, soundtrack_count, direct_count, total_likes";

// count()/sum() come back from Postgres as bigint; coerce so templates and
// comparisons always see plain numbers.
function normalize(row: StudioStats): StudioStats {
  return {
    ...row,
    soundtrack_count: Number(row.soundtrack_count),
    direct_count: Number(row.direct_count),
    total_likes: Number(row.total_likes),
  };
}

// Studio listings backed by the studio_stats view (migration 016), whose
// counts roll each studio's divisions up into it.
export const useStudioStore = defineStore("studios", () => {
  const all = ref<StudioStats[]>([]);
  const top = ref<StudioStats[]>([]);
  const loading = ref(false);
  const error = ref<string | null>(null);

  let allInflight: Promise<void> | null = null;
  let topInflight: Promise<void> | null = null;

  // Every studio with at least one soundtrack, for the /studios index.
  function loadAll(): Promise<void> {
    if (all.value.length) return Promise.resolve();
    if (allInflight) return allInflight;
    loading.value = true;
    error.value = null;
    allInflight = (async () => {
      // PostgREST caps a select at 1000 rows; there are more studios.
      const PAGE_SIZE = 1000;
      const rows: StudioStats[] = [];
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error: err } = await supabase
          .from("studio_stats")
          .select(COLUMNS)
          .gt("soundtrack_count", 0)
          .order("id")
          .range(from, from + PAGE_SIZE - 1)
          .returns<StudioStats[]>();
        if (err) {
          error.value = err.message;
          return;
        }
        rows.push(...(data ?? []).map(normalize));
        if (!data || data.length < PAGE_SIZE) break;
      }
      all.value = rows;
    })().finally(() => {
      loading.value = false;
      allInflight = null;
    });
    return allInflight;
  }

  // Top-level studios (not a division of another) by rolled-up soundtrack
  // count, for the Explore menu.
  function loadTop(limit = 6): Promise<void> {
    if (top.value.length) return Promise.resolve();
    if (topInflight) return topInflight;
    topInflight = (async () => {
      const { data } = await supabase
        .from("studio_stats")
        .select(COLUMNS)
        .is("parent_id", null)
        .order("soundtrack_count", { ascending: false })
        .limit(limit)
        .returns<StudioStats[]>();
      top.value = (data ?? []).map(normalize);
    })().finally(() => {
      topInflight = null;
    });
    return topInflight;
  }

  return { all, top, loading, error, loadAll, loadTop };
});

if (import.meta.hot) {
  import.meta.hot.accept(acceptHMRUpdate(useStudioStore, import.meta.hot));
}
