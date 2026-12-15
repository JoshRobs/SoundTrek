<script setup lang="ts">
import { ref, computed, watch, onMounted, onUnmounted } from "vue";
import { useRouter } from "vue-router";
import { storeToRefs } from "pinia";
import { supabase } from "@/lib/supabase";
import { useComposerStore } from "@/stores/composers";
import { toSlug } from "@/utils/slug";
import type { SearchSelection } from "@/utils/searchSelection";
import AppIcon from "@/components/AppIcon.vue";
import type { Soundtrack } from "@/types/soundtrack";

const props = withDefaults(
  defineProps<{ autofocus?: boolean; compact?: boolean }>(),
  {
    autofocus: true,
    compact: false,
  },
);
const emit = defineEmits<{ select: [result: SearchSelection] }>();

const router = useRouter();
const composerStore = useComposerStore();
const { cache: composerCache } = storeToRefs(composerStore);

const query = ref("");
const focused = ref(false);   // controls focus-ring styling only
const dropdownOpen = ref(false);
const activeIdx = ref(-1);
const inputEl = ref<HTMLInputElement>();
const searchWrapEl = ref<HTMLElement>();

function normalize(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

type SearchResult =
  | { kind: "soundtrack"; s: Soundtrack }
  | { kind: "composer"; name: string; slug: string; count: number }
  | {
      kind: "studio";
      name: string;
      slug: string;
      count: number;
      parentName: string | null;
      logoUrl: string | null;
    };

interface StudioSearchRow {
  slug: string;
  name: string;
  parent_name: string | null;
  logo_url: string | null;
  soundtrack_count: number;
}

const MAX_RESULTS = 8;
// Slots kept for composer/studio matches so they aren't crowded out by the
// (up to 20) game-title matches.
const ENTITY_SLOTS = 3;

// Alternates composers and studios so neither crowds out the other.
function interleave<T>(a: T[], b: T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (i < a.length) out.push(a[i]);
    if (i < b.length) out.push(b[i]);
  }
  return out;
}

function resultKey(r: SearchResult): string {
  return r.kind === "soundtrack" ? r.s.id : `${r.kind}-${r.slug}`;
}

function titleScore(title: string, q: string): number {
  const t = normalize(title);
  if (t === q) return 4;                                   // exact match
  if (t.startsWith(q + ' ') || t === q) return 3;         // starts with query
  if (t.split(' ').some((w) => w === q)) return 2;        // a word is exact match
  if (t.startsWith(q)) return 1;                          // title starts with query (no space boundary)
  return 0;                                                // just contains
}

const results = ref<SearchResult[]>([]);
const searching = ref(false);
let searchTimer: ReturnType<typeof setTimeout> | undefined;

async function runSearch(raw: string) {
  const q = normalize(raw.trim());
  if (!q) {
    results.value = [];
    searching.value = false;
    return;
  }

  const [{ data: soundtracks }, { data: composers }, { data: studios }] = await Promise.all([
    supabase.rpc("search_soundtracks", { q: raw.trim(), p_limit: 20 }),
    supabase.rpc("search_composers", { q: raw.trim(), p_limit: 5 }),
    supabase.rpc("search_studios", { q: raw.trim(), p_limit: 5 }),
  ]);

  // Bail if the query changed while these requests were in flight
  if (normalize(query.value.trim()) !== q) return;

  const sortedTitleMatches: SearchResult[] = ((soundtracks as Soundtrack[]) ?? [])
    .map((s) => ({ result: { kind: "soundtrack", s } as SearchResult, score: titleScore(s.game_title, q) }))
    .sort((a, b) => b.score - a.score)
    .map((m) => m.result);

  const composerResults: SearchResult[] = (
    (composers as { name: string; count: number }[]) ?? []
  ).map(({ name, count }) => ({ kind: "composer", name, slug: toSlug(name), count: Number(count) }));

  const studioResults: SearchResult[] = ((studios as StudioSearchRow[]) ?? []).map((s) => ({
    kind: "studio",
    name: s.name,
    slug: s.slug,
    count: Number(s.soundtrack_count),
    parentName: s.parent_name,
    logoUrl: s.logo_url,
  }));

  const entities = interleave(composerResults, studioResults);
  const titleSlots = MAX_RESULTS - Math.min(entities.length, ENTITY_SLOTS);
  results.value = [...sortedTitleMatches.slice(0, titleSlots), ...entities].slice(0, MAX_RESULTS);
  searching.value = false;
}

// Dropdown appears the moment there's a query, showing a loading state
// immediately instead of waiting on the debounce + network round trip.
const showDropdown = computed(
  () => dropdownOpen.value && query.value.trim().length > 0,
);

