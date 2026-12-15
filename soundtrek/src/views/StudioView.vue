<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { useHead } from "@unhead/vue";
import { useRoute } from "vue-router";
import { supabase, SOUNDTRACK_LIST_COLUMNS } from "@/lib/supabase";
import PageHero from "@/components/PageHero.vue";
import SoundtrackBrowser from "@/components/SoundtrackBrowser.vue";
import type { Soundtrack, Studio, StudioStats } from "@/types/soundtrack";
import { usePrerenderedState } from "@/composables/usePrerenderedState";

type StudioLink = Pick<StudioStats, "slug" | "name" | "soundtrack_count">;

const route = useRoute();

const slug = computed(() => route.params.slug as string);

const studio = ref<Studio | null>(null);
const parent = ref<Pick<Studio, "slug" | "name"> | null>(null);
const divisions = ref<StudioLink[]>([]);
const studioSoundtracks = ref<Soundtrack[]>([]);
const loading = ref(true);
const error = ref<string | null>(null);

// Bumped per load so a slow response for a previous slug can't overwrite
// the page after the user has navigated to another studio.
let loadToken = 0;

async function loadStudio(currentSlug: string) {
  const token = ++loadToken;
  loading.value = true;
  error.value = null;

  const { data: row, error: err } = await supabase
    .from("studios")
    .select("*")
    .eq("slug", currentSlug)
    .maybeSingle<Studio>();
  if (token !== loadToken) return;
  if (err || !row) {
    error.value = err?.message ?? null;
    studio.value = null;
    parent.value = null;
    divisions.value = [];
    studioSoundtracks.value = [];
    loading.value = false;
    return;
  }

  // studio_soundtracks() includes the games of every division under this
  // studio, so the Nintendo page also lists Nintendo EAD's games.
  const [soundtracksRes, parentRes, divisionsRes] = await Promise.all([
    supabase
      .rpc("studio_soundtracks", { p_studio_id: row.id })
      .select(SOUNDTRACK_LIST_COLUMNS)
      .order("total_likes", { ascending: false }),
    row.parent_id
      ? supabase
          .from("studios")
          .select("slug, name")
          .eq("id", row.parent_id)
          .maybeSingle<Pick<Studio, "slug" | "name">>()
      : Promise.resolve({ data: null, error: null }),
    supabase
      .from("studio_stats")
      .select("slug, name, soundtrack_count")
      .eq("parent_id", row.id)
      .gt("soundtrack_count", 0)
      .order("soundtrack_count", { ascending: false })
      .returns<StudioLink[]>(),
  ]);
  if (token !== loadToken) return;

  const failed = soundtracksRes.error ?? parentRes.error ?? divisionsRes.error;
  if (failed) error.value = failed.message;
  studio.value = row;
  parent.value = parentRes.data ?? null;
  divisions.value = divisionsRes.data ?? [];
  studioSoundtracks.value = (soundtracksRes.data ?? []) as Soundtrack[];
  loading.value = false;
}

// Loaded at prerender time so the static page lists the studio's games; the
// first browser view reuses it instead of refetching.
const prerendered = usePrerenderedState("studio", {
  load: () => loadStudio(slug.value),
  capture: () => ({
    studio: studio.value,
    parent: parent.value,
    divisions: divisions.value,
    soundtracks: studioSoundtracks.value,
    error: error.value,
  }),
  restore: (d) => {
    studio.value = d.studio;
    parent.value = d.parent;
    divisions.value = d.divisions;
    studioSoundtracks.value = d.soundtracks;
    error.value = d.error;
    loading.value = false;
  },
});

watch(slug, loadStudio, {
  immediate: !prerendered && !import.meta.env.SSR,
});

const studioName = computed(
  () => studio.value?.name ?? slug.value.replace(/-/g, " "),
);

const subtitle = computed(() => {
  const n = studioSoundtracks.value.length;
  return `${n} ${n === 1 ? "soundtrack" : "soundtracks"} in SoundTrek`;
});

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

        <p v-if="parent" class="parent-line">
          Part of
          <RouterLink :to="`/studio/${parent.slug}`" class="parent-link">{{ parent.name }}</RouterLink>
        </p>

        <nav v-if="divisions.length" class="divisions" aria-label="Divisions">
          <span class="divisions-label">Divisions</span>
          <RouterLink
            v-for="d in divisions"
            :key="d.slug"
            :to="`/studio/${d.slug}`"
            class="division-chip"
          >
            {{ d.name }}
            <span class="division-count">{{ d.soundtrack_count }}</span>
          </RouterLink>
        </nav>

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

.parent-line {
  margin: -1.25rem 0 1.25rem;
  font-size: 0.85rem;
  color: var(--text-muted);
}

.parent-link {
  color: var(--text-secondary);
  font-weight: 500;
  text-decoration: none;
}
.parent-link:hover {
  color: var(--accent);
}

.divisions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
  margin: 0 0 1.5rem;
}

.divisions-label {
  margin-right: 0.35rem;
  font-size: 0.75rem;
  font-weight: 600;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.division-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.3rem 0.65rem;
  border: 1px solid var(--border);
  border-radius: 999px;
  background: var(--surface-2);
  font-size: 0.8rem;
  color: var(--text-secondary);
  text-decoration: none;
  transition: border-color 0.15s, color 0.15s;
}
.division-chip:hover {
  border-color: var(--accent);
  color: var(--text-primary);
}

.division-count {
  font-size: 0.72rem;
  color: var(--text-muted);
}

@media (max-width: 768px) {
  .parent-line {
    margin-top: -0.5rem;
  }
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
