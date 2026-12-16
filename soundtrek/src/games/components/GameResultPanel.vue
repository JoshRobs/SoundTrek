<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { RouterLink } from "vue-router";
import { supabase } from "@/lib/supabase";
import { useAuth } from "@/composables/useAuth";
import { PLAYABLE_GAMES } from "@/games/catalog";
import { localDateKey } from "@/games/daily";
import { computeStats, scoreLabel, useGameResults } from "@/games/results";
import { shareResultText, shareText, type GameSession } from "@/games/session";
import { useNextPuzzleCountdown } from "@/games/useCountdown";
import GameStats from "./GameStats.vue";
import GameCard from "./GameCard.vue";

const props = defineProps<{ session: GameSession }>();
const emit = defineEmits<{ newDay: [] }>();

const { results } = useGameResults();
const { user } = useAuth();
const meta = props.session.meta;
const result = computed(() => props.session.result.value!);

const stats = computed(() => computeStats(meta, results.value[meta.id], props.session.dateKey));

const headline = computed(() => {
  const r = result.value;
  if (meta.scoring.kind === "points") {
    const pct = r.score / meta.scoring.max;
    return pct === 1 ? "Perfect score!" : r.won ? "Nicely done" : "Better luck tomorrow";
  }
  if (!r.won) return "Not this time";
  return ["Incredible!", "Brilliant", "Great ear", "Nice one", "Got there", "Phew!"][r.score - 1] ?? "Solved";
});

const scoreText = computed(() => `${scoreLabel(meta, result.value)}/${meta.scoring.max}`);

// ── Share ────────────────────────────────────────────────────────────────────
const shareState = ref<"idle" | "copied" | "failed">("idle");
async function share() {
  const outcome = await shareResultText(shareText(props.session, result.value));
  props.session.track("share", { method: outcome });
  shareState.value = outcome === "failed" ? "failed" : outcome === "copied" ? "copied" : "idle";
  if (outcome !== "shared") setTimeout(() => (shareState.value = "idle"), 2500);
}

// ── Community stats ──────────────────────────────────────────────────────────
interface PuzzleStats {
  players: number;
  wins: number;
  scores: Record<string, number>;
}
const community = ref<PuzzleStats | null>(null);

async function loadCommunity() {
  const { data, error } = await supabase.rpc("game_puzzle_stats", {
    p_game_id: meta.id,
    p_puzzle_date: props.session.dateKey,
  });
  if (!error && data) community.value = data as PuzzleStats;
}
// A beat after finishing, so this player's own completion has landed.
onMounted(() => setTimeout(loadCommunity, 1200));

const communityLine = computed(() => {
  const c = community.value;
  if (!c || c.players < 3) return null;
  if (meta.scoring.kind === "points") {
    const total = Object.entries(c.scores).reduce((sum, [score, n]) => sum + Number(score) * n, 0);
    const avg = total / c.players;
    return `${c.players.toLocaleString()} players today · average ${avg.toFixed(1)}/${meta.scoring.max}`;
  }
  const pct = Math.round((c.wins / c.players) * 100);
  return `${pct}% of ${c.players.toLocaleString()} players solved today's puzzle`;
});

// ── Next puzzle ──────────────────────────────────────────────────────────────
const { remaining, label: countdown } = useNextPuzzleCountdown();
const newPuzzleReady = ref(false);
watch(remaining, (ms) => {
  if (ms !== null && localDateKey() !== props.session.dateKey) newPuzzleReady.value = true;
});

const otherGames = computed(() => PLAYABLE_GAMES.filter((g) => g.id !== meta.id));
// The other games' cards always describe today, even on an archive day.
const todayKey = localDateKey();
const archivePath = `/games/${meta.id}/archive`;
</script>

