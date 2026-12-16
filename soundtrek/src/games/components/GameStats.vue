<script setup lang="ts">
import { computed } from "vue";
import type { GameMeta } from "@/games/catalog";
import type { GameStats } from "@/games/results";

const props = defineProps<{
  meta: GameMeta;
  stats: GameStats;
  /** Distribution bucket to highlight — today's score. */
  highlight?: string | null;
}>();

const peak = computed(() => Math.max(1, ...props.stats.distribution.map((d) => d.count)));
const distributionTitle = computed(() =>
  props.meta.scoring.kind === "attempts" ? "Guesses taken" : "Points scored",
);
</script>

<template>
  <div class="stats">
    <dl class="numbers">
      <div>
        <dt class="gx-pixel">Played</dt>
        <dd>{{ stats.played }}</dd>
      </div>
      <div>
        <dt class="gx-pixel">Win %</dt>
        <dd>{{ stats.winRate }}</dd>
      </div>
      <div>
        <dt class="gx-pixel">Streak</dt>
        <dd>{{ stats.currentStreak }}</dd>
      </div>
      <div>
        <dt class="gx-pixel">Best</dt>
        <dd>{{ stats.maxStreak }}</dd>
      </div>
    </dl>

    <p class="dist-title gx-pixel">{{ distributionTitle }}</p>
    <ul class="dist">
      <li v-for="d in stats.distribution" :key="d.label" class="dist-row">
        <span class="dist-label gx-pixel">{{ d.label }}</span>
        <span class="bar-track">
          <span
            class="bar"
            :class="{ today: highlight === d.label }"
            :style="{ width: `${Math.max(d.count ? 8 : 0, (d.count / peak) * 100)}%` }"
          />
        </span>
        <span class="dist-count gx-pixel">{{ d.count }}</span>
      </li>
    </ul>
  </div>
</template>

<style scoped>
.numbers {
  display: grid;
  grid-template-columns: repeat(4, 1fr);
  gap: 0.5rem;
  margin: 0 0 1.25rem;
}

.numbers div {
  padding: 0.75rem 0.25rem 0.85rem;
  text-align: center;
  background: #06060b;
  box-shadow: inset 0 0 0 1px #1f1f2e;
}

.numbers dt {
  font-size: 0.5rem;
  text-transform: uppercase;
  color: var(--text-muted);
}

.numbers dd {
  margin: 0.6rem 0 0;
  font: 400 1.1rem/1 "Press Start 2P", monospace;
  font-variant-numeric: tabular-nums;
  color: #fff;
}

.dist-title {
  font-size: 0.45rem;
  text-transform: uppercase;
  color: var(--text-muted);
  margin-bottom: 0.6rem;
}

.dist {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.dist-row {
  display: grid;
  grid-template-columns: 1.4rem 1fr 2rem;
  align-items: center;
  gap: 0.6rem;
}

.dist-label {
  font-size: 0.5rem;
  color: var(--text-secondary);
  text-align: center;
}

.bar-track {
  height: 14px;
  background: repeating-linear-gradient(90deg, #12121b 0 6px, transparent 6px 8px);
}

.bar {
  display: block;
  height: 100%;
  background: #3a3a52;
  box-shadow: inset 0 -3px 0 0 rgba(0, 0, 0, 0.35);
  transition: width 0.4s steps(8, end);
}
.bar.today {
  background: var(--game-accent, var(--accent));
  box-shadow:
    inset 0 -3px 0 0 rgba(0, 0, 0, 0.35),
    0 0 12px color-mix(in srgb, var(--game-accent, var(--accent)) 60%, transparent);
}

.dist-count {
  font-size: 0.5rem;
  color: var(--text-secondary);
  text-align: right;
  font-variant-numeric: tabular-nums;
}

@media (max-width: 480px) {
  .numbers dd {
    font-size: 0.85rem;
  }
}
</style>
