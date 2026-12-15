<script setup lang="ts">
import { computed, onMounted } from "vue";
import { useHead } from "@unhead/vue";
import { storeToRefs } from "pinia";
import { RouterLink } from "vue-router";
import { useStudioStore } from "@/stores/studios";
import PageHero from "@/components/PageHero.vue";
import type { StudioStats } from "@/types/soundtrack";

const store = useStudioStore();
const { all, loading, error } = storeToRefs(store);

useHead({
  title: "Studios | SoundTrek",
  meta: [
    { name: "description", content: "Browse all game studios on SoundTrek." },
    { property: "og:title", content: "Studios | SoundTrek" },
    { property: "og:url", content: "https://soundtrek.app/studios" },
  ],
});

// Alphabetical list of top-level studios, each followed by its divisions
// (indented by depth). Counts already include the divisions' soundtracks.
const studios = computed(() => {
  const byName = (a: StudioStats, b: StudioStats) => a.name.localeCompare(b.name);
  const ids = new Set(all.value.map((s) => s.id));
  const children = new Map<string, StudioStats[]>();
  const roots: StudioStats[] = [];
  for (const s of all.value) {
    // A studio whose parent isn't listed (no soundtracks) is shown as a root.
    if (s.parent_id && ids.has(s.parent_id)) {
      if (!children.has(s.parent_id)) children.set(s.parent_id, []);
      children.get(s.parent_id)!.push(s);
    } else {
      roots.push(s);
    }
  }

  const rows: { studio: StudioStats; depth: number }[] = [];
  const seen = new Set<string>();
  function visit(s: StudioStats, depth: number) {
    if (seen.has(s.id)) return; // guards against a parent_id cycle
    seen.add(s.id);
    rows.push({ studio: s, depth });
    for (const c of (children.get(s.id) ?? []).sort(byName)) visit(c, depth + 1);
  }
  for (const r of roots.sort(byName)) visit(r, 0);
  return rows;
});

onMounted(() => store.loadAll());
</script>

<template>
  <div class="page">
    <div class="page-inner">
      <PageHero label="Browse" title="Studios" subtitle="All studios alphabetically" />

      <div v-if="loading" class="loading">
        <div class="spinner" />
        <span>Loading…</span>
      </div>

      <div v-else-if="error" class="error">{{ error }}</div>

      <ul v-else class="studio-list">
        <li
          v-for="{ studio: s, depth } in studios"
          :key="s.id"
          class="studio-row"
          :class="{ 'studio-row--division': depth > 0 }"
        >
          <RouterLink
            :to="`/studio/${s.slug}`"
            class="studio-link"
            :style="depth > 0 ? { paddingLeft: `${0.75 + depth * 1.25}rem` } : undefined"
          >
            <span class="studio-name">{{ s.name }}</span>
            <span class="studio-count">{{ s.soundtrack_count }} {{ s.soundtrack_count === 1 ? "OST" : "OSTs" }}</span>
          </RouterLink>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.page {
  flex: 1;
}

.page-inner {
  max-width: 760px;
  width: 100%;
  margin: 0 auto;
  padding: 0 1.5rem 4rem;
}

.studio-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
}

.studio-row {
  border-top: 1px solid var(--border);
}

.studio-row:last-child {
  border-bottom: 1px solid var(--border);
}

.studio-row:hover + .studio-row {
  border-top-color: transparent;
}

.studio-link {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 0.85rem 0.75rem;
  border-radius: 8px;
  text-decoration: none;
  transition: background 0.12s;
}

.studio-link:hover {
  background: var(--surface-2);
}

.studio-name {
  font-size: 0.95rem;
  font-weight: 500;
  color: var(--text-primary);
}

.studio-row--division .studio-name {
  font-size: 0.85rem;
  font-weight: 400;
  color: var(--text-secondary);
}

.studio-count {
  font-size: 0.78rem;
  color: var(--text-muted);
  flex-shrink: 0;
}

.loading {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.75rem;
  padding: 3rem 0;
  color: var(--text-muted);
  font-size: 0.85rem;
}

.error {
  padding: 2rem;
  color: #f87171;
  font-size: 0.9rem;
}

@media (max-width: 768px) {
  .page-inner {
    padding: 0 1rem 3rem;
  }

  .studio-link {
    padding: 0.7rem 0.5rem;
  }
}
</style>
