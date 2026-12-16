<script setup lang="ts">
// One row in a game's list — a guess, a round, a timeline slot. Shows a game's
// cover as a thumbnail and as a blurred backdrop, a slot label on the left and
// a verdict on the right; the middle is the caller's (use the row-title,
// row-hints and row-chip classes for consistent type).
//
// Row text is Press Start 2P at sizes a step up from the HUD's, for
// legibility; badges inside are sized through their --badge-* variables.

withDefaults(
  defineProps<{
    state?: "empty" | "skip" | "neutral" | "wrong" | "close" | "correct";
    label?: string;
    cover?: string | null;
    /** Show the cover as a thumbnail too (the backdrop is always shown). */
    thumb?: boolean;
    verdict?: string;
    tag?: "li" | "div";
  }>(),
  { state: "neutral", thumb: true, tag: "li" },
);
</script>

<template>
  <component :is="tag" class="game-row gx-frame" :class="[state, { 'has-verdict': !!verdict }]">
    <div v-if="cover" class="backdrop" :style="{ backgroundImage: `url(${cover})` }" aria-hidden="true" />
    <span v-if="label" class="row-label">{{ label }}</span>
    <img v-if="cover && thumb" class="thumb" :src="cover" alt="" loading="lazy" />
    <div class="main" :class="{ 'beside-verdict': !!verdict }"><slot /></div>
    <slot name="end">
      <span v-if="verdict" class="verdict">{{ verdict }}</span>
    </slot>
  </component>
</template>

<style scoped>
.game-row {
  --gx-frame: #1f1f2e;
  --row-font: "Press Start 2P", monospace;
  --badge-size-sm: 0.5rem;
  /* Whole pixels: with Press Start 2P's 7px digits, 6px + the 1px nudge
     leaves an even split above and below. */
  --badge-pad-y-sm: 6px;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  align-items: center;
  gap: 0.85rem;
  min-height: 72px;
  padding: 0.6rem 0.9rem 0.6rem 0.75rem;
  background: var(--surface);
}

.empty {
  background: repeating-linear-gradient(135deg, transparent 0 8px, rgba(255, 255, 255, 0.018) 8px 16px), #0d0d15;
}
.skip {
  --gx-frame: #2a2a3a;
  background: #101018;
}
.wrong {
  --gx-frame: #b91c1c;
}
.close {
  --gx-frame: #ca8a04;
}
.correct {
  --gx-frame: #22c55e;
  box-shadow:
    0 -3px 0 0 var(--gx-frame),
    0 3px 0 0 var(--gx-frame),
    -3px 0 0 0 var(--gx-frame),
    3px 0 0 0 var(--gx-frame),
    0 0 24px rgba(34, 197, 94, 0.35);
}

/* The game's cover, blurred behind the row. */
.backdrop {
  position: absolute;
  inset: -20px;
  z-index: -2;
  background-size: cover;
  background-position: center 30%;
  filter: blur(10px) saturate(1.5);
  opacity: 0.85;
}
.backdrop::after {
  content: "";
  position: absolute;
  inset: 0;
  background:
    repeating-linear-gradient(0deg, rgba(0, 0, 0, 0.16) 0 1px, transparent 1px 3px),
    linear-gradient(90deg, rgba(11, 11, 18, 0.94) 0%, rgba(11, 11, 18, 0.72) 45%, rgba(11, 11, 18, 0.35) 100%);
}

.row-label,
.verdict,
:slotted(.row-chip),
:slotted(.row-muted) {
  font-family: var(--row-font);
  font-weight: 400;
  letter-spacing: 0.02em;
}

.row-label {
  flex-shrink: 0;
  width: 2.6rem;
  text-align: center;
  font-size: 0.6rem;
  color: var(--text-muted);
}
.wrong .row-label {
  color: #f87171;
}
.close .row-label {
  color: #facc15;
}
.correct .row-label {
  color: #4ade80;
}

.thumb {
  flex-shrink: 0;
  width: 40px;
  height: 54px;
  object-fit: cover;
  box-shadow:
    0 0 0 2px #000,
    3px 3px 0 0 #000;
}

.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}

:slotted(.row-title) {
  font-weight: 700;
  font-size: 0.98rem;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  text-shadow: 0 1px 2px rgba(0, 0, 0, 0.8);
}

:slotted(.row-hints) {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.4rem;
}

/* Plain text in the row font (e.g. "SKIPPED", "? ? ?"). */
:slotted(.row-muted) {
  display: inline-flex;
  align-items: center;
  gap: 0.6rem;
  font-size: 0.6rem;
  color: var(--text-muted);
}

/* A yes/no indicator chip; add .hit when it matches. */
:slotted(.row-chip) {
  /* +1px on top: Press Start 2P sits half a pixel high in its line box. */
  padding: 7px 0.5rem 6px;
  font-size: 0.5rem;
  line-height: 1;
  color: #4b5563;
  background: rgba(0, 0, 0, 0.45);
  box-shadow: inset 0 0 0 1px #262636;
  text-transform: uppercase;
}
:slotted(.row-chip.hit) {
  color: #86efac;
  background: color-mix(in srgb, #22c55e 20%, #0b0b12);
  box-shadow: inset 0 0 0 2px #22c55e;
}

.verdict {
  flex-shrink: 0;
  font-size: 0.7rem;
}
.wrong .verdict {
  color: #f87171;
}
.close .verdict {
  color: #facc15;
}
.correct .verdict {
  color: #4ade80;
  text-shadow: 0 0 10px rgba(74, 222, 128, 0.7);
}

@media (max-width: 700px) {
  .game-row {
    gap: 0.55rem;
    min-height: 54px;
    padding: 0.4rem 0.55rem;
  }
  .row-label {
    width: 1.9rem;
    font-size: 0.45rem;
  }
  .thumb {
    width: 30px;
    height: 40px;
    box-shadow:
      0 0 0 2px #000,
      2px 2px 0 0 #000;
  }
  .main {
    gap: 0.3rem;
  }
  :slotted(.row-title) {
    font-size: 0.86rem;
  }
  :slotted(.row-hints) {
    gap: 0.3rem;
  }
  /* Room for the verdict pinned top-right — only when there is one. */
  .beside-verdict {
    padding-right: 3rem;
  }
  .verdict {
    position: absolute;
    top: 0.45rem;
    right: 0.55rem;
    font-size: 0.5rem;
  }
}
</style>