<template>
  <section class="result gx-frame" aria-live="polite">
    <div class="result-head">
      <div>
        <p class="headline gx-pixel">{{ headline }}</p>
        <p class="score gx-pixel">{{ scoreText }}</p>
      </div>
      <button class="gx-btn share-btn" @click="share">
        {{ shareState === "copied" ? "Copied!" : shareState === "failed" ? "Couldn't copy" : "Share" }}
      </button>
    </div>

    <pre v-if="result.detail.grid" class="grid" aria-label="Your result grid">{{ result.detail.grid }}</pre>
    <p v-if="communityLine" class="community">{{ communityLine }}</p>

    <GameStats :meta="meta" :stats="stats" :highlight="scoreLabel(meta, result)" />

    <p v-if="session.archive" class="signin-note">
      Archive puzzles count toward your stats, but not your streak.
    </p>
    <p v-else-if="!user" class="signin-note">
      <RouterLink :to="`/login?redirect=/games/${meta.id}`">Sign in</RouterLink> to keep your streak across
      devices and play past puzzles.
    </p>

    <div v-if="session.archive" class="next">
      <RouterLink :to="archivePath" class="next-link">← Back to the archive</RouterLink>
      <RouterLink :to="`/games/${meta.id}`" class="next-link">Today's puzzle →</RouterLink>
    </div>
    <div v-else class="next">
      <template v-if="newPuzzleReady">
        <span>A new puzzle is ready.</span>
        <button class="gx-btn next-btn" @click="emit('newDay')">Play it</button>
      </template>
      <template v-else-if="countdown">
        <span>Next puzzle in</span>
        <span class="countdown gx-pixel">{{ countdown }}</span>
      </template>
      <RouterLink v-if="user" :to="archivePath" class="next-link archive-link">Missed a day? Past puzzles →</RouterLink>
    </div>

    <div v-if="otherGames.length" class="more">
      <p class="more-title gx-pixel">More daily games</p>
      <div class="more-grid">
        <GameCard v-for="g in otherGames" :key="g.id" :meta="g" :today-key="todayKey" variant="mini" />
      </div>
    </div>
  </section>
</template>

<style scoped>
.result {
  --gx-frame: color-mix(in srgb, var(--game-accent) 75%, #000);
  display: flex;
  flex-direction: column;
  gap: 1.1rem;
  margin: 1.75rem 3px 3px;
  padding: 1.5rem;
  background:
    repeating-linear-gradient(0deg, rgba(255, 255, 255, 0.018) 0 1px, transparent 1px 3px),
    #0d0d15;
}

.result-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  flex-wrap: wrap;
}

.headline {
  font-size: 0.55rem;
  text-transform: uppercase;
  color: var(--game-accent);
  filter: brightness(1.5);
}

.score {
  margin-top: 0.6rem;
  font-size: 1.9rem;
  line-height: 1;
  color: #fff;
  font-variant-numeric: tabular-nums;
  text-shadow: 4px 4px 0 #000;
}

.share-btn {
  padding: 0.9rem 1.4rem 1.1rem;
}

.grid {
  margin: 0;
  font-family: inherit;
  font-size: 1.25rem;
  line-height: 1.3;
  letter-spacing: 0.1em;
}

.community {
  font-size: 0.85rem;
  color: var(--text-secondary);
}

.signin-note {
  font-size: 0.82rem;
  color: var(--text-muted);
}
.signin-note a {
  color: var(--accent-light);
}

.next {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  flex-wrap: wrap;
  padding-top: 1rem;
  border-top: 2px dashed #1f1f2e;
  font-size: 0.85rem;
  color: var(--text-secondary);
}

.next-link {
  color: var(--text-secondary);
  font-weight: 600;
  text-decoration: none;
}
.next-link:hover {
  color: var(--text-primary);
}
.archive-link {
  margin-left: auto;
}

.countdown {
  font-size: 0.8rem;
  color: #fff;
  font-variant-numeric: tabular-nums;
}

.next-btn {
  padding: 0.6rem 0.9rem 0.75rem;
  font-size: 0.55rem;
}

.more-title {
  font-size: 0.45rem;
  text-transform: uppercase;
  color: var(--text-muted);
  margin-bottom: 0.6rem;
}

.more-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(170px, 1fr));
  gap: 0.6rem;
}

@media (max-width: 700px) {
  .result {
    gap: 0.9rem;
    margin: 1.25rem 3px 1rem;
    padding: 1.1rem 1rem;
  }
  .score {
    font-size: 1.5rem;
  }
  .share-btn {
    padding: 0.8rem 1.1rem 0.95rem;
  }
  .grid {
    font-size: 1.05rem;
  }
}
</style>
