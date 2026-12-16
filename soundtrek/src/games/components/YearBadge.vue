<script setup lang="ts">
import { computed } from "vue";

// A release year on a little LCD readout. In a guess, the arrow points to
// where the answer is (▲ newer, ▼ older) and the colour says how close.
const props = withDefaults(
  defineProps<{
    year: number | null | undefined;
    /** Where the answer sits relative to this year; omit when not comparing. */
    direction?: "match" | "newer" | "older";
    /** Within a few years of the answer. */
    close?: boolean;
    size?: "sm" | "md";
  }>(),
  { size: "md" },
);

const tone = computed(() =>
  props.direction === "match" ? "match" : props.direction && props.close ? "close" : props.direction ? "far" : "plain",
);
const title = computed(() => {
  if (props.direction === "match") return `${props.year} — same year`;
  if (props.direction === "newer") return `${props.year} — the answer is newer${props.close ? " (close)" : ""}`;
  if (props.direction === "older") return `${props.year} — the answer is older${props.close ? " (close)" : ""}`;
  return String(props.year ?? "");
});
</script>

<template>
  <span class="year-badge" :class="[tone, size]" :title="title">
    <span class="digits">{{ year ?? "????" }}</span>
    <!-- Pixel arrows: up = the answer came out later, down = earlier. -->
    <svg v-if="direction === 'newer'" class="arrow" width="10" height="6" viewBox="0 0 5 3" aria-label="answer is newer">
      <path d="M2 0h1v1H2zM1 1h3v1H1zM0 2h5v1H0z" fill="currentColor" />
    </svg>
    <svg v-else-if="direction === 'older'" class="arrow" width="10" height="6" viewBox="0 0 5 3" aria-label="answer is older">
      <path d="M0 0h5v1H0zM1 1h3v1H1zM2 2h1v1H2z" fill="currentColor" />
    </svg>
    <svg v-else-if="direction === 'match'" class="arrow" width="10" height="8" viewBox="0 0 5 4" aria-label="same year">
      <path d="M0 2h1v1H0zM1 3h1v1H1zM2 2h1v1H2zM3 1h1v1H3zM4 0h1v1H4z" fill="currentColor" />
    </svg>
  </span>
</template>

<style scoped>
.year-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.45rem;
  /* Press Start 2P draws its glyphs half a pixel high in the line box; one
     extra pixel on top centres them. Containers using another font set
     --badge-nudge: 0px. */
  padding: calc(var(--badge-pad-y, 6px) + var(--badge-nudge, 1px)) 0.55rem var(--badge-pad-y, 6px);
  background: #05060a;
  /* Even all round — an offset inner shadow makes the readout look top-heavy. */
  box-shadow:
    inset 0 0 0 1px #262636,
    inset 0 0 6px rgba(0, 0, 0, 0.8);
  color: #94a3b8;
  /* Overridable by a container (the guess rows use a more readable font). */
  font-family: var(--badge-font, "Press Start 2P", monospace);
  font-weight: var(--badge-weight, 400);
  font-size: var(--badge-size, 0.5rem);
  line-height: 1;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.year-badge.sm {
  padding: calc(var(--badge-pad-y-sm, 5px) + var(--badge-nudge, 1px)) 0.45rem var(--badge-pad-y-sm, 5px);
  font-size: var(--badge-size-sm, 0.42rem);
}

.digits {
  /* Trim the line box to the digits themselves, so the padding centres what
     you see rather than the font's ascent/descent. */
  text-box: trim-both cap alphabetic;
  text-shadow: 0 0 6px currentColor;
}

.match {
  color: #4ade80;
  box-shadow:
    inset 0 0 0 2px #22c55e,
    inset 0 0 6px rgba(0, 0, 0, 0.8);
}
.close {
  color: #facc15;
}
.far {
  color: #f87171;
}
.plain {
  color: #c4b5fd;
}
</style>
