<script setup lang="ts">
import { computed } from "vue";
import { consoleInfo } from "@/games/consoles";

// A console as a little cartridge label: notched corner, a stripe in the
// console family's colour, the short name in pixel type.
const props = withDefaults(
  defineProps<{
    console: string | null | undefined;
    /** hit: same console as the answer · miss: different · plain: no comparison */
    state?: "hit" | "miss" | "plain";
    size?: "sm" | "md";
  }>(),
  { state: "plain", size: "md" },
);

const info = computed(() => consoleInfo(props.console));
const title = computed(() =>
  props.state === "hit"
    ? `${props.console} — same console`
    : props.state === "miss"
      ? `${props.console} — different console`
      : (props.console ?? ""),
);
</script>

<template>
  <span class="console-badge" :class="[state, size]" :style="{ '--fam': info.color }" :title="title">
    <span class="label">{{ info.label }}</span>
    <svg v-if="state === 'hit'" class="tick" width="10" height="8" viewBox="0 0 5 4" aria-hidden="true">
      <path d="M0 2h1v1H0zM1 3h1v1H1zM2 2h1v1H2zM3 1h1v1H3zM4 0h1v1H4z" fill="currentColor" />
    </svg>
    <span class="sr-only">{{ state === "hit" ? "(same console)" : state === "miss" ? "(different console)" : "" }}</span>
  </span>
</template>

<style scoped>
.console-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  /* Press Start 2P draws its glyphs half a pixel high in the line box; one
     extra pixel on top centres them. Containers using another font set
     --badge-nudge: 0px. */
  padding: calc(var(--badge-pad-y, 6px) + var(--badge-nudge, 1px)) 0.6rem var(--badge-pad-y, 6px) 0.55rem;
  border-left: 4px solid var(--fam);
  background: color-mix(in srgb, var(--fam) 16%, #0b0b12);
  color: color-mix(in srgb, var(--fam) 45%, #fff);
  /* Overridable by a container (the guess rows use a more readable font). */
  font-family: var(--badge-font, "Press Start 2P", monospace);
  font-weight: var(--badge-weight, 400);
  font-size: var(--badge-size, 0.5rem);
  line-height: 1;
  letter-spacing: 0.04em;
  white-space: nowrap;
  /* Cartridge notch, top right. */
  clip-path: polygon(0 0, calc(100% - 7px) 0, 100% 7px, 100% 100%, 0 100%);
}

.console-badge.sm {
  padding: calc(var(--badge-pad-y-sm, 5px) + var(--badge-nudge, 1px)) 0.45rem var(--badge-pad-y-sm, 5px) 0.4rem;
  font-size: var(--badge-size-sm, 0.42rem);
  border-left-width: 3px;
}

.console-badge.hit {
  background: color-mix(in srgb, #22c55e 22%, #0b0b12);
  color: #86efac;
  box-shadow: inset 0 0 0 2px #22c55e;
}

.console-badge.miss {
  opacity: 0.6;
}

.label {
  text-box: trim-both cap alphabetic;
}

.tick {
  color: #4ade80;
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
</style>
