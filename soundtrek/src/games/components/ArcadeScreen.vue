<script setup lang="ts">
// The framed "screen" each game is played on: scanlines, optional HUD corners
// (slots hud-left / hud-right — use hud-label and hud-value inside), the
// main content, and an optional control deck below the screen.
defineProps<{
  /** A cover to blur behind the screen. */
  backdrop?: string | null;
  /** Hide the deck on mobile, where the game moves its controls to the dock. */
  deckDesktopOnly?: boolean;
}>();
</script>

<template>
  <section class="arcade gx-frame">
    <div class="screen">
      <div v-if="backdrop" class="backdrop" :style="{ backgroundImage: `url(${backdrop})` }" aria-hidden="true" />
      <div v-if="$slots['hud-left'] || $slots['hud-right']" class="hud">
        <div class="hud-block"><slot name="hud-left" /></div>
        <div class="hud-block right"><slot name="hud-right" /></div>
      </div>
      <slot />
    </div>
    <div v-if="$slots.deck" class="deck" :class="{ 'gx-desktop-only': deckDesktopOnly }"><slot name="deck" /></div>
  </section>
</template>

<style scoped>
.arcade {
  --gx-frame: color-mix(in srgb, var(--game-accent) 75%, #000);
  display: flex;
  flex-direction: column;
  margin: 3px;
  background: #0d0d15;
}

.screen {
  flex: 1;
  position: relative;
  isolation: isolate;
  overflow: hidden;
  padding: 1rem 1.1rem 1.1rem;
  background:
    radial-gradient(120% 90% at 50% 0%, color-mix(in srgb, var(--game-accent) 20%, transparent), transparent 70%),
    #06060b;
  box-shadow: inset 0 -3px 0 0 #000;
}
/* Scanlines over the whole screen. */
.screen::after {
  content: "";
  position: absolute;
  inset: 0;
  z-index: 1;
  pointer-events: none;
  background: repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.025) 0 1px, transparent 1px 3px);
}

.backdrop {
  position: absolute;
  inset: -40px;
  z-index: -1;
  background-size: cover;
  background-position: center 30%;
  filter: blur(22px) saturate(1.5);
  opacity: 0.55;
}
.backdrop::after {
  content: "";
  position: absolute;
  inset: 0;
  background: radial-gradient(90% 90% at 50% 40%, rgba(6, 6, 11, 0.35), rgba(6, 6, 11, 0.9));
}

.hud {
  position: relative;
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  margin-bottom: 1rem;
}

.hud-block {
  display: flex;
  flex-direction: column;
  gap: 0.45rem;
}
.hud-block.right {
  align-items: flex-end;
}

:slotted(.hud-label) {
  font: 400 0.5rem/1.5 "Press Start 2P", monospace;
  color: var(--text-muted);
  text-transform: uppercase;
}

:slotted(.hud-value) {
  font: 400 0.9rem/1.2 "Press Start 2P", monospace;
  color: #fff;
  font-variant-numeric: tabular-nums;
  text-shadow: 0 0 8px color-mix(in srgb, var(--game-accent) 80%, transparent);
}

.deck {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.8rem;
  padding: 1.1rem 1rem 1.25rem;
}

@media (max-width: 700px) {
  .screen {
    padding: 0.7rem 0.75rem 0.8rem;
  }
  .hud {
    margin-bottom: 0.6rem;
  }
  .hud-block {
    gap: 0.3rem;
  }
  :slotted(.hud-label) {
    font-size: 0.45rem;
  }
  :slotted(.hud-value) {
    font-size: 0.75rem;
  }
  .deck {
    padding: 0.8rem 0.75rem 0.9rem;
  }
}
</style>
