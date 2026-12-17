<script setup lang="ts">
import {
  computed,
  onMounted,
  onUnmounted,
  ref,
  useTemplateRef,
  watch,
} from "vue";
import { useHead } from "@unhead/vue";
import {
  RouterLink,
  useRoute,
  useRouter,
  type LocationQuery,
  type LocationQueryRaw,
} from "vue-router";
import { supabase, SOUNDTRACK_LIST_COLUMNS } from "@/lib/supabase";
import { useSoundtrackStore } from "@/stores/soundtracks";
import PageHero from "@/components/PageHero.vue";
import CoverCard from "@/components/CoverCard.vue";
import AppIcon from "@/components/AppIcon.vue";
import type { Soundtrack } from "@/types/soundtrack";

// The catalog is browsed one page at a time: catalog_search() (migration 023)
// filters by search term, PostgREST narrows by letter, sorts and pages, and
// catalog_letter_counts() feeds the letter bar. Nothing here loads the whole
// table.

const PAGE_SIZE = 48;
const LETTERS = ["#", ..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

type OrderBy = readonly (readonly [column: string, ascending: boolean])[];
const SORTS = {
  title: { label: "Title A–Z", order: [["sort_title", true]] },
  newest: {
    label: "Newest releases",
    order: [["release_year", false], ["sort_title", true]],
  },
  oldest: {
    label: "Oldest releases",
    order: [["release_year", true], ["sort_title", true]],
  },
  added: { label: "Recently added", order: [["created_at", false]] },
  popular: {
    label: "Most liked",
    order: [["total_likes", false], ["sort_title", true]],
  },
} as const satisfies Record<string, { label: string; order: OrderBy }>;
type SortKey = keyof typeof SORTS;
const SORT_KEYS = Object.keys(SORTS) as SortKey[];

interface CatalogState {
  letter: string | null;
  q: string;
  sort: SortKey;
  page: number;
}
const DEFAULTS: CatalogState = { letter: null, q: "", sort: "title", page: 1 };

type CatalogRow = Soundtrack & { letter: string; sort_title: string };

const route = useRoute();
const router = useRouter();
const store = useSoundtrackStore();

useHead({
  title: "Catalog | SoundTrek",
  meta: [
    {
      name: "description",
      content:
        "Browse every video game soundtrack on SoundTrek from A to Z, or filter by title, composer or studio.",
    },
    { property: "og:title", content: "Catalog | SoundTrek" },
    {
      property: "og:description",
      content:
        "Browse every video game soundtrack on SoundTrek from A to Z, or filter by title, composer or studio.",
    },
    { property: "og:url", content: "https://soundtrek.app/catalog" },
  ],
});

// ── State lives in the URL ──────────────────────────────────────────────────
// So letters, searches and pages can be shared, bookmarked and walked with
// the back button. The page is prerendered without a query, so until it has
// mounted it renders the defaults — matching the static HTML it hydrates.
const hydrated = ref(false);

function parseQuery(query: LocationQuery): CatalogState {
  const str = (v: LocationQuery[string]) =>
    (Array.isArray(v) ? v[0] : v) ?? "";
  const letter = str(query.letter).toUpperCase();
  const sort = str(query.sort) as SortKey;
  const page = Number.parseInt(str(query.page), 10);
  return {
    letter: LETTERS.includes(letter) ? letter : null,
    q: str(query.q).trim(),
    sort: SORT_KEYS.includes(sort) ? sort : "title",
    page: Number.isFinite(page) && page > 1 ? page : 1,
  };
}

const state = computed(() =>
  hydrated.value ? parseQuery(route.query) : DEFAULTS,
);

function toQuery(patch: Partial<CatalogState>): LocationQueryRaw {
  const next = { ...state.value, ...patch };
  const query: LocationQueryRaw = {};
  if (next.q) query.q = next.q;
  if (next.letter) query.letter = next.letter;
  if (next.sort !== "title") query.sort = next.sort;
  if (next.page > 1) query.page = String(next.page);
  return query;
}

function go(patch: Partial<CatalogState>, replace = false) {
  const to = { query: toQuery(patch) };
  if (replace) router.replace(to);
  else router.push(to);
}

// ── Search box ──────────────────────────────────────────────────────────────
// Typing filters the list after a short pause. A search spans every letter
// (the letter bar then shows which letters have matches). Starting a search
// adds a history entry, so Back returns to what was being browsed; refining
// it replaces that entry rather than adding one per keystroke.
const searchInput = ref("");
let searchTimer: ReturnType<typeof setTimeout> | undefined;
let lastCommitted = "";

function commitSearch() {
  clearTimeout(searchTimer);
  const q = searchInput.value.trim();
  if (q === state.value.q) return;
  lastCommitted = q;
  go({ q, letter: null, page: 1 }, state.value.q !== "");
}

function onSearchInput() {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(commitSearch, 250);
}

function clearSearch() {
  searchInput.value = "";
  commitSearch();
}

// Back/forward (or a link) changed the search: show it in the box. Skipped
// for our own commits, which may lag what has been typed since.
watch(
  () => state.value.q,
  (q) => {
    if (q !== lastCommitted) {
      searchInput.value = q;
      lastCommitted = q;
    }
  },
);

// ── List vs grid ────────────────────────────────────────────────────────────
const VIEW_KEY = "catalog-view";
const view = ref<"list" | "grid">("list");
function setView(v: "list" | "grid") {
  view.value = v;
  try {
    localStorage.setItem(VIEW_KEY, v);
  } catch {
    /* private mode — the choice just won't persist */
  }
}

// ── Letter counts ───────────────────────────────────────────────────────────
const letterCounts = ref<Map<string, number> | null>(null);
let countsToken = 0;

async function loadCounts(q: string) {
  const token = ++countsToken;
  const { data, error: err } = await supabase.rpc("catalog_letter_counts", {
    q: q || null,
  });
  if (token !== countsToken || err) return;
  letterCounts.value = new Map(
    ((data ?? []) as { letter: string; count: number }[]).map((r) => [
      r.letter,
      Number(r.count),
    ]),
  );
}

const letterCount = (l: string) => letterCounts.value?.get(l) ?? 0;

// ── Page of results ─────────────────────────────────────────────────────────
const rows = ref<CatalogRow[]>([]);
const total = ref<number | null>(null);
const loading = ref(true);
const error = ref<string | null>(null);
let pageToken = 0;

async function loadPage(s: CatalogState) {
  const token = ++pageToken;
  loading.value = true;
  error.value = null;

  let req = supabase
    .rpc("catalog_search", { q: s.q || null }, { count: "exact" })
    .select(`${SOUNDTRACK_LIST_COLUMNS},letter,sort_title`);
  if (s.letter) req = req.eq("letter", s.letter);
  for (const [column, ascending] of SORTS[s.sort].order) {
    req = req.order(column, { ascending, nullsFirst: false });
  }
  const from = (s.page - 1) * PAGE_SIZE;

  try {
    const { data, count, error: err } = await req
      .order("id")
      .range(from, from + PAGE_SIZE - 1);
    if (token !== pageToken) return;
    const list = (data ?? []) as unknown as CatalogRow[];

    // Past the last page (an old link, or the catalog shrank): PostgREST
    // answers 416 without a count, so start again from the first page.
    if (err?.code === "PGRST103" || (!err && !list.length && s.page > 1)) {
      go({ page: 1 }, true);
      return;
    }
    if (err) throw err;

    rows.value = list;
    total.value = count ?? list.length;
  } catch (e) {
    if (token !== pageToken) return;
    error.value =
      e instanceof Error
        ? e.message
        : ((e as { message?: string })?.message ?? "Couldn't load the catalog.");
  } finally {
    if (token === pageToken) loading.value = false;
  }
}

function retry() {
  loadPage(state.value);
  if (!letterCounts.value) loadCounts(state.value.q);
}

// Keys are null until mounted, so the first real values fire both loads.
const pageKey = computed(() =>
  hydrated.value ? JSON.stringify(state.value) : null,
);
const countsKey = computed(() => (hydrated.value ? state.value.q : null));
watch(pageKey, (k) => k && loadPage(state.value));
watch(countsKey, (q) => q !== null && loadCounts(q));

onMounted(() => {
  try {
    if (localStorage.getItem(VIEW_KEY) === "grid") view.value = "grid";
  } catch {
    /* ignore */
  }
  searchInput.value = lastCommitted = parseQuery(route.query).q;
  hydrated.value = true;
});

onUnmounted(() => clearTimeout(searchTimer));

// ── Pagination ──────────────────────────────────────────────────────────────
const pageCount = computed(() =>
  Math.max(1, Math.ceil((total.value ?? 0) / PAGE_SIZE)),
);

// First, last, and the current page's neighbours; a lone skipped page is
// shown rather than replaced by an ellipsis.
const pageItems = computed<(number | "gap")[]>(() => {
  const n = pageCount.value;
  const cur = Math.min(state.value.page, n);
  const want = new Set([1, n, cur - 1, cur, cur + 1]);
  if (cur <= 3) [2, 3, 4].forEach((p) => want.add(p));
  if (cur >= n - 2) [n - 1, n - 2, n - 3].forEach((p) => want.add(p));
  const pages = [...want].filter((p) => p >= 1 && p <= n).sort((a, b) => a - b);
  const out: (number | "gap")[] = [];
  pages.forEach((p, i) => {
    const prev = pages[i - 1];
    if (prev !== undefined && p - prev === 2) out.push(p - 1);
    else if (prev !== undefined && p - prev > 2) out.push("gap");
    out.push(p);
  });
  return out;
});

const rangeLabel = computed(() => {
  if (!total.value) return "";
  const from = (state.value.page - 1) * PAGE_SIZE + 1;
  const to = Math.min(from + rows.value.length - 1, total.value);
  return `${from.toLocaleString()}–${to.toLocaleString()} of ${total.value.toLocaleString()}`;
});

const summary = computed(() => {
  const s = state.value;
  if (total.value === null) return "";
  const n = total.value.toLocaleString();
  const noun = total.value === 1 ? "soundtrack" : "soundtracks";
  const where = s.letter ? ` under ${s.letter}` : "";
  return s.q ? `${n} ${noun} matching “${s.q}”${where}` : `${n} ${noun}${where}`;
});

// On narrow screens the letter bar is a swipeable strip: keep the current
// letter in view (e.g. arriving on ?letter=S from a link).
const letterNav = useTemplateRef<HTMLElement>("letterNav");
watch(
  () => state.value.letter,
  () => {
    const nav = letterNav.value;
    const el = nav?.querySelector<HTMLElement>(".letter.current");
    if (!nav || !el || nav.scrollWidth <= nav.clientWidth) return;
    const navBox = nav.getBoundingClientRect();
    const elBox = el.getBoundingClientRect();
    nav.scrollLeft += elBox.left - navBox.left - (navBox.width - elBox.width) / 2;
  },
  { flush: "post" },
);

// Letter headings break up the A–Z list when it spans several letters.
const showDividers = computed(
  () => state.value.sort === "title" && !state.value.letter,
);

function playSoundtrack(s: Soundtrack) {
  store.setNowPlaying(s);
}

function soundtrackPath(s: Soundtrack) {
  return `/soundtrack/${s.slug ?? s.id}`;
}

function onSort(e: Event) {
  go({ sort: (e.target as HTMLSelectElement).value as SortKey, page: 1 });
}
</script>

<template>
  <div class="catalog-page">
    <PageHero
      label="Browse"
      title="Catalog"
      subtitle="Every soundtrack on SoundTrek, from A to Z."
    />

    <div class="toolbar">
      <div class="toolbar-row">
        <label class="search">
          <svg
            class="search-icon"
            width="16"
            height="16"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            v-model="searchInput"
            type="search"
            class="search-input"
            placeholder="Filter by title, composer or studio"
            aria-label="Filter the catalog"
            autocomplete="off"
            spellcheck="false"
            @input="onSearchInput"
            @keydown.enter.prevent="commitSearch"
            @keydown.esc="clearSearch"
          />
          <button
            v-if="searchInput"
            type="button"
            class="search-clear"
            aria-label="Clear filter"
            @click="clearSearch"
          >
            <AppIcon name="close-icon" :size="14" />
          </button>
        </label>

        <select
          class="sort-select"
          aria-label="Sort by"
          :value="state.sort"
          @change="onSort"
        >
          <option v-for="key in SORT_KEYS" :key="key" :value="key">
            {{ SORTS[key].label }}
          </option>
        </select>

        <div class="view-toggle" role="group" aria-label="Layout">
          <button
            type="button"
            :class="{ on: view === 'list' }"
            :aria-pressed="view === 'list'"
            aria-label="List"
            title="List"
            @click="setView('list')"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true">
              <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />
            </svg>
          </button>
          <button
            type="button"
            :class="{ on: view === 'grid' }"
            :aria-pressed="view === 'grid'"
            aria-label="Grid"
            title="Grid"
            @click="setView('grid')"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true">
              <rect x="4" y="4" width="6.5" height="6.5" rx="1" />
              <rect x="13.5" y="4" width="6.5" height="6.5" rx="1" />
              <rect x="4" y="13.5" width="6.5" height="6.5" rx="1" />
              <rect x="13.5" y="13.5" width="6.5" height="6.5" rx="1" />
            </svg>
          </button>
        </div>
      </div>

      <nav ref="letterNav" class="letter-nav" aria-label="Jump to letter">
        <RouterLink
          :to="{ query: toQuery({ letter: null, page: 1 }) }"
          class="letter"
          :class="{ current: !state.letter }"
          :aria-current="!state.letter ? 'page' : undefined"
        >
          All
        </RouterLink>
        <template v-for="l in LETTERS" :key="l">
          <span
            v-if="letterCounts && !letterCount(l) && state.letter !== l"
            class="letter empty"
            aria-disabled="true"
          >
            {{ l }}
          </span>
          <RouterLink
            v-else
            :to="{ query: toQuery({ letter: l, page: 1 }) }"
            class="letter"
            :class="{ current: state.letter === l }"
            :aria-current="state.letter === l ? 'page' : undefined"
            :title="
              letterCounts
                ? `${letterCount(l)} soundtrack${letterCount(l) === 1 ? '' : 's'}`
                : undefined
            "
          >
            {{ l }}
          </RouterLink>
        </template>
      </nav>
    </div>

    <div class="results-head">
      <p class="summary" aria-live="polite">{{ summary }}</p>
      <p v-if="pageCount > 1" class="range">{{ rangeLabel }}</p>
    </div>

    <div v-if="error" class="state error">
      <p>{{ error }}</p>
      <button type="button" class="btn" @click="retry">Try again</button>
    </div>

    <div v-else-if="loading && !rows.length" class="state">
      <div class="spinner" />
    </div>

    <div v-else-if="!loading && !rows.length" class="state">
      <p v-if="state.q">Nothing in the catalog matches “{{ state.q }}”.</p>
      <p v-else>No soundtracks here yet.</p>
      <button
        v-if="state.q || state.letter"
        type="button"
        class="btn"
        @click="
          searchInput = '';
          go({ q: '', letter: null, page: 1 });
        "
      >
        Show everything
      </button>
    </div>

    <div v-else class="results" :class="{ stale: loading }">
      <ul v-if="view === 'list'" class="rows">
        <li v-for="(s, i) in rows" :key="s.id" class="row-item">
          <h2
            v-if="showDividers && (i === 0 || rows[i - 1].letter !== s.letter)"
            class="divider"
          >
            {{ s.letter }}
          </h2>
          <div
            class="row"
            :class="{ playing: store.nowPlaying?.id === s.id }"
          >
            <button
              type="button"
              class="thumb"
              :aria-label="`Play ${s.game_title}`"
              @click="playSoundtrack(s)"
            >
              <img
                v-if="s.cover_image_url"
                :src="s.cover_image_url"
                alt=""
                loading="lazy"
                decoding="async"
              />
              <span v-else class="thumb-fallback">🎮</span>
              <span class="thumb-play">
                <AppIcon name="play-icon" :size="18" />
              </span>
            </button>
            <RouterLink :to="soundtrackPath(s)" class="row-link">
              <span class="row-main">
                <span class="row-title">{{ s.game_title }}</span>
                <span class="row-composers">
                  {{ s.composers?.length ? s.composers.join(", ") : "Composer unknown" }}
                </span>
              </span>
              <span class="row-studio">{{ s.studio }}</span>
              <span class="row-meta">
                <span class="row-console">{{ s.console }}</span>
                <span v-if="s.release_year" class="row-year">{{ s.release_year }}</span>
              </span>
            </RouterLink>
          </div>
        </li>
      </ul>

      <div v-else class="grid">
        <div v-for="s in rows" :key="s.id" class="card-slot">
          <CoverCard
            :soundtrack="s"
            show-info
            @click="router.push(soundtrackPath(s))"
            @play="playSoundtrack(s)"
          />
        </div>
      </div>
    </div>

    <nav
      v-if="pageCount > 1 && !error"
      class="pager"
      aria-label="Pages"
    >
      <RouterLink
        v-if="state.page > 1"
        :to="{ query: toQuery({ page: state.page - 1 }) }"
        class="pager-step"
        rel="prev"
      >
        ← Prev
      </RouterLink>
      <span v-else class="pager-step disabled">← Prev</span>

      <div class="pager-pages">
        <template v-for="(p, i) in pageItems" :key="i">
          <span v-if="p === 'gap'" class="pager-gap">…</span>
          <RouterLink
            v-else
            :to="{ query: toQuery({ page: p }) }"
            class="pager-num"
            :class="{ current: p === state.page }"
            :aria-current="p === state.page ? 'page' : undefined"
          >
            {{ p }}
          </RouterLink>
        </template>
      </div>
      <span class="pager-compact">Page {{ state.page }} of {{ pageCount }}</span>

      <RouterLink
        v-if="state.page < pageCount"
        :to="{ query: toQuery({ page: state.page + 1 }) }"
        class="pager-step"
        rel="next"
      >
        Next →
      </RouterLink>
      <span v-else class="pager-step disabled">Next →</span>
    </nav>
  </div>
</template>

<style scoped>
.catalog-page {
  max-width: 1100px;
  width: 100%;
  margin: 0 auto;
  padding: 0 1.5rem 5rem;
}

/* ── Toolbar ──────────────────────────────────────────────────────────────── */
/* Sticks to the top of the scroll area so the letters and filter stay in
   reach while reading down a page. */
.toolbar {
  position: sticky;
  top: 0;
  z-index: 5;
  margin: 0 -1.5rem;
  padding: 0.85rem 1.5rem 0.75rem;
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border-bottom: 1px solid var(--border);
}

.toolbar-row {
  display: flex;
  gap: 0.6rem;
  align-items: center;
}

.search {
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
}

.search-icon {
  position: absolute;
  left: 0.85rem;
  color: var(--text-muted);
  pointer-events: none;
}

.search-input {
  width: 100%;
  height: 40px;
  padding: 0 2.4rem 0 2.5rem;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.9rem;
  outline: none;
  transition: border-color 0.15s;
}

.search-input::placeholder {
  color: var(--text-muted);
}

.search-input:focus {
  border-color: var(--accent);
}

/* Our own clear button replaces the browser's. */
.search-input::-webkit-search-cancel-button {
  display: none;
}

.search-clear {
  position: absolute;
  right: 0.45rem;
  width: 28px;
  height: 28px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.search-clear:hover {
  background: var(--surface);
  color: var(--text-primary);
}

.sort-select {
  height: 40px;
  padding: 0 2rem 0 0.85rem;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface-2)
    url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2.5' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E")
    no-repeat right 0.7rem center;
  color: var(--text-primary);
  font: inherit;
  font-size: 0.85rem;
  appearance: none;
  cursor: pointer;
  outline: none;
}

.sort-select:focus-visible {
  border-color: var(--accent);
}

.view-toggle {
  display: flex;
  height: 40px;
  padding: 3px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface-2);
}

