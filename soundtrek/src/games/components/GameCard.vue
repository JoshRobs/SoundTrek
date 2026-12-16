<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";
import type { GameMeta } from "@/games/catalog";
import { isStarted, scoreLabel, useGameResults } from "@/games/results";
import { useAuth } from "@/composables/useAuth";
import GameArt from "./GameArt.vue";

const props = withDefaults(
  defineProps<{
    meta: GameMeta;
    /** Today's date key — null until mounted (prerender doesn't know the date). */
    todayKey: string | null;
    /** feature: the wide headline card · card: the grid · mini: compact links */
    variant?: "feature" | "card" | "mini";
  }>(),
  { variant: "card" },
);

const { results } = useGameResults();
const { user } = useAuth();

const today = computed(() =>
  props.todayKey ? (results.value[props.meta.id]?.[props.todayKey] ?? null) : null,
);
const started = computed(() => !today.value && !!props.todayKey && isStarted(props.meta.id, props.todayKey));
const playable = computed(() => props.meta.status !== "soon");

const state = computed<"soon" | "won" | "played" | "started" | "new">(() => {
  if (!playable.value) return "soon";
  if (today.value) return today.value.won ? "won" : "played";
  return started.value ? "started" : "new";
});

const statusText = computed(() => {
  const r = today.value;
  const max = props.meta.scoring.max;
  switch (state.value) {
    case "soon":
      return "Coming soon";
    case "won":
      return props.meta.scoring.kind === "attempts" ? `Solved ${scoreLabel(props.meta, r!)}/${max}` : `Scored ${r!.score}/${max}`;
    case "played":
      return props.meta.scoring.kind === "attempts" ? `Missed X/${max}` : `Scored ${r!.score}/${max}`;
    case "started":
      return "In progress";
    default:
      return "Not started";
  }
});

const cta = computed(() =>
  state.value === "won" || state.value === "played" ? "See result" : state.value === "started" ? "Continue" : "Play",
);
</script>

<template>
  <article class="game-card" :class="[variant, `state-${state}`]" :style="{ '--card-accent': meta.accent }">
    <div class="art">
      <GameArt :id="meta.id" />
      <span v-if="meta.audio && variant !== 'mini'" class="chip" title="This game plays sound">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 18v-6a9 9 0 0 1 18 0v6" />
          <path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z" />
        </svg>
        Sound on
      </span>
      <span v-if="meta.status === 'beta' && variant !== 'mini'" class="chip beta">Beta</span>
    </div>

    <div class="body">
      <p class="status">
        <span class="status-dot" aria-hidden="true" />
        {{ statusText }}
      </p>
      <h3 class="name">{{ meta.name }}</h3>
      <p v-if="variant !== 'mini'" class="tagline">{{ meta.tagline }}</p>

      <div v-if="playable" class="actions">
        <!-- The Play link stretches over the whole card (see .stretch). -->
        <RouterLink :to="`/games/${meta.id}`" class="play stretch" :aria-label="`${cta}: ${meta.name}`">
          {{ cta }}
          <span aria-hidden="true">→</span>
        </RouterLink>
        <RouterLink
          v-if="variant !== 'mini'"
          :to="`/games/${meta.id}/archive`"
          class="archive"
          :title="user ? 'Past puzzles' : 'Sign in to play past puzzles'"
        >
          <svg v-if="!user" width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M17 10V7A5 5 0 0 0 7 7v3H5v12h14V10h-2zM9 7a3 3 0 0 1 6 0v3H9V7z" />
          </svg>
          Archive
        </RouterLink>
      </div>
    </div>
  </article>
</template>

