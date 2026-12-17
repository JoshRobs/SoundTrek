<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from "vue";
import { useHead } from "@unhead/vue";
import { useRoute, useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import { supabase, SOUNDTRACK_LIST_COLUMNS } from "@/lib/supabase";
import { useComposerStore } from "@/stores/composers";
import { toSlug } from "@/utils/slug";
import PageHero from "@/components/PageHero.vue";
import SoundtrackBrowser from "@/components/SoundtrackBrowser.vue";
import type { Soundtrack, Studio, StudioStats } from "@/types/soundtrack";
import { usePrerenderedState } from "@/composables/usePrerenderedState";
import {
  STUDIO_LINK_LABELS,
  STUDIO_LINK_ORDER,
  STUDIO_STATUS_LABELS,
} from "@/utils/studioLinks";

type StudioLink = Pick<StudioStats, "slug" | "name" | "soundtrack_count">;

const route = useRoute();
const router = useRouter();
const composerStore = useComposerStore();
const { cache: composerCache } = storeToRefs(composerStore);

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

  // A merged studio's old slug (studio_aliases) redirects to the studio it
  // was merged into. Netlify also 301s these via _redirects; this covers
  // in-app links and the dev server.
  if (!err && !row) {
    const { data: alias } = await supabase
      .from("studio_aliases")
      .select("studios(slug)")
      .eq("slug", currentSlug)
      .maybeSingle();
    if (token !== loadToken) return;
    const embedded = (alias as unknown as { studios: { slug: string } | { slug: string }[] | null } | null)?.studios;
    const target = Array.isArray(embedded) ? embedded[0]?.slug : embedded?.slug;
    if (target && target !== currentSlug) {
      router.replace({ path: `/studio/${target}`, query: route.query, hash: route.hash });
      return;
    }
  }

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

// Loaded at prerender time so the static page has the studio's details and
// games; the first browser view reuses it instead of refetching.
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

// ── Header ──────────────────────────────────────────────────────────────────

const studioName = computed(
  () => studio.value?.name ?? slug.value.replace(/-/g, " "),
);

const logoBroken = ref(false);
watch(() => studio.value?.logo_url, () => (logoBroken.value = false));
const logoUrl = computed(() =>
  studio.value?.logo_url && !logoBroken.value ? studio.value.logo_url : null,
);

// Catalog stats: game count, the span of release years, and total likes.
const subtitle = computed(() => {
  const list = studioSoundtracks.value;
  const parts = [`${list.length} ${list.length === 1 ? "soundtrack" : "soundtracks"}`];
  const years = list.map((s) => s.release_year).filter((y) => y > 0);
  if (years.length) {
    const lo = Math.min(...years);
    const hi = Math.max(...years);
    parts.push(lo === hi ? String(lo) : `${lo}–${hi}`);
  }
  const likes = list.reduce((sum, s) => sum + (s.total_likes ?? 0), 0);
  if (likes > 0) parts.push(`${likes.toLocaleString("en-US")} ${likes === 1 ? "like" : "likes"}`);
  return parts.join(" · ");
});

const regionNames = new Intl.DisplayNames(["en"], { type: "region" });

const countryName = computed(() => {
  const code = studio.value?.country;
  if (!code) return null;
  try {
    return regionNames.of(code) ?? null;
  } catch {
    return null;
  }
});

const statusLabel = computed(() =>
  studio.value?.status ? (STUDIO_STATUS_LABELS[studio.value.status] ?? null) : null,
);

const hasFacts = computed(
  () =>
    !!countryName.value ||
    !!studio.value?.founded_year ||
    !!parent.value ||
    !!statusLabel.value,
);

// ── Links ───────────────────────────────────────────────────────────────────

const links = computed(() => {
  const all = (studio.value?.websites ?? []).filter((w) => /^https?:\/\//i.test(w.url));
  // Several official URLs are common (old domains, regional sites); label
  // the extras by host so they're distinguishable.
  const officialCount = all.filter((w) => w.type === "official").length;
  return all
    .map((w) => {
      let label = STUDIO_LINK_LABELS[w.type] ?? w.type.replace(/-/g, " ");
      if (w.type === "official" && officialCount > 1) {
        label = new URL(w.url).hostname.replace(/^www\./, "");
      }
      return { url: w.url, label, rank: STUDIO_LINK_ORDER.indexOf(w.type) };
    })
    .sort((a, b) => (a.rank === -1 ? 99 : a.rank) - (b.rank === -1 ? 99 : b.rank));
});

// ── Description ─────────────────────────────────────────────────────────────

// Clamped to 5 lines (CSS). Whether that actually hides text depends on the
// width, so the browser measures it; the character count is only the
// prerender-time guess.
const DESCRIPTION_CLAMP = 420;
const descriptionExpanded = ref(false);
watch(slug, () => (descriptionExpanded.value = false));
const description = computed(() => studio.value?.description?.trim() ?? "");
const descriptionEl = ref<HTMLElement | null>(null);
const descriptionOverflows = ref<boolean | null>(null); // null = not measured yet

function measureDescription() {
  const el = descriptionEl.value;
  if (!el || descriptionExpanded.value) return;
  descriptionOverflows.value = el.scrollHeight > el.clientHeight + 1;
}

watch([description, descriptionEl], () => nextTick(measureDescription));
onMounted(() => window.addEventListener("resize", measureDescription));
onUnmounted(() => window.removeEventListener("resize", measureDescription));

const descriptionLong = computed(() =>
  descriptionExpanded.value ||
  (descriptionOverflows.value ?? description.value.length > DESCRIPTION_CLAMP),
);

// ── Divisions ───────────────────────────────────────────────────────────────

// Nintendo has 20 divisions; show the biggest few and let the rest expand.
const DIVISIONS_SHOWN = 8;
const divisionsExpanded = ref(false);
watch(slug, () => (divisionsExpanded.value = false));

// On the parent's own page its name is implied: "Nintendo R&D1" → "R&D1".
function divisionLabel(name: string): string {
  const prefix = `${studioName.value} `;
  return name.startsWith(prefix) && name.length > prefix.length ? name.slice(prefix.length) : name;
}

const visibleDivisions = computed(() =>
  divisionsExpanded.value ? divisions.value : divisions.value.slice(0, DIVISIONS_SHOWN),
);
const hiddenDivisionCount = computed(() => Math.max(0, divisions.value.length - DIVISIONS_SHOWN));

// ── Composers ───────────────────────────────────────────────────────────────

// Every composer on the studio's soundtracks here, most soundtracks first.
const allComposers = computed(() => {
  const counts = new Map<string, number>();
  for (const s of studioSoundtracks.value) {
    for (const c of s.composers ?? []) {
      if (c === "Various Artists") continue;
      counts.set(c, (counts.get(c) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([name, count]) => ({ name, count, slug: toSlug(name) }));
});

// The top few in a scrolling row; the rest expand into a wrapping grid.
const COMPOSERS_SHOWN = 8;
const composersExpanded = ref(false);
watch(slug, () => (composersExpanded.value = false));

const visibleComposers = computed(() =>
  composersExpanded.value ? allComposers.value : allComposers.value.slice(0, COMPOSERS_SHOWN),
);
const hiddenComposerCount = computed(() => Math.max(0, allComposers.value.length - COMPOSERS_SHOWN));

// Portraits for whoever is on screen (the store skips ones it already has).
watch(
  visibleComposers,
  (list) => {
    if (!import.meta.env.SSR && list.length) composerStore.fetchMany(list.map((c) => c.slug));
  },
  { immediate: true },
);

// ── Head ────────────────────────────────────────────────────────────────────

useHead(computed(() => {
  const games = studioSoundtracks.value.slice(0, 3).map((s) => s.game_title);
  const description = games.length
    ? `Video game soundtracks from ${studioName.value} games, including ${games.join(", ")}, on SoundTrek.`
    : `Video game soundtracks by ${studioName.value} on SoundTrek.`;
  const title = `${studioName.value} Soundtracks | SoundTrek`;
  const url = `https://soundtrek.app/studio/${slug.value}`;
  const st = studio.value;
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
    script: st
      ? [
          {
            type: "application/ld+json",
            innerHTML: JSON.stringify({
              "@context": "https://schema.org",
              "@type": "Organization",
              name: st.name,
              url,
              ...(st.logo_url ? { logo: st.logo_url } : {}),
              ...(st.founded_year ? { foundingDate: String(st.founded_year) } : {}),
              ...(countryName.value
                ? { address: { "@type": "PostalAddress", addressCountry: st.country } }
                : {}),
              ...(parent.value
                ? {
                    parentOrganization: {
                      "@type": "Organization",
                      name: parent.value.name,
                      url: `https://soundtrek.app/studio/${parent.value.slug}`,
                    },
                  }
                : {}),
              ...(links.value.length ? { sameAs: links.value.map((l) => l.url) } : {}),
            }),
          },
        ]
      : [],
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
        <div class="studio-header">
          <div v-if="logoUrl" class="studio-logo">
            <img :src="logoUrl" :alt="`${studioName} logo`" @error="logoBroken = true" />
          </div>
          <PageHero label="Studio" :title="studioName" :subtitle="subtitle" />
        </div>

        <ul v-if="hasFacts" class="facts">
          <li v-if="countryName">{{ countryName }}</li>
          <li v-if="studio?.founded_year">Founded {{ studio.founded_year }}</li>
          <li v-if="parent">
            Part of
            <RouterLink :to="`/studio/${parent.slug}`" class="parent-link">{{ parent.name }}</RouterLink>
          </li>
          <li v-if="statusLabel" class="status-chip">{{ statusLabel }}</li>
        </ul>

        <div v-if="links.length" class="links">
          <a
            v-for="l in links"
            :key="l.url"
            :href="l.url"
            target="_blank"
            rel="noopener noreferrer"
            class="link-chip"
          >
            {{ l.label }}
            <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="M7 17 17 7M8 7h9v9" />
            </svg>
          </a>
        </div>

        <div v-if="description" class="about">
          <p
            id="studio-description"
            ref="descriptionEl"
            class="description"
            :class="{ clamped: !descriptionExpanded }"
          >{{ description }}</p>
          <div
            v-if="descriptionLong || studio?.description_source === 'igdb'"
            class="about-footer"
          >
            <button
              v-if="descriptionLong"
              type="button"
              class="more-btn"
              aria-controls="studio-description"
              :aria-expanded="descriptionExpanded"
              @click="descriptionExpanded = !descriptionExpanded"
            >
              {{ descriptionExpanded ? "Show less" : "Show more" }}
            </button>
            <span v-if="studio?.description_source === 'igdb'" class="source">Source: <a href="https://www.igdb.com" target="_blank" rel="noopener noreferrer">IGDB.com</a></span>
          </div>
        </div>

        <nav v-if="divisions.length" class="divisions" aria-label="Divisions">
          <h2 class="section-heading">Divisions</h2>
          <div class="chip-row">
            <RouterLink
              v-for="d in visibleDivisions"
              :key="d.slug"
              :to="`/studio/${d.slug}`"
              class="division-chip"
              :title="d.name"
            >
              {{ divisionLabel(d.name) }}
              <span class="division-count">{{ d.soundtrack_count }}</span>
            </RouterLink>
            <button
              v-if="hiddenDivisionCount > 0"
              type="button"
              class="division-chip division-chip--more"
              :aria-expanded="divisionsExpanded"
              @click="divisionsExpanded = !divisionsExpanded"
            >
              {{ divisionsExpanded ? "Show fewer" : `+${hiddenDivisionCount} more` }}
            </button>
          </div>
        </nav>

        <section v-if="allComposers.length" class="composers" aria-label="Composers">
          <div class="section-head">
            <h2 class="section-heading">Composers</h2>
            <button
              v-if="hiddenComposerCount > 0"
              type="button"
              class="section-toggle"
              aria-controls="studio-composers"
              :aria-expanded="composersExpanded"
              @click="composersExpanded = !composersExpanded"
            >
              {{ composersExpanded ? "Show fewer" : `Show all ${allComposers.length}` }}
            </button>
          </div>
          <div id="studio-composers" class="composer-row" :class="{ 'composer-row--all': composersExpanded }">
            <RouterLink
              v-for="c in visibleComposers"
              :key="c.slug"
              :to="`/composer/${c.slug}`"
              class="composer-card"
            >
              <div class="composer-avatar">
                <img
                  v-if="composerCache.get(c.slug)?.image_url"
                  :src="composerCache.get(c.slug)!.image_url!"
                  :alt="c.name"
                  referrerpolicy="no-referrer"
                />
                <svg v-else class="silhouette" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M12 12c2.7 0 4.8-2.1 4.8-4.8S14.7 2.4 12 2.4 7.2 4.5 7.2 7.2 9.3 12 12 12zm0 2.4c-3.2 0-9.6 1.6-9.6 4.8v2.4h19.2v-2.4c0-3.2-6.4-4.8-9.6-4.8z" />
                </svg>
              </div>
              <span class="composer-name">{{ c.name }}</span>
              <span class="composer-count">{{ c.count }} {{ c.count === 1 ? "soundtrack" : "soundtracks" }}</span>
            </RouterLink>
          </div>
        </section>

        <div v-if="studioSoundtracks.length === 0" class="state">
          <p>No soundtracks found for this studio.</p>
          <RouterLink to="/" class="home-link">Back to discovery</RouterLink>
        </div>

        <template v-else>
          <h2 v-if="divisions.length || allComposers.length" class="section-heading">Soundtracks</h2>
          <SoundtrackBrowser :soundtracks="studioSoundtracks" secondary="composers" />
        </template>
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

/* ── Header ─────────────────────────────────────────────────────────────── */

.studio-header {
  margin: 20px 0 8px;
  display: flex;
  align-items: center;
  gap: 1.5rem;
}

/* IGDB logos are mostly dark artwork on transparency, so they sit on a light
   tile rather than the page's dark background. */
.studio-logo {
  flex-shrink: 0;
  width: 160px;
  height: 160px;
  padding: 18px;
  border-radius: 16px;
  background: #f4f4f5;
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
}

.studio-logo img {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  display: block;
}

.facts {
  list-style: none;
  margin: 0 0 1rem;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.35rem 0;
  font-size: 0.9rem;
  color: var(--text-secondary);
}

.facts li + li::before {
  content: "·";
  margin: 0 0.6rem;
  color: var(--text-muted);
}

.parent-link {
  color: var(--text-primary);
  font-weight: 500;
  text-decoration: none;
}
.parent-link:hover {
  color: var(--accent);
}

.status-chip {
  font-size: 0.72rem;
  font-weight: 600;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--text-muted);
}

/* ── Links ──────────────────────────────────────────────────────────────── */

.links {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
  margin-bottom: 1.5rem;
}

.link-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.3rem 0.7rem;
  border: 1px solid var(--border);
  border-radius: 999px;
  font-size: 0.8rem;
  color: var(--text-secondary);
  text-decoration: none;
  transition: border-color 0.15s, color 0.15s;
}
.link-chip:hover {
  border-color: var(--accent);
  color: var(--text-primary);
}

/* ── Description ────────────────────────────────────────────────────────── */

.about {
  max-width: 680px;
  margin-bottom: 1.75rem;
}

.description {
  margin: 0;
  font-size: 0.95rem;
  line-height: 1.6;
  color: var(--text-secondary);
  white-space: pre-line;
}

.description.clamped {
  display: -webkit-box;
  -webkit-line-clamp: 5;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.about-footer {
  display: flex;
  align-items: center;
  gap: 1rem;
  margin-top: 0.5rem;
}

.more-btn {
  padding: 0;
  border: none;
  background: none;
  font-size: 0.85rem;
  font-weight: 600;
  color: var(--accent);
  cursor: pointer;
}
.more-btn:hover {
  text-decoration: underline;
}

.source {
  font-size: 0.75rem;
  color: var(--text-muted);
}
.source a {
  color: inherit;
}

/* ── Sections ───────────────────────────────────────────────────────────── */

.section-heading {
  margin: 0 0 0.75rem;
  font-size: 0.8rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-muted);
}

.divisions,
.composers {
  margin-bottom: 1.75rem;
}

.chip-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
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

.division-chip--more {
  font: inherit;
  font-size: 0.8rem;
  background: none;
  border-style: dashed;
  color: var(--accent);
  cursor: pointer;
}

.division-count {
  font-size: 0.72rem;
  color: var(--text-muted);
}

/* Composers: one horizontally scrolling row of avatars. */
.composer-row {
  display: flex;
  gap: 0.5rem;
  overflow-x: auto;
  padding-bottom: 0.25rem;
  scrollbar-width: thin;
}

.composer-card {
  flex: 0 0 112px;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.15rem;
  padding: 0.6rem 0.4rem;
  border-radius: 10px;
  text-align: center;
  text-decoration: none;
  transition: background 0.15s;
}
.composer-card:hover {
  background: var(--surface-2);
}

/* Expanded: every composer, wrapping onto as many rows as it takes. */
.composer-row--all {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
  overflow-x: visible;
}

/* A heading with its toggle on the right, so it's in view however wide the row. */
.section-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 0.75rem;
}
.section-head .section-heading {
  margin-bottom: 0;
}

.section-toggle {
  padding: 0;
  border: none;
  background: none;
  font: inherit;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--accent);
  cursor: pointer;
}
.section-toggle:hover {
  text-decoration: underline;
}

.composer-avatar {
  width: 64px;
  height: 64px;
  margin-bottom: 0.35rem;
  border-radius: 50%;
  overflow: hidden;
  background: var(--surface-2);
  border: 1px solid var(--border);
  display: flex;
  align-items: center;
  justify-content: center;
}

.composer-avatar img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.composer-avatar .silhouette {
  width: 60%;
  height: 60%;
  color: var(--border);
}

.composer-name {
  max-width: 100%;
  font-size: 0.82rem;
  font-weight: 600;
  line-height: 1.25;
  color: var(--text-primary);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.composer-count {
  font-size: 0.72rem;
  color: var(--text-muted);
}

/* ── States ─────────────────────────────────────────────────────────────── */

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

  .studio-header {
    gap: 1rem;
  }

  .studio-logo {
    width: 84px;
    height: 84px;
    padding: 10px;
    border-radius: 12px;
  }
}
</style>
