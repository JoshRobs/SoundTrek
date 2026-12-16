<script setup lang="ts">
// A game's controls (guess box, skip, check…). On desktop it sits in the page
// flow under the game; on mobile it's docked to the bottom of the screen —
// above the mini player when one's showing — so the controls are always under
// the player's thumb. GameStage stretches the game to fill the screen, and
// margin-top: auto keeps the dock at the bottom even when the game is short.
</script>

<template>
  <div class="game-dock"><slot /></div>
</template>

<style scoped>
.game-dock {
  display: flex;
  align-items: stretch;
  gap: 0.9rem;
  padding: 3px;
}

@media (max-width: 700px) {
  .game-dock {
    position: sticky;
    bottom: var(--mini-player-h, 0px);
    z-index: 40;
    margin: auto -0.75rem 0;
    gap: 0.55rem;
    padding: 0.75rem 0.75rem calc(0.75rem + env(safe-area-inset-bottom));
    background: rgba(11, 11, 18, 0.97);
    box-shadow:
      0 -3px 0 0 #1f1f2e,
      0 -14px 28px rgba(0, 0, 0, 0.55);
  }
}
</style>
