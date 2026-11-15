<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { useHead } from "@unhead/vue";
import { useRoute } from "vue-router";
import { supabase, SOUNDTRACK_LIST_COLUMNS } from "@/lib/supabase";
import { toSlug } from "@/utils/slug";
import PageHero from "@/components/PageHero.vue";
import SoundtrackBrowser from "@/components/SoundtrackBrowser.vue";
import type { Soundtrack } from "@/types/soundtrack";
import { usePrerenderedState } from "@/composables/usePrerenderedState";

const route = useRoute();

const slug = computed(() => route.params.slug as string);

const studioSoundtracks = ref<Soundtrack[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);

async function loadStudio(currentSlug: string) {
  loading.value = true;
  error.value = null;

  // Only the narrow `studio` column is fetched across the table to
  // resolve the slug to its exact display name, instead of loading every
  // full soundtrack row. PostgREST caps an unbounded select at 1000 rows,
  // so this has to page through everything — otherwise studios only on
  // later rows resolve to nothing and the page shows no soundtracks.
  const PAGE_SIZE = 1000;
  let name: string | null = null;
  let from = 0;
  while (!name) {
    const { data: studioRows, error: err } = await supabase
      .from("soundtracks")
      .select("studio")
      .order("id")
      .range(from, from + PAGE_SIZE - 1)
      .returns<Pick<Soundtrack, "studio">[]>();
    if (err) {
      error.value = err.message;
      loading.value = false;
      return;
    }
    if (!studioRows || studioRows.length === 0) break;
    name = studioRows.find((r) => toSlug(r.studio) === currentSlug)?.studio ?? null;
    if (studioRows.length < PAGE_SIZE) break;
    from += PAGE_SIZE;
  }

  if (!name) {
    studioSoundtracks.value = [];
    loading.value = false;
    return;
  }

  const { data, error: err2 } = await supabase
    .from("soundtracks")
    .select(SOUNDTRACK_LIST_COLUMNS)
    .eq("studio", name)
    .order("total_likes", { ascending: false });
  if (err2) {
    error.value = err2.message;
  } else {
    studioSoundtracks.value = (data ?? []) as Soundtrack[];
  }
  loading.value = false;
}

// Loaded at prerender time so the static page lists the studio's games; the
// first browser view reuses it instead of refetching.
const prerendered = usePrerenderedState("studio", {
  load: () => loadStudio(slug.value),
  capture: () => ({
    soundtracks: studioSoundtracks.value,
    error: error.value,
  }),
  restore: (d) => {
    studioSoundtracks.value = d.soundtracks;
    error.value = d.error;
    loading.value = false;
  },
});

watch(slug, loadStudio, {
  immediate: !prerendered && !import.meta.env.SSR,
});

const studioName = computed(
  () =>
    studioSoundtracks.value[0]?.studio ??
    slug.value.replace(/-/g, " "),
);

const subtitle = computed(
  () =>
    `${studioSoundtracks.value.length} ${studioSoundtracks.value.length === 1 ? "soundtrack" : "soundtracks"} in SoundTrek`,
);

useHead(computed(() => {
  const games = studioSoundtracks.value.slice(0, 3).map((s) => s.game_title);
  const description = games.length
    ? `Video game soundtracks from ${studioName.value} games, including ${games.join(", ")}, on SoundTrek.`
    : `Video game soundtracks by ${studioName.value} on SoundTrek.`;
  const title = `${studioName.value} Soundtracks | SoundTrek`;
  const url = `https://soundtrek.app/studio/${slug.value}`;
  return {
    title,
    meta: [
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:url", content: url },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
    ],
    link: [{ rel: "canonical", href: url }],
  };
}));
</script>

<template>
  <div class="page">
    <div v-if="loading" class="state">
      <div class="spinner" />
      <p>Loading…</p>
    </div>

    <div v-else-if="error" class="state error">
      <p>{{ error }}</p>
    </div>

    <template v-else>
      <div class="page-inner">
        <PageHero label="Studio" :title="studioName" :subtitle="subtitle" />

        <div v-if="studioSoundtracks.length === 0" class="state">
          <p>No soundtracks found for this studio.</p>
          <RouterLink to="/" class="home-link">Back to discovery</RouterLink>
        </div>

        <SoundtrackBrowser
          v-else
          :soundtracks="studioSoundtracks"
          secondary="composers"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
.page {
  flex: 1;
  display: flex;
  flex-direction: column;
}

.page-inner {
  max-width: 1000px;
  width: 100%;
  margin: 0 auto;
  padding: 0 1.5rem 3rem;
}

.state {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 1rem;
  color: var(--text-secondary);
  text-align: center;
  padding: 3rem;
}

.state.error {
  color: #f87171;
}
.state p {
  margin: 0;
}

.home-link {
  color: var(--accent);
  text-decoration: none;
  font-size: 0.875rem;
}
.home-link:hover {
  text-decoration: underline;
}

.spinner {
  --spinner-size: 28px;
  width: var(--spinner-size);
  height: var(--spinner-size);
}

@media (max-width: 768px) {
  .page-inner {
    padding: 0 1rem 3rem;
  }
}
</style>
