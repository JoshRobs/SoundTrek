<script setup lang="ts">
import { ref, computed, onMounted } from "vue";
import { RouterLink } from "vue-router";
import type { Soundtrack } from "@/types/soundtrack";

// Sortable, filterable grid/list of soundtracks, shared by the composer and
// studio pages. `soundtracks` is expected in popularity order (the "Popular"
// sort just keeps it as given).
const props = defineProps<{
  soundtracks: Soundtrack[];
  // Secondary line under each title: the studio on a composer's page, the
  // composers on a studio's page.
  secondary: "studio" | "composers";
}>();

type SortKey = "popular" | "newest" | "oldest" | "az" | "za";
const sortOptions: { value: SortKey; label: string }[] = [
  { value: "popular", label: "Popular" },
  { value: "newest", label: "Newest" },
  { value: "oldest", label: "Oldest" },
  { value: "az", label: "A–Z" },
  { value: "za", label: "Z–A" },
];
const sort = ref<SortKey>("popular");
const query = ref("");

// View mode is remembered across visits. It's read after mount, not during
// setup: these pages are prerendered, and the static HTML is always the grid.
type ViewMode = "grid" | "list";
const VIEW_KEY = "soundtrackBrowserView";
const viewMode = ref<ViewMode>("grid");
onMounted(() => {
  try {
    if (localStorage.getItem(VIEW_KEY) === "list") viewMode.value = "list";
  } catch {}
});
function setViewMode(mode: ViewMode) {
  viewMode.value = mode;
  try {
    localStorage.setItem(VIEW_KEY, mode);
  } catch {}
}

const byTitle = (a: Soundtrack, b: Soundtrack) =>
  a.game_title.localeCompare(b.game_title);

const visible = computed(() => {
  const q = query.value.trim().toLowerCase();
  const items = q
    ? props.soundtracks.filter((s) => s.game_title.toLowerCase().includes(q))
    : [...props.soundtracks];
  switch (sort.value) {
    case "newest":
      return items.sort(
        (a, b) => (b.release_year ?? 0) - (a.release_year ?? 0) || byTitle(a, b),
      );
    case "oldest":
      return items.sort(
        (a, b) => (a.release_year ?? 0) - (b.release_year ?? 0) || byTitle(a, b),
      );
    case "az":
      return items.sort(byTitle);
    case "za":
      return items.sort((a, b) => byTitle(b, a));
    default:
      return items;
  }
});

function secondaryText(s: Soundtrack): string {
  return props.secondary === "studio"
    ? s.studio
    : (s.composers ?? []).join(", ");
}
</script>