watch(query, (q) => {
  activeIdx.value = -1;
  clearTimeout(searchTimer);
  searching.value = !!q.trim();
  results.value = [];
  // Typing reopens the dropdown — selecting a result (or Escape) closes it
  // without blurring the input, so focus alone can't be the open trigger.
  if (q.trim()) dropdownOpen.value = true;
  searchTimer = setTimeout(() => runSearch(q), 250);
});

// Fetch profile images for composer results as they appear in the dropdown
watch(
  results,
  (list) => {
    const slugs: string[] = [];
    for (const r of list) if (r.kind === "composer") slugs.push(r.slug);
    if (slugs.length) composerStore.fetchMany(slugs);
  },
  { immediate: true },
);

function select(r: SearchResult) {
  query.value = "";
  dropdownOpen.value = false;
  if (r.kind === "composer") emit("select", { type: "composer", slug: r.slug });
  else if (r.kind === "studio") emit("select", { type: "studio", slug: r.slug });
  else emit("select", { type: "soundtrack", id: r.s.slug ?? r.s.id });
}

function onKeydown(e: KeyboardEvent) {
  if (!showDropdown.value) return;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    activeIdx.value = Math.min(activeIdx.value + 1, results.value.length - 1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    activeIdx.value = Math.max(activeIdx.value - 1, -1);
  } else if (e.key === "Enter") {
    e.preventDefault();
    if (activeIdx.value >= 0) {
      select(results.value[activeIdx.value]);
    } else if (query.value.trim()) {
      dropdownOpen.value = false;
      router.push(`/search?q=${encodeURIComponent(query.value.trim())}`);
      query.value = "";
    }
  } else if (e.key === "Escape") {
    dropdownOpen.value = false;
    activeIdx.value = -1;
  }
}

function goToSearch() {
  if (!query.value.trim()) return;
  dropdownOpen.value = false;
  router.push(`/search?q=${encodeURIComponent(query.value.trim())}`);
  query.value = "";
}

function onBlur() {
  setTimeout(() => {
    focused.value = false;
    // intentionally leave dropdownOpen — iOS "Done" button triggers blur but
    // the user may still want to tap a result
  }, 150);
}

function onDocPointerdown(e: PointerEvent) {
  if (!searchWrapEl.value?.contains(e.target as Node)) {
    dropdownOpen.value = false;
    focused.value = false;
    activeIdx.value = -1;
  }
}

function onFocus() {
  focused.value = true;
  dropdownOpen.value = true;
}

onMounted(() => {
  if (props.autofocus) inputEl.value?.focus();
  document.addEventListener("pointerdown", onDocPointerdown);
});

onUnmounted(() => {
  document.removeEventListener("pointerdown", onDocPointerdown);
});
</script>

<template>
  <div ref="searchWrapEl" class="search-wrap">
    <div class="search-box" :class="{ focused, compact }">
      <button class="search-icon-btn" aria-label="Search" @mousedown.prevent @click="goToSearch">
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <circle cx="11" cy="11" r="8" />
          <path d="m21 21-4.35-4.35" />
        </svg>
      </button>
      <input
        ref="inputEl"
        v-model="query"
        class="search-input"
        type="text"
        placeholder="Search games, composers or studios…"
        autocomplete="off"
        spellcheck="false"
        @focus="onFocus"
        @blur="onBlur"
        @keydown="onKeydown"
      />
      <button
        v-if="query"
        class="clear-btn"
        @mousedown.prevent
        @click="
          query = '';
          inputEl?.focus();
        "
      >
        <AppIcon name="close-icon" :size="14" />
      </button>
    </div>

    <Transition name="dropdown">
      <ul v-if="showDropdown" class="dropdown" role="listbox">
        <li v-if="searching" class="dropdown-status">
          <div class="spinner" style="--spinner-size: 16px" />
          <span>Searching…</span>
        </li>
        <li v-else-if="results.length === 0" class="dropdown-status">
          No results
        </li>
        <template v-else>
          <li
            v-for="(r, i) in results"
            :key="resultKey(r)"
            class="dropdown-item"
            :class="{ active: i === activeIdx }"
            role="option"
            @mousedown.prevent
            @click="select(r)"
          >
            <template v-if="r.kind === 'composer'">
              <div class="item-thumb item-thumb--composer">
                <img
                  v-if="composerCache.get(r.slug)?.image_url"
                  :src="composerCache.get(r.slug)!.image_url!"
                  :alt="r.name"
                  referrerpolicy="no-referrer"
                />
                <svg
                  v-else
                  class="thumb-fallback thumb-fallback--composer"
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                >
                  <path
                    d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"
                  />
                </svg>
              </div>
              <div class="item-info">
                <span class="item-title">{{ r.name }}</span>
                <span class="item-meta">Composer · {{ r.count }} {{ r.count === 1 ? 'soundtrack' : 'soundtracks' }}</span>
              </div>
            </template>
            <template v-else-if="r.kind === 'studio'">
              <div class="item-thumb item-thumb--studio">
                <img v-if="r.logoUrl" :src="r.logoUrl" :alt="r.name" />
                <svg
                  v-else
                  class="thumb-fallback thumb-fallback--studio"
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="1.8"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-5h6v5M9 10h.01M15 10h.01" />
                </svg>
              </div>
              <div class="item-info">
                <span class="item-title">{{ r.name }}</span>
                <span class="item-meta">Studio<template v-if="r.parentName"> · {{ r.parentName }}</template> · {{ r.count }} {{ r.count === 1 ? 'soundtrack' : 'soundtracks' }}</span>
              </div>
            </template>
            <template v-else>
              <div class="item-thumb">
                <img
                  v-if="r.s.cover_image_url"
                  :src="r.s.cover_image_url"
                  :alt="r.s.game_title"
                />
                <span v-else class="thumb-fallback">🎮</span>
              </div>
              <div class="item-info">
                <span class="item-title">{{ r.s.game_title }}</span>
                <span class="item-meta">{{ r.s.composers.join(', ') || r.s.studio }} · {{ r.s.release_year }}</span>
              </div>
            </template>
          </li>
        </template>
      </ul>
    </Transition>
  </div>