<style scoped>
.game-card {
  --tint: color-mix(in srgb, var(--card-accent) 58%, #fff);
  --ink: #0b0b12;
  position: relative;
  display: flex;
  flex-direction: column;
  border-radius: 16px;
  overflow: hidden;
  background: var(--surface);
  border: 1px solid var(--border);
  transition:
    border-color 0.2s,
    transform 0.2s;
}

.game-card:hover {
  border-color: var(--tint);
  transform: translateY(-3px);
}

.state-soon {
  opacity: 0.5;
}

/* ── Art panel ─────────────────────────────────────────────────────────────── */
.art {
  --art-inset: 0.75rem 1rem;
  position: relative;
  aspect-ratio: 16 / 10;
  background: var(--tint);
}

/* Absolutely placed, so the panel's own shape (not the drawing's) sets its
   size; the drawing scales to fit inside. */
.art > .game-art {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  padding: var(--art-inset);
  box-sizing: border-box;
}

.chip {
  position: absolute;
  top: 0.75rem;
  left: 0.75rem;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  padding: 0.3rem 0.55rem;
  border-radius: 6px;
  background: var(--ink);
  color: var(--tint);
  font: 400 0.5rem/1 "Press Start 2P", monospace;
  letter-spacing: 0.02em;
}
.chip.beta {
  left: auto;
  right: 0.75rem;
}

/* ── Body ──────────────────────────────────────────────────────────────────── */
.body {
  display: flex;
  flex-direction: column;
  flex: 1;
  padding: 1.1rem 1.25rem 1.25rem;
}

.status {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font: 400 0.55rem/1.4 "Press Start 2P", monospace;
  color: var(--text-secondary);
  letter-spacing: 0.02em;
}

.status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  border: 1.5px solid currentColor;
}
.state-started .status {
  color: #facc15;
}
.state-started .status-dot {
  background: linear-gradient(90deg, currentColor 50%, transparent 50%);
}
.state-won .status {
  color: #4ade80;
}
.state-played .status {
  color: var(--text-secondary);
}
.state-won .status-dot,
.state-played .status-dot {
  background: currentColor;
}

.name {
  margin-top: 0.55rem;
  font-family: "Bebas Neue", sans-serif;
  font-size: 2.1rem;
  font-weight: 400;
  letter-spacing: 0.04em;
  line-height: 1;
  color: var(--text-primary);
}

.tagline {
  margin-top: 0.45rem;
  font-size: 0.9rem;
  color: var(--text-secondary);
  max-width: 40ch;
}

.actions {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  margin-top: auto;
  padding-top: 1.25rem;
}

.play,
.archive {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.6rem 1.05rem;
  border-radius: 10px;
  font-size: 0.86rem;
  font-weight: 700;
  text-decoration: none;
  white-space: nowrap;
}

.play {
  background: var(--tint);
  color: var(--ink);
}
/* Not filter: a filter would make .play the containing block of its
   stretched ::after, shrinking the card-wide click area to the button. */
.game-card:hover .play {
  background: color-mix(in srgb, var(--tint) 85%, #fff);
}

/* The whole card is the Play link; Archive sits above it. */
.stretch::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 1;
}

.archive {
  position: relative;
  z-index: 2;
  border: 1px solid var(--border);
  color: var(--text-secondary);
  transition:
    color 0.15s,
    border-color 0.15s;
}
.archive:hover {
  color: var(--text-primary);
  border-color: var(--text-muted);
}

.play:focus-visible,
.archive:focus-visible {
  outline: 2px solid var(--tint);
  outline-offset: 2px;
}

/* ── Feature: the wide headline card ───────────────────────────────────────── */
.feature {
  flex-direction: row-reverse;
  min-height: 340px;
}
.feature .art {
  --art-inset: 1.5rem 2rem;
  flex: 1.25;
  aspect-ratio: auto;
}
.feature .body {
  flex: 1;
  padding: 2rem 2.25rem;
  justify-content: center;
}
.feature .name {
  font-size: clamp(3rem, 6vw, 4.5rem);
}
.feature .tagline {
  font-size: 1.05rem;
  color: var(--text-primary);
}
.feature .actions {
  margin-top: 0;
  padding-top: 1.75rem;
}
.feature .play {
  padding: 0.75rem 1.5rem;
  font-size: 0.95rem;
}

/* ── Mini: compact link rows ───────────────────────────────────────────────── */
.mini {
  flex-direction: row;
  align-items: stretch;
  border-radius: 12px;
}
.mini:hover {
  transform: none;
}
.mini .art {
  --art-inset: 0.25rem;
  width: 58px;
  flex-shrink: 0;
  aspect-ratio: auto;
}
.mini .body {
  min-width: 0;
  justify-content: center;
  padding: 0.6rem 0.75rem;
}
.mini .name,
.mini .status {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.mini .name {
  order: -1;
  margin: 0 0 0.3rem;
  font-size: 1.2rem;
}
.mini .status {
  display: block;
  font-size: 0.42rem;
}
.mini .status-dot {
  display: none;
}
.mini .actions {
  padding: 0;
  margin: 0;
}
.mini .play {
  /* No visible button — the whole row is the link (via .stretch); the
     aria-label carries the name for screen readers. */
  padding: 0;
  background: none;
  font-size: 0;
}

@media (max-width: 600px) {
  .card .art {
    aspect-ratio: 2 / 1;
  }
}

@media (max-width: 760px) {
  .feature {
    flex-direction: column;
    min-height: 0;
  }
  .feature .art {
    --art-inset: 1rem;
    aspect-ratio: 2 / 1;
  }
  .feature .body {
    padding: 1.25rem;
  }
}
</style>