.view-toggle button {
  width: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s,
    color 0.12s;
}

.view-toggle button:hover {
  color: var(--text-secondary);
}

.view-toggle button.on {
  background: var(--surface);
  color: var(--text-primary);
}

/* ── Letter bar ───────────────────────────────────────────────────────────── */
.letter-nav {
  display: flex;
  flex-wrap: wrap;
  gap: 0.2rem;
  margin-top: 0.7rem;
}

.letter {
  min-width: 30px;
  height: 30px;
  padding: 0 0.4rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 6px;
  font-size: 0.8rem;
  font-weight: 600;
  color: var(--text-secondary);
  text-decoration: none;
  transition:
    background 0.12s,
    color 0.12s;
}

a.letter:hover {
  background: var(--surface-2);
  color: var(--accent-light);
}

.letter.current {
  background: var(--accent);
  color: #fff;
}

a.letter.current:hover {
  background: var(--accent);
  color: #fff;
}

.letter.empty {
  color: var(--text-muted);
  opacity: 0.45;
  cursor: default;
}

/* ── Results ──────────────────────────────────────────────────────────────── */
.results-head {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 1rem;
  margin: 1.25rem 0 0.5rem;
  min-height: 1.2rem;
}

.summary,
.range {
  margin: 0;
  font-size: 0.8rem;
  color: var(--text-muted);
}

