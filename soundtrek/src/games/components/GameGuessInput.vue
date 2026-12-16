<script setup lang="ts">
import { computed, ref, useTemplateRef } from "vue";
import type { Soundtrack } from "@/types/soundtrack";
import { normalizeTitle } from "@/games/puzzles";
import ConsoleBadge from "./ConsoleBadge.vue";

const props = withDefaults(
  defineProps<{
    soundtracks: Soundtrack[];
    disabled?: boolean;
    placeholder?: string;
    /** Already-guessed ids — hidden from suggestions. */
    excludeIds?: string[];
  }>(),
  { placeholder: "Search for a game…", excludeIds: () => [] },
);
const emit = defineEmits<{ select: [soundtrack: Soundtrack] }>();

const query = ref("");
const open = ref(false);
const active = ref(0);
const inputEl = useTemplateRef<HTMLInputElement>("input");

// Normalised once per catalog, not per keystroke.
const index = computed(() =>
  props.soundtracks.map((s) => ({ s, norm: normalizeTitle(s.game_title) })),
);

const suggestions = computed(() => {
  const q = normalizeTitle(query.value);
  if (q.length < 2) return [];
  const words = q.split(" ");
  const excluded = new Set(props.excludeIds);
  const seen = new Set<string>();
  return index.value
    .filter(({ s, norm }) => !excluded.has(s.id) && words.every((w) => norm.includes(w)))
    .sort((a, b) => {
      const ap = a.norm.startsWith(q) ? 0 : 1;
      const bp = b.norm.startsWith(q) ? 0 : 1;
      return ap - bp || (b.s.rating_count ?? 0) - (a.s.rating_count ?? 0);
    })
    // One row per game title — several catalog entries can share one.
    .filter(({ norm }) => (seen.has(norm) ? false : (seen.add(norm), true)))
    .slice(0, 8)
    .map(({ s }) => s);
});

function choose(s: Soundtrack) {
  emit("select", s);
  query.value = "";
  open.value = false;
  active.value = 0;
  inputEl.value?.focus();
}

function onKeydown(e: KeyboardEvent) {
  const list = suggestions.value;
  if (e.key === "ArrowDown") {
    e.preventDefault();
    open.value = true;
    active.value = Math.min(active.value + 1, list.length - 1);
  } else if (e.key === "ArrowUp") {
    e.preventDefault();
    active.value = Math.max(active.value - 1, 0);
  } else if (e.key === "Enter") {
    const pick = list[active.value];
    if (pick && open.value) {
      e.preventDefault();
      choose(pick);
    }
  } else if (e.key === "Escape") {
    open.value = false;
  }
}

function onInput() {
  open.value = true;
  active.value = 0;
}
</script>

<template>
  <div class="guess-input gx-frame" :class="{ disabled }">
    <span class="prompt gx-pixel" aria-hidden="true">&gt;</span>
    <input
      ref="input"
      v-model="query"
      type="text"
      role="combobox"
      aria-autocomplete="list"
      :aria-expanded="open && suggestions.length > 0"
      aria-controls="guess-suggestions"
      :aria-activedescendant="open && suggestions.length ? `guess-opt-${active}` : undefined"
      :placeholder="placeholder"
      :disabled="disabled"
      autocomplete="off"
      spellcheck="false"
      @input="onInput"
      @keydown="onKeydown"
      @focus="open = true"
      @blur="open = false"
    />
    <ul
      v-if="open && suggestions.length"
      id="guess-suggestions"
      class="suggestions"
      role="listbox"
    >
      <li
        v-for="(s, i) in suggestions"
        :id="`guess-opt-${i}`"
        :key="s.id"
        role="option"
        :aria-selected="i === active"
        class="suggestion"
        :class="{ active: i === active }"
        @mousedown.prevent="choose(s)"
        @mouseenter="active = i"
      >
        <img v-if="s.cover_image_url" class="s-thumb" :src="s.cover_image_url" alt="" loading="lazy" />
        <span class="s-title">{{ s.game_title }}</span>
        <span class="s-meta">
          <ConsoleBadge :console="s.console" size="sm" />
          <span class="s-year gx-pixel">{{ s.release_year }}</span>
        </span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.guess-input {
  --gx-frame: var(--border);
  position: relative;
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  background: #07070c;
  transition: box-shadow 0.15s;
}

.guess-input:focus-within {
  --gx-frame: var(--game-accent, var(--accent));
}

.prompt {
  padding-left: 0.9rem;
  font-size: 0.75rem;
  color: var(--game-accent, var(--accent-light));
  pointer-events: none;
}

input {
  flex: 1;
  min-width: 0;
  padding: 0.95rem 1rem 0.95rem 0.7rem;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 0.98rem;
  caret-color: var(--game-accent, var(--accent-light));
  outline: none;
}

input::placeholder {
  color: var(--text-muted);
}

input:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.suggestions {
  position: absolute;
  left: -3px;
  right: -3px;
  bottom: calc(100% + 10px);
  margin: 0;
  padding: 0.3rem;
  list-style: none;
  background: #0d0d15;
  box-shadow:
    0 -3px 0 0 var(--border),
    0 3px 0 0 var(--border),
    -3px 0 0 0 var(--border),
    3px 0 0 0 var(--border),
    0 -12px 30px rgba(0, 0, 0, 0.6);
  z-index: 20;
  max-height: 340px;
  overflow-y: auto;
}

.suggestion {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.4rem 0.55rem;
  cursor: pointer;
  font-size: 0.9rem;
}

.suggestion.active {
  background: color-mix(in srgb, var(--game-accent, var(--accent)) 24%, transparent);
  box-shadow: inset 3px 0 0 var(--game-accent, var(--accent));
}

.s-thumb {
  flex-shrink: 0;
  width: 26px;
  height: 35px;
  object-fit: cover;
  box-shadow: 0 0 0 1px #000;
}

.s-title {
  flex: 1;
  min-width: 0;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.s-meta {
  flex-shrink: 0;
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.s-year {
  font-size: 0.45rem;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

/* Mobile: the suggestions become a full-width bottom panel. The box gives up
   its positioning so the list anchors to the dock (a sticky, so positioned,
   ancestor) and opens right above it, across the whole screen. */
@media (max-width: 700px) {
  .guess-input {
    position: static;
  }
  input {
    padding-top: 0.85rem;
    padding-bottom: 0.85rem;
    font-size: 1rem; /* ≥16px, or iOS zooms the page on focus */
  }
  .suggestions {
    left: 0;
    right: 0;
    bottom: 100%;
    max-height: min(52dvh, 430px);
    padding: 0.35rem 0.5rem;
    background: #0b0b12;
    box-shadow:
      0 -3px 0 0 var(--game-accent, var(--accent)),
      0 -18px 36px rgba(0, 0, 0, 0.7);
  }
  .suggestion {
    gap: 0.8rem;
    min-height: 52px;
    padding: 0.4rem 0.5rem;
    font-size: 0.95rem;
  }
  .s-thumb {
    width: 32px;
    height: 43px;
  }
}
</style>
