<script setup lang="ts">
import { ref, computed, watch } from "vue";

// Search-as-you-type studio chooser for the admin studio editor (parent and
// merge target). Keyboard: ↑/↓ to move, Enter to pick, Esc to close.

export interface PickerStudio {
  id: string;
  slug: string;
  name: string;
  soundtrack_count: number;
  parent_id: string | null;
}

const props = defineProps<{
  studios: PickerStudio[];
  // Studios that can't be picked (the studio itself, its divisions, …).
  exclude?: Set<string>;
  placeholder?: string;
  parentName?: (s: PickerStudio) => string | null;
}>();

const emit = defineEmits<{ pick: [studio: PickerStudio] }>();

const query = ref("");
const open = ref(false);
const active = ref(0);

const normalize = (s: string) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

const results = computed(() => {
  const q = normalize(query.value);
  if (!q) return [];
  return props.studios
    .filter((s) => !props.exclude?.has(s.id))
    .map((s) => {
      const n = normalize(s.name);
      const idx = n.indexOf(q);
      return { s, idx, startsWord: idx === 0 || n[idx - 1] === " " };
    })
    .filter((r) => r.idx !== -1)
    .sort(
      (a, b) =>
        Number(b.startsWord) - Number(a.startsWord) ||
        b.s.soundtrack_count - a.s.soundtrack_count ||
        a.s.name.localeCompare(b.s.name),
    )
    .slice(0, 8)
    .map((r) => r.s);
});

watch(results, () => (active.value = 0));

function pick(s: PickerStudio) {
  emit("pick", s);
  query.value = "";
  open.value = false;
}

function onKey(e: KeyboardEvent) {
  const n = results.value.length;
  if (e.key === "ArrowDown" && n) {
    e.preventDefault();
    open.value = true;
    active.value = (active.value + 1) % n;
  } else if (e.key === "ArrowUp" && n) {
    e.preventDefault();
    active.value = (active.value - 1 + n) % n;
  } else if (e.key === "Enter" && n) {
    e.preventDefault();
    pick(results.value[active.value]);
  } else if (e.key === "Escape") {
    open.value = false;
  }
}
</script>

<template>
  <div class="picker">
    <input
      v-model="query"
      type="search"
      class="picker-input"
      :placeholder="placeholder ?? 'Search studios…'"
      spellcheck="false"
      autocomplete="off"
      role="combobox"
      :aria-expanded="open && !!query.trim()"
      @focus="open = true"
      @input="open = true"
      @blur="open = false"
      @keydown="onKey"
    />
    <ul v-if="open && query.trim()" class="picker-results" role="listbox">
      <li
        v-for="(s, i) in results"
        :key="s.id"
        role="option"
        :aria-selected="i === active"
        :class="['picker-item', { 'picker-item--active': i === active }]"
        @mousedown.prevent="pick(s)"
        @mouseenter="active = i"
      >
        <span class="picker-name">
          {{ s.name }}
          <span v-if="parentName?.(s)" class="picker-parent">in {{ parentName(s) }}</span>
        </span>
        <span class="picker-count">{{ s.soundtrack_count }}</span>
      </li>
      <li v-if="!results.length" class="picker-empty">
        No studios match “{{ query.trim() }}”
      </li>
    </ul>
  </div>
</template>

<style scoped>
.picker {
  position: relative;
}

.picker-input {
  width: 100%;
  box-sizing: border-box;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 0.45rem 0.65rem;
  font-size: 0.875rem;
  color: var(--text-primary);
  font-family: inherit;
}

.picker-input:focus {
  outline: none;
  border-color: var(--accent);
}

.picker-results {
  position: absolute;
  z-index: 20;
  top: calc(100% + 4px);
  left: 0;
  right: 0;
  margin: 0;
  padding: 0.25rem;
  list-style: none;
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
  max-height: 280px;
  overflow-y: auto;
}

.picker-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding: 0.4rem 0.65rem;
  border-radius: 6px;
  cursor: pointer;
  font-size: 0.85rem;
  color: var(--text-secondary);
}

.picker-item--active {
  background: var(--surface-2);
  color: var(--text-primary);
}

.picker-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.picker-parent {
  font-size: 0.72rem;
  color: #ffffff77;
  margin-left: 0.35rem;
}

.picker-count {
  flex-shrink: 0;
  font-size: 0.72rem;
  color: #ffffff77;
}

.picker-empty {
  padding: 0.45rem 0.65rem;
  font-size: 0.82rem;
  color: #ffffff77;
}
</style>
