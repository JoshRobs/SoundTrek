<script setup lang="ts">
// Tries left, as pixel hearts.
defineProps<{ total: number; remaining: number }>();

// 7×6 heart, one path of 1×1 cells.
const HEART = [".XX.XX.", "XXXXXXX", "XXXXXXX", ".XXXXX.", "..XXX..", "...X..."]
  .flatMap((row, y) => [...row].map((c, x) => (c === "X" ? `M${x} ${y}h1v1h-1z` : "")))
  .join("");
</script>

<template>
  <span class="hearts" role="img" :aria-label="`${remaining} of ${total} tries left`">
    <svg
      v-for="i in total"
      :key="i"
      class="heart"
      :class="{ lost: i > remaining }"
      width="14"
      height="12"
      viewBox="0 0 7 6"
      aria-hidden="true"
    >
      <path :d="HEART" />
      <path v-if="i <= remaining" d="M1 1h1v1H1z" class="shine" />
    </svg>
  </span>
</template>

<style scoped>
.hearts {
  display: inline-flex;
  gap: 4px;
}

.heart {
  fill: #f43f5e;
  shape-rendering: crispEdges;
}

.heart .shine {
  fill: #fecdd3;
}

.heart.lost {
  fill: #2a2a3a;
}
</style>
