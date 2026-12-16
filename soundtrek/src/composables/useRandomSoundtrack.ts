import { ref } from "vue";
import { useRoute, useRouter } from "vue-router";
import { supabase } from "@/lib/supabase";
import { useSoundtrackStore } from "@/stores/soundtracks";

type Pick = { id: string; slug: string | null };

// Shared across every randomize button so the header, the landing page and the
// mobile drawer don't hand out the same few soundtracks between them.
const RECENT_LIMIT = 50;
const recent: string[] = [];
let catalogCount: number | null = null;
const picking = ref(false);

function remember(id: string) {
  recent.push(id);
  if (recent.length > RECENT_LIMIT) recent.shift();
}

// Random soundtrack → its page. Uses the catalog if a view already loaded it;
// otherwise fetches one row at a random offset rather than downloading the
// whole catalog for a single pick.
export function useRandomSoundtrack() {
  const router = useRouter();
  const route = useRoute();
  const store = useSoundtrackStore();

  function isAvoided(s: Pick): boolean {
    const current = route.params.slug;
    return recent.includes(s.id) || s.slug === current || s.id === current;
  }

  function pickFromCatalog(): Pick | null {
    const all = store.allSoundtracks;
    if (all.length === 0) return null;
    const fresh = all.filter((s) => !isAvoided(s));
    const pool = fresh.length > 0 ? fresh : all;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  async function pickFromDb(): Promise<Pick | null> {
    if (catalogCount === null) {
      const { count, error } = await supabase
        .from("soundtracks")
        .select("id", { count: "exact", head: true });
      if (error) throw error;
      catalogCount = count ?? 0;
    }
    if (catalogCount === 0) return null;

    const count = catalogCount;
    let pick: Pick | null = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const offset = Math.floor(Math.random() * count);
      const { data, error } = await supabase
        .from("soundtracks")
        .select("id,slug")
        .order("id")
        .range(offset, offset);
      if (error) throw error;
      const row = data?.[0] as Pick | undefined;
      if (!row) {
        // The catalog shrank since we counted it — recount next time.
        catalogCount = null;
        break;
      }
      pick = row;
      if (!isAvoided(pick)) break;
    }
    return pick;
  }

  async function goToRandomSoundtrack() {
    if (picking.value) return;
    picking.value = true;
    try {
      const pick = pickFromCatalog() ?? (await pickFromDb());
      if (!pick) return;
      remember(pick.id);
      await router.push(`/soundtrack/${pick.slug ?? pick.id}`);
    } catch (e) {
      console.error("Random soundtrack failed", e);
      router.push("/catalog");
    } finally {
      picking.value = false;
    }
  }

  return { goToRandomSoundtrack, picking };
}