.summary {
  color: var(--text-secondary);
}

.results {
  transition: opacity 0.15s;
}

/* The previous page stays up while the next loads, dimmed, so the layout
   doesn't collapse to a spinner and back on every click. */
.results.stale {
  opacity: 0.5;
  pointer-events: none;
}

.rows {
  list-style: none;
  margin: 0;
  padding: 0;
}

.divider {
  font-family: "Bebas Neue", sans-serif;
  font-size: 1.75rem;
  font-weight: 400;
  letter-spacing: 0.06em;
  line-height: 1;
  color: var(--accent);
  margin: 1.75rem 0 0.35rem;
  padding-bottom: 0.35rem;
  border-bottom: 1px solid var(--border);
}

.row-item:first-child .divider {
  margin-top: 1rem;
}

.row {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  padding: 0.45rem 0.4rem;
  border-radius: 8px;
  transition: background 0.12s;
}

.row:hover {
  background: var(--surface-2);
}

.thumb {
  position: relative;
  flex-shrink: 0;
  width: 46px;
  height: 46px;
  padding: 0;
  border: none;
  border-radius: 6px;
  overflow: hidden;
  background: var(--surface-2);
  cursor: pointer;
}

.thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.thumb-fallback {
  display: flex;
  width: 100%;
  height: 100%;
  align-items: center;
  justify-content: center;
  font-size: 1.1rem;
}