</template>

<style scoped>
.search-wrap {
  position: relative;
  width: 100%;
}

.search-box {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0 1rem;
  height: 58px;
  border-radius: 14px;
  border: 1.5px solid var(--border);
  background: var(--card);
  transition:
    border-color 0.2s,
    box-shadow 0.2s;
}

.search-box.focused {
  border-color: var(--accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 20%, transparent);
}

.search-icon-btn {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: color 0.15s;
}

.search-icon-btn:hover {
  color: var(--text-primary);
}

.search-input {
  flex: 1;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 1rem;
  outline: none;
}

.search-input::placeholder {
  color: var(--text-muted);
}

.clear-btn {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: none;
  background: var(--surface-2);
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.15s,
    color 0.15s;
}

.clear-btn:hover {
  background: var(--border);
  color: var(--text-primary);
}

.dropdown {
  position: absolute;
  top: calc(100% + 6px);
  left: 0;
  right: 0;
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 8px;
  overflow: hidden;
  list-style: none;
  margin: 0;
  padding: 0.3rem;
  z-index: 20;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.45);
}

.dropdown-status {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.75rem;
  color: var(--text-muted);
  font-size: 0.85rem;
}

.dropdown-item {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  padding: 0.55rem 0.75rem;
  border-radius: 4px;
  cursor: pointer;
  transition: background 0.12s;
}

.dropdown-item:hover,
.dropdown-item.active {
  background: var(--surface-2);
}

.item-thumb {
  width: 56px;
  height: 56px;
  border-radius: 3px;
  overflow: hidden;
  flex-shrink: 0;
  background: var(--surface-2);
  display: flex;
  align-items: center;
  justify-content: center;
}

.item-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.thumb-fallback {
  font-size: 1.1rem;
}

.item-thumb--composer {
  border-radius: 50%;
}

.thumb-fallback--composer {
  color: var(--text-muted);
}

/* Light tile, as on the studio page: IGDB logos are mostly dark artwork on
   transparency and vanish on the dark thumbnail background. */
.item-thumb--studio:has(img) {
  background: #f4f4f5;
}

.item-thumb--studio img {
  object-fit: contain;
  padding: 6px;
}

.thumb-fallback--studio {
  color: var(--text-muted);
}

.item-info {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.item-title {
  font-size: 1.1rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.item-meta {
  font-size: 0.92rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.dropdown-enter-active,
.dropdown-leave-active {
  transition:
    opacity 0.15s ease,
    transform 0.15s ease;
}
.dropdown-enter-from,
.dropdown-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}

.search-box.compact {
  height: 38px;
  border-radius: 8px;
  padding: 0 0.65rem;
  gap: 0.4rem;
}

.search-box.compact .search-input {
  font-size: 0.85rem;
}

.search-box.compact .clear-btn {
  width: 16px;
  height: 16px;
  background: transparent;
  border-radius: 0;
  color: var(--text-muted);
  padding: 0;
}

.search-box.compact .clear-btn:hover {
  background: transparent;
  color: var(--text-primary);
}

@media (max-width: 768px) {
  .search-box.compact .search-input {
    font-size: 1rem;
  }
}
</style>
