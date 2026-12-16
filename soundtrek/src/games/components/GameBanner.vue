<script setup lang="ts">
// The end-of-puzzle banner: STAGE CLEAR!, PERFECT!, GAME OVER.
defineProps<{
  tone: "win" | "perfect" | "lose";
  title: string;
  sub?: string;
}>();
</script>

<template>
  <div class="banner" :class="tone">
    <p class="banner-title gx-pixel">{{ title }}</p>
    <p v-if="sub" class="banner-sub">{{ sub }}</p>
  </div>
</template>

<style scoped>
.banner {
  text-align: center;
  padding: 0.5rem 0 0.25rem;
}

.banner-title {
  font-size: clamp(1rem, 4vw, 1.4rem);
  text-transform: uppercase;
  text-shadow: 3px 3px 0 #000;
}
.win .banner-title {
  color: #4ade80;
  text-shadow:
    3px 3px 0 #000,
    0 0 18px rgba(74, 222, 128, 0.45);
}
.perfect .banner-title {
  color: #facc15;
  text-shadow:
    3px 3px 0 #000,
    0 0 22px rgba(250, 204, 21, 0.55);
}
.lose .banner-title {
  color: #f87171;
}

.banner-sub {
  margin-top: 0.6rem;
  font-size: 0.9rem;
  color: var(--text-secondary);
}
</style>