.thumb-play {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.55);
  color: #fff;
  opacity: 0;
  transition: opacity 0.12s;
}

.row:hover .thumb-play,
.thumb:focus-visible .thumb-play {
  opacity: 1;
}

.row-link {
  flex: 1;
  min-width: 0;
  display: grid;
  grid-template-columns: minmax(0, 1.7fr) minmax(0, 1fr) 10.5rem;
  align-items: center;
  gap: 1rem;
  color: inherit;
  text-decoration: none;
}

.row-main {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  min-width: 0;
}

.row-title {
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.12s;
}

.row-link:hover .row-title,
.row.playing .row-title {
  color: var(--accent-light);
}

.row-composers,
.row-studio {
  font-size: 0.78rem;
  color: var(--text-secondary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* --text-muted is too dim to read at this size on the dark background. */
.row-studio,
.row-meta {
  color: color-mix(in srgb, var(--text-secondary) 70%, transparent);
}

.row-meta {
  display: flex;
  justify-content: flex-end;
  align-items: baseline;
  gap: 0.6rem;
  min-width: 0;
  font-size: 0.75rem;
}

.row-console {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.row-year {
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 1.25rem;
  margin-top: 0.75rem;
}

.card-slot :deep(.cover-wrap) {
  aspect-ratio: 3 / 4;
}

/* ── Pager ────────────────────────────────────────────────────────────────── */
.pager {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  margin-top: 2.5rem;
}

.pager-pages {
  display: flex;
  gap: 0.25rem;
}

.pager-num,
.pager-step,
.pager-gap {
  min-width: 36px;
  height: 36px;
  padding: 0 0.6rem;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  font-size: 0.85rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  color: var(--text-secondary);
  text-decoration: none;
}

.pager-num,
.pager-step {
  border: 1px solid var(--border);
  transition:
    border-color 0.12s,
    color 0.12s;
}

a.pager-num:hover,
a.pager-step:hover {
  border-color: var(--accent);
  color: var(--accent-light);
}

.pager-num.current,
a.pager-num.current:hover {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}

.pager-step.disabled {
  opacity: 0.35;
}

.pager-gap {
  min-width: 20px;
  padding: 0;
  color: var(--text-muted);
}

.pager-compact {
  display: none;
  font-size: 0.85rem;
  color: var(--text-secondary);
}

/* ── States ───────────────────────────────────────────────────────────────── */
.state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 1rem;
  padding: 4rem 1rem;
  color: var(--text-secondary);
  text-align: center;
}

.state p {
  margin: 0;
}

.state.error {
  color: #f87171;
}

.btn {
  padding: 0.5rem 1rem;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-primary);
  font: inherit;
  font-size: 0.85rem;
  font-weight: 600;
  cursor: pointer;
}

.btn:hover {
  border-color: var(--accent);
}

.spinner {
  --spinner-size: 28px;
  width: var(--spinner-size);
  height: var(--spinner-size);
}

/* ── Smaller screens ──────────────────────────────────────────────────────── */
@media (max-width: 900px) {
  .row-link {
    grid-template-columns: minmax(0, 1fr) 9rem;
  }

  .row-studio {
    display: none;
  }
}

@media (max-width: 768px) {
  .catalog-page {
    padding: 0 1rem 4rem;
  }

  .toolbar {
    margin: 0 -1rem;
    padding: 0.65rem 1rem 0.55rem;
  }

  .toolbar-row {
    flex-wrap: wrap;
  }

  .search {
    flex-basis: 100%;
  }

  .sort-select {
    flex: 1;
  }

  /* One swipeable strip instead of three wrapped rows of letters. */
  .letter-nav {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
    margin: 0.55rem -1rem 0;
    padding: 0 1rem;
  }

  .letter-nav::-webkit-scrollbar {
    display: none;
  }

  .letter {
    flex-shrink: 0;
  }

  .row-link {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    gap: 0.1rem;
  }

  .row-meta {
    justify-content: flex-start;
    gap: 0.3rem;
  }

  .row-meta .row-year::before {
    content: "· ";
  }

  .grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 0.75rem;
  }

  .pager-pages {
    display: none;
  }

  .pager-compact {
    display: inline;
  }

  .range {
    display: none;
  }
}

@media (max-width: 480px) {
  .grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

/* Touch screens have no hover to reveal the play overlay; keep a small
   badge visible instead. */
@media (hover: none) {
  .thumb-play {
    inset: auto 3px 3px auto;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    opacity: 1;
  }

  .thumb-play :deep(.app-icon) {
    width: 11px !important;
    height: 11px !important;
  }
}
</style>