<template>
  <div class="browser">
    <div class="toolbar">
      <div class="sort-pills" role="group" aria-label="Sort by">
        <button
          v-for="opt in sortOptions"
          :key="opt.value"
          class="sort-pill"
          :class="{ active: sort === opt.value }"
          :aria-pressed="sort === opt.value"
          @click="sort = opt.value"
        >
          {{ opt.label }}
        </button>
      </div>

      <div class="toolbar-end">
        <label class="filter">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2.2"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <input
            v-model="query"
            type="search"
            placeholder="Filter by title"
            aria-label="Filter by title"
          />
        </label>

        <div class="view-toggle" role="group" aria-label="View mode">
          <button
            class="view-toggle-btn"
            :class="{ 'view-toggle-btn--active': viewMode === 'grid' }"
            aria-label="Grid view"
            title="Grid view"
            :aria-pressed="viewMode === 'grid'"
            @click="setViewMode('grid')"
          >
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor">
              <rect x="3" y="3" width="7" height="7" rx="1.5" />
              <rect x="14" y="3" width="7" height="7" rx="1.5" />
              <rect x="3" y="14" width="7" height="7" rx="1.5" />
              <rect x="14" y="14" width="7" height="7" rx="1.5" />
            </svg>
          </button>
          <button
            class="view-toggle-btn"
            :class="{ 'view-toggle-btn--active': viewMode === 'list' }"
            aria-label="List view"
            title="List view"
            :aria-pressed="viewMode === 'list'"
            @click="setViewMode('list')"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
            >
              <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />
            </svg>
          </button>
        </div>
      </div>
    </div>

    <p v-if="visible.length === 0" class="no-match">
      No soundtracks match “{{ query.trim() }}”.
    </p>

    <section v-else-if="viewMode === 'grid'" class="grid">
      <RouterLink
        v-for="s in visible"
        :key="s.id"
        :to="`/soundtrack/${s.slug ?? s.id}`"
        class="grid-card"
      >
        <div class="grid-cover">
          <img
            v-if="s.cover_image_url"
            :src="s.cover_image_url"
            :alt="s.game_title"
            class="grid-img"
          />
          <div v-else class="grid-fallback">🎮</div>
        </div>
        <div class="grid-info">
          <p class="grid-title">{{ s.game_title }}</p>
          <p class="grid-meta">
            <span v-if="secondaryText(s)">{{ secondaryText(s) }}</span>
            <span>{{ s.release_year }}</span>
          </p>
        </div>
      </RouterLink>
    </section>

    <section v-else class="list">
      <RouterLink
        v-for="s in visible"
        :key="s.id"
        :to="`/soundtrack/${s.slug ?? s.id}`"
        class="list-row"
      >
        <div class="list-thumb">
          <img v-if="s.cover_image_url" :src="s.cover_image_url" alt="" />
          <div v-else class="list-thumb-empty">🎮</div>
        </div>
        <div class="list-main">
          <p class="list-title">{{ s.game_title }}</p>
          <p v-if="secondaryText(s)" class="list-sub">
            {{ secondaryText(s) }}
          </p>
        </div>
        <span class="list-console">{{ s.console }}</span>
        <span class="list-year">{{ s.release_year }}</span>
      </RouterLink>
    </section>
  </div>
</template>

<style scoped>
/* ── Toolbar ──────────────────────────────────────────────────────────────── */
.toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem 1rem;
  flex-wrap: wrap;
  margin-top: 1.5rem;
  padding-bottom: 1rem;
  border-bottom: 1px solid var(--border);
}

.sort-pills {
  display: flex;
  gap: 0.4rem;
  flex-wrap: wrap;
}

.sort-pill {
  padding: 0.35rem 0.85rem;
  border-radius: 99px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-muted);
  font-size: 0.8rem;
  font-weight: 500;
  cursor: pointer;
  transition:
    background 0.12s,
    color 0.12s,
    border-color 0.12s;
}

.sort-pill:hover {
  background: var(--surface-2);
  color: var(--text-primary);
}

.sort-pill.active {
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  border-color: color-mix(in srgb, var(--accent) 50%, transparent);
  color: var(--accent-light, var(--accent));
}

.toolbar-end {
  display: flex;
  align-items: center;
  gap: 0.6rem;
}

.filter {
  display: flex;
  align-items: center;
  gap: 0.4rem;
  height: 36px;
  padding: 0 0.7rem;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-2);
  color: var(--text-muted);
  transition: border-color 0.12s;
}

.filter:focus-within {
  border-color: color-mix(in srgb, var(--accent) 60%, transparent);
}

.filter input {
  width: 160px;
  border: none;
  outline: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 0.85rem;
  font-family: inherit;
}

.filter input::placeholder {
  color: var(--text-muted);
}

.view-toggle {
  display: inline-flex;
  gap: 0.15rem;
  padding: 0.2rem;
  border: 1px solid var(--border);
  border-radius: 9px;
  background: var(--surface-2);
}

.view-toggle-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 30px;
  border: none;
  border-radius: 6px;
  background: none;
  color: var(--text-muted);
  cursor: pointer;
  transition:
    background 0.12s,
    color 0.12s;
}

