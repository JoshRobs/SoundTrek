<script setup lang="ts">
// A segmented progress bar: one segment per step, sized by its weight, lit
// once unlocked, with an optional fill (e.g. playback position) and a label
// under its right end.
export interface Segment {
  weight: number;
  label: string;
  unlocked: boolean;
  /** The step the player is on — its label is highlighted. */
  current?: boolean;
  /** 0–1 of the segment drawn bright (playback progress). */
  fill?: number;
}

defineProps<{ segments: Segment[]; label: string }>();
</script>

<template>
  <div class="segment-bar" role="img" :aria-label="label">
    <div
      v-for="(seg, i) in segments"
      :key="i"
      class="seg"
      :class="{ unlocked: seg.unlocked, current: seg.current }"
      :style="{ flexGrow: seg.weight }"
    >
      <span class="seg-track">
        <span v-if="seg.fill" class="seg-fill" :style="{ width: `${seg.fill * 100}%` }" />
      </span>
      <span class="seg-label">{{ seg.label }}</span>
    </div>
  </div>
</template>

<style scoped>
.segment-bar {
  position: relative;
  display: flex;
  gap: 4px;
}

.seg {
  display: flex;
  flex-direction: column;
  gap: 0.4rem;
  min-width: 0;
}

.seg-track {
  position: relative;
  display: block;
  height: 14px;
  background: repeating-linear-gradient(135deg, #15151f 0 4px, #0e0e16 4px 8px);
  box-shadow: inset 0 0 0 1px #1f1f2e;
}
.unlocked .seg-track {
  background: color-mix(in srgb, var(--game-accent) 45%, #0b0b12);
  box-shadow: inset 0 -3px 0 0 rgba(0, 0, 0, 0.3);
}
.seg-fill {
  position: absolute;
  inset: 0 auto 0 0;
  background: #f5f3ff;
  box-shadow: 0 0 10px color-mix(in srgb, var(--game-accent) 90%, transparent);
}

.seg-label {
  align-self: flex-end;
  font: 400 0.5rem/1 "Press Start 2P", monospace;
  color: #3a3a52;
  white-space: nowrap;
}
.unlocked .seg-label {
  color: var(--text-secondary);
}
.current .seg-label {
  color: #fff;
}

@media (max-width: 560px) {
  .seg-label {
    font-size: 0.42rem;
  }
}
</style>
