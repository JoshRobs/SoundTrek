<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { RouterLink } from "vue-router";
import { useHead } from "@unhead/vue";
import { FLAGSHIP_GAME, GAMES } from "@/games/catalog";
import { localDateKey } from "@/games/daily";
import { useNextPuzzleCountdown } from "@/games/useCountdown";
import { useAuth } from "@/composables/useAuth";
import GameCard from "@/games/components/GameCard.vue";

const DESCRIPTION =
  "Free daily video game music puzzles: name the game from a soundtrack clip, guess pixelated cover art, match composers and sort OSTs by release year.";

useHead({
  title: "Daily Games | SoundTrek",
  meta: [
    { name: "description", content: DESCRIPTION },
    { property: "og:title", content: "Daily Games | SoundTrek" },
    { property: "og:description", content: DESCRIPTION },
    { property: "og:url", content: "https://soundtrek.app/games" },
  ],
});

// The player's date is only known in the browser.
const todayKey = ref<string | null>(null);
const todayLabel = ref("");
onMounted(() => {
  todayKey.value = localDateKey();
  todayLabel.value = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
});

const { user } = useAuth();
const { label: countdown } = useNextPuzzleCountdown();
const others = computed(() => GAMES.filter((g) => g.id !== FLAGSHIP_GAME.id));
</script>

<template>
  <div class="page">
    <div class="page-inner">
      <header class="hero">
        <div>
          <p class="eyebrow">Play</p>
          <h1 class="title">Daily Games</h1>
          <p class="subtitle">New video game music puzzles every day.</p>
        </div>
        <div class="today" aria-live="off">
          <p class="today-date">{{ todayLabel }}</p>
          <p v-if="countdown" class="today-next">Next in {{ countdown }}</p>
        </div>
      </header>

      <GameCard :meta="FLAGSHIP_GAME" :today-key="todayKey" variant="feature" class="feature" />

      <div class="grid">
        <GameCard v-for="g in others" :key="g.id" :meta="g" :today-key="todayKey" />
      </div>

      <p v-if="!user" class="guest">
        <RouterLink to="/login?redirect=/games">Sign in</RouterLink> to keep your stats on every device and unlock
        the archive of past puzzles.
      </p>
    </div>
  </div>
</template>

<style scoped>
.page {
  flex: 1;
}

.page-inner {
  max-width: 1120px;
  width: 100%;
  margin: 0 auto;
  padding: 0 1.5rem 4rem;
}

.hero {
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 1.5rem;
  flex-wrap: wrap;
  padding: 2.5rem 0 1.75rem;
}

.eyebrow {
  font-size: 0.9rem;
  font-weight: 600;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--accent);
}

.title {
  margin: 0.1rem 0 0.35rem;
  font-family: "Bebas Neue", sans-serif;
  font-size: clamp(2.8rem, 7vw, 4.2rem);
  font-weight: 400;
  letter-spacing: 0.04em;
  line-height: 0.95;
}

.subtitle {
  font-size: 0.95rem;
  color: var(--text-secondary);
}

.today {
  text-align: right;
  min-height: 2.6rem;
}

.today-date {
  font-size: 0.95rem;
  font-weight: 600;
  color: var(--text-primary);
}

.today-next {
  margin-top: 0.35rem;
  font: 400 0.55rem/1.4 "Press Start 2P", monospace;
  color: var(--text-secondary);
  font-variant-numeric: tabular-nums;
}

.feature {
  margin-bottom: 1.25rem;
}

.grid {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 1.25rem;
}

.guest {
  margin-top: 2.25rem;
  font-size: 0.86rem;
  color: var(--text-muted);
  text-align: center;
}
.guest a {
  color: var(--accent-light);
  font-weight: 600;
}

@media (max-width: 960px) {
  .grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 600px) {
  .page-inner {
    padding: 0 1rem 3rem;
  }
  .hero {
    padding: 1.5rem 0 1.25rem;
  }
  .today {
    text-align: left;
  }
  .grid {
    grid-template-columns: 1fr;
  }
}
</style>