.view-toggle-btn:hover {
  color: var(--text-primary);
}

.view-toggle-btn--active {
  background: color-mix(in srgb, var(--text-primary) 10%, transparent);
  color: var(--text-primary);
}

.no-match {
  margin: 2.5rem 0;
  text-align: center;
  color: var(--text-muted);
  font-size: 0.9rem;
}

/* ── Grid ─────────────────────────────────────────────────────────────────── */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  gap: 1.25rem;
  margin-top: 1.5rem;
}

.grid-card {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  cursor: pointer;
  text-decoration: none;
}

.grid-cover {
  border-radius: 8px;
  overflow: hidden;
  background: var(--surface-2);
}

.grid-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.2s ease;
}

.grid-card:hover .grid-img {
  transform: scale(1.03);
}

.grid-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 2rem;
  color: var(--text-muted);
}

.grid-info {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
}

.grid-title {
  margin: 0;
  font-size: 1.1rem;
  font-weight: 600;
  color: var(--text-primary);
  line-height: 1.3;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}

.grid-meta {
  margin: 0;
  font-size: 0.85rem;
  color: var(--text-muted);
  display: flex;
  gap: 0.4rem;
  white-space: nowrap;
  overflow: hidden;
}

.grid-meta span:first-child:not(:last-child) {
  overflow: hidden;
  text-overflow: ellipsis;
}

.grid-meta span + span {
  flex-shrink: 0;
}

.grid-meta span + span::before {
  content: "·";
  margin-right: 0.4rem;
  opacity: 0.4;
}

/* ── List ─────────────────────────────────────────────────────────────────── */
.list {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin-top: 1rem;
}

.list-row {
  display: grid;
  grid-template-columns: 48px minmax(0, 1fr) auto 48px;
  align-items: center;
  gap: 1rem;
  padding: 0.5rem 0.75rem;
  border-radius: 8px;
  text-decoration: none;
  transition: background 0.12s;
}

.list-row:nth-child(odd) {
  background: color-mix(in srgb, var(--text-primary) 4%, transparent);
}

.list-row:hover {
  background: var(--surface-2);
}

.list-row:hover .list-title {
  color: var(--accent-light, var(--accent));
}

.list-thumb {
  width: 48px;
  height: 48px;
  border-radius: 6px;
  overflow: hidden;
  background: var(--surface-2);
}

.list-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.list-thumb-empty {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 1.4rem;
}

.list-main {
  min-width: 0;
}

.list-title {
  margin: 0;
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: color 0.12s;
}

.list-sub {
  margin: 0.1rem 0 0;
  font-size: 0.8rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.list-console {
  max-width: 220px;
  font-size: 0.8rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.list-year {
  font-size: 0.85rem;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
  text-align: right;
}

@media (max-width: 768px) {
  .toolbar {
    margin-top: 1rem;
  }

  /* Pills scroll sideways instead of wrapping onto several lines. */
  .sort-pills {
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
    width: 100%;
  }

  .sort-pills::-webkit-scrollbar {
    display: none;
  }

  .sort-pill {
    flex-shrink: 0;
  }

  .toolbar-end {
    width: 100%;
  }

  .filter {
    flex: 1;
    min-width: 0;
  }

  .filter input {
    width: 100%;
    min-width: 0;
    /* 16px stops iOS Safari zooming the page on focus. */
    font-size: 16px;
  }

  .grid {
    grid-template-columns: repeat(3, 1fr);
    gap: 0.75rem;
    margin-top: 1rem;
  }

  .grid-title {
    font-size: 0.82rem;
  }

  .grid-meta {
    font-size: 0.7rem;
  }

  .list-row {
    grid-template-columns: 44px minmax(0, 1fr) auto;
    gap: 0.6rem;
    padding: 0.4rem 0.5rem;
  }

  .list-thumb {
    width: 44px;
    height: 44px;
  }

  .list-console {
    display: none;
  }
}
</style>
