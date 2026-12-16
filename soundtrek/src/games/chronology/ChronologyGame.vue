<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { storeToRefs } from "pinia";
import { useSoundtrackStore } from "@/stores/soundtracks";
import type { Soundtrack } from "@/types/soundtrack";
import { useGameSession } from "@/games/session";
import { useDailyProgress } from "@/games/results";
import ArcadeScreen from "@/games/components/ArcadeScreen.vue";
import GameRow from "@/games/components/GameRow.vue";
import GameBanner from "@/games/components/GameBanner.vue";
import PixelHearts from "@/games/components/PixelHearts.vue";
import ConsoleBadge from "@/games/components/ConsoleBadge.vue";
import GameDock from "@/games/components/GameDock.vue";
import { buildPuzzle, GAME_ID, MAX_TRIES, type ChronologyPuzzle } from "./puzzle";

const session = useGameSession();
const store = useSoundtrackStore();
const { allSoundtracks, error: catalogError } = storeToRefs(store);
store.loadAll();

const puzzle = ref<ChronologyPuzzle | null>(null);
const building = ref(true);
const progress = useDailyProgress(GAME_ID, session.dateKey, () => ({
  order: [] as string[],
  attempts: [] as string[][],
}));

const byId = computed(() => new Map((puzzle.value?.items ?? []).map((s) => [s.id, s])));
const items = computed(() =>
  progress.value.order.map((id) => byId.value.get(id)).filter((s): s is Soundtrack => !!s),
);
const lastAttempt = computed(() => progress.value.attempts[progress.value.attempts.length - 1] ?? null);
const locked = computed(() =>
  progress.value.order.map((id, i) => !!lastAttempt.value && lastAttempt.value[i] === id && puzzle.value?.solution[i] === id),
);
const solved = computed(
  () => !!lastAttempt.value && !!puzzle.value && lastAttempt.value.every((id, i) => id === puzzle.value!.solution[i]),
);
const won = computed(() => solved.value || !!session.result.value?.won);
const done = computed(
  () => solved.value || progress.value.attempts.length >= MAX_TRIES || !!session.result.value,
);
const attemptRows = computed(() =>
  progress.value.attempts.map((a) => a.map((id, i) => id === puzzle.value?.solution[i])),
);
const solutionItems = computed(() =>
  (puzzle.value?.solution ?? []).map((id) => byId.value.get(id)).filter((s): s is Soundtrack => !!s),
);
const triesLeft = computed(() => MAX_TRIES - progress.value.attempts.length + (solved.value ? 1 : 0));
const triesUsed = computed(() => progress.value.attempts.length || session.result.value?.score || MAX_TRIES);

const cover = (s: Soundtrack) => s.cover_image_url_hd || s.cover_image_url;

/** Where the player had a game in their last try (1-based), for the reveal. */
function placedAt(id: string): number | null {
  const i = lastAttempt.value?.indexOf(id) ?? -1;
  return i >= 0 ? i + 1 : null;
}

async function build() {
  if (puzzle.value || !allSoundtracks.value.length) return;
  building.value = true;
  puzzle.value = await buildPuzzle(allSoundtracks.value, session.dateKey);
  building.value = false;
  const ids = puzzle.value.items.map((s) => s.id);
  // Start (or restart, if the saved order is from a different puzzle) from
  // the day's shuffled order.
  const saved = progress.value.order;
  if (saved.length !== ids.length || !saved.every((id) => ids.includes(id))) {
    progress.value.order = ids;
    progress.value.attempts = [];
  }
}

onMounted(build);
watch(() => allSoundtracks.value.length, build);
watch(catalogError, (e) => {
  if (e) building.value = false;
});

/** Move an item up (-1) or down (+1), hopping over locked slots. */
function move(i: number, dir: -1 | 1) {
  if (done.value || locked.value[i]) return;
  let j = i + dir;
  while (j >= 0 && j < progress.value.order.length && locked.value[j]) j += dir;
  if (j < 0 || j >= progress.value.order.length) return;
  session.start();
  const order = [...progress.value.order];
  [order[i], order[j]] = [order[j], order[i]];
  progress.value.order = order;
}

function canMove(i: number, dir: -1 | 1) {
  if (done.value || locked.value[i]) return false;
  for (let j = i + dir; j >= 0 && j < locked.value.length; j += dir) if (!locked.value[j]) return true;
  return false;
}

function submit() {
  if (done.value || !puzzle.value) return;
  session.start();
  progress.value.attempts.push([...progress.value.order]);
  const correctCount = attemptRows.value[attemptRows.value.length - 1].filter(Boolean).length;
  session.track("submit", { attempt: progress.value.attempts.length, correct: correctCount });

  if ((solved.value || progress.value.attempts.length >= MAX_TRIES) && !session.result.value) {
    session.complete({
      won: solved.value,
      score: solved.value ? progress.value.attempts.length : MAX_TRIES,
      grid: attemptRows.value.map((row) => row.map((ok) => (ok ? "🟩" : "⬛")).join("")).join("\n"),
      detail: { attempts: progress.value.attempts.length },
    });
  }
}
</script>

<template>
  <div class="chronology">
    <div v-if="building && !catalogError" class="state gx-pixel">
      <span class="gx-blink">Shuffling the shelf…</span>
    </div>
    <div v-else-if="!puzzle || !items.length" class="state error">
      Today's puzzle couldn't be loaded. Check your connection and refresh.
    </div>

    <!-- ── Sorting ────────────────────────────────────────────────────────── -->
    <template v-else-if="!done">
    <ArcadeScreen aria-label="Sort the soundtracks" deck-desktop-only class="sort-screen">
      <template #hud-left>
        <span class="hud-label">Try</span>
        <span class="hud-value">{{ progress.attempts.length + 1 }}<span class="hud-of">/{{ MAX_TRIES }}</span></span>
      </template>
      <template #hud-right>
        <span class="hud-label">Tries</span>
        <PixelHearts :total="MAX_TRIES" :remaining="triesLeft" />
      </template>

      <div class="board">
      <p class="axis gx-pixel">
        <svg width="10" height="6" viewBox="0 0 5 3" aria-hidden="true"><path d="M2 0h1v1H2zM1 1h3v1H1zM0 2h5v1H0z" fill="currentColor" /></svg>
        Oldest
      </p>
      <ol class="list">
        <GameRow
          v-for="(s, i) in items"
          :key="s.id"
          :state="locked[i] ? 'correct' : 'neutral'"
          :label="String(i + 1)"
          :cover="cover(s)"
        >
          <span class="row-title">{{ s.game_title }}</span>
          <div class="row-hints">
            <ConsoleBadge :console="s.console" size="sm" />
          </div>
          <template #end>
            <span v-if="locked[i]" class="locked gx-pixel" aria-label="Locked in">
              <svg width="12" height="14" viewBox="0 0 6 7" aria-hidden="true">
                <path d="M1 0h4v1H1zM0 1h1v2H0zM5 1h1v2H5zM0 3h6v4H0z" fill="currentColor" />
              </svg>
            </span>
            <span v-else class="moves">
              <button
                class="gx-btn gx-btn--ghost move"
                :disabled="!canMove(i, -1)"
                :aria-label="`Move ${s.game_title} earlier`"
                @click="move(i, -1)"
              >
                <svg width="10" height="6" viewBox="0 0 5 3" aria-hidden="true"><path d="M2 0h1v1H2zM1 1h3v1H1zM0 2h5v1H0z" fill="currentColor" /></svg>
              </button>
              <button
                class="gx-btn gx-btn--ghost move"
                :disabled="!canMove(i, 1)"
                :aria-label="`Move ${s.game_title} later`"
                @click="move(i, 1)"
              >
                <svg width="10" height="6" viewBox="0 0 5 3" aria-hidden="true"><path d="M0 0h5v1H0zM1 1h3v1H1zM2 2h1v1H2z" fill="currentColor" /></svg>
              </button>
            </span>
          </template>
        </GameRow>
      </ol>
      <p class="axis gx-pixel">
        <svg width="10" height="6" viewBox="0 0 5 3" aria-hidden="true"><path d="M0 0h5v1H0zM1 1h3v1H1zM2 2h1v1H2z" fill="currentColor" /></svg>
        Newest
      </p>
      </div>

      <template #deck>
        <div class="deck-row">
          <div class="attempts" aria-label="Previous tries">
            <div v-for="(row, r) in attemptRows" :key="r" class="attempt">
              <span v-for="(ok, c) in row" :key="c" class="cell" :class="{ ok }" />
            </div>
          </div>
          <button class="gx-btn submit-btn" @click="submit">Check order</button>
        </div>
      </template>
    </ArcadeScreen>
    <!-- Mobile: the same controls, docked to the bottom of the screen. -->
    <GameDock class="gx-mobile-only">
      <div class="deck-row">
        <div class="attempts" aria-hidden="true">
          <div v-for="(row, r) in attemptRows" :key="r" class="attempt">
            <span v-for="(ok, c) in row" :key="c" class="cell" :class="{ ok }" />
          </div>
        </div>
        <button class="gx-btn submit-btn" @click="submit">Check order</button>
      </div>
    </GameDock>
    </template>

    <!-- ── Reveal ─────────────────────────────────────────────────────────── -->
    <template v-else>
      <GameBanner
        :tone="won ? (triesUsed === 1 ? 'perfect' : 'win') : 'lose'"
        :title="won ? (triesUsed === 1 ? 'Perfect!' : 'Stage clear!') : 'Game over'"
        :sub="won ? `Sorted in ${triesUsed} ${triesUsed === 1 ? 'try' : 'tries'}.` : 'Here\'s how they line up:'"
      />
      <ol class="list">
        <GameRow
          v-for="(s, i) in solutionItems"
          :key="s.id"
          :state="placedAt(s.id) === null ? 'neutral' : placedAt(s.id) === i + 1 ? 'correct' : 'wrong'"
          :label="String(s.release_year)"
          :cover="cover(s)"
          :verdict="placedAt(s.id) === null ? undefined : placedAt(s.id) === i + 1 ? 'CLEAR' : `WAS #${placedAt(s.id)}`"
          class="solution-row"
        >
          <RouterLink :to="`/soundtrack/${s.slug ?? s.id}`" class="row-title title-link">{{ s.game_title }}</RouterLink>
          <div class="row-hints">
            <ConsoleBadge :console="s.console" size="sm" />
          </div>
        </GameRow>
      </ol>
    </template>
  </div>
</template>

<style scoped>
.chronology {
  display: flex;
  flex-direction: column;
  gap: 1.25rem;
}

.state {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 3rem 1rem;
  color: var(--text-muted);
  font-size: 0.6rem;
}
.state.error {
  font-family: inherit;
  font-size: 0.9rem;
  color: #f87171;
}

.hud-of {
  font-size: 0.55rem;
  color: var(--text-muted);
  text-shadow: none;
}

.axis {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.6rem;
  margin: 0.25rem 0 0.75rem;
  font-size: 0.55rem;
  text-transform: uppercase;
  color: var(--game-accent);
  filter: brightness(1.5);
}
.list + .axis {
  margin: 0.9rem 0 0.25rem;
}

.list {
  position: relative;
  list-style: none;
  margin: 0;
  padding: 3px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.moves {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 3px 3px 3px 0;
}

.move {
  --gx-t: 2px;
  padding: 0.4rem 0.55rem 0.55rem;
}

.locked {
  color: #4ade80;
  padding: 0 0.6rem;
}

.deck-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  width: 100%;
  padding: 3px;
}

.attempts {
  display: flex;
  flex-direction: column;
  gap: 3px;
}
.attempt {
  display: flex;
  gap: 3px;
}
.cell {
  width: 12px;
  height: 12px;
  background: #1a1a26;
  box-shadow: inset 0 0 0 1px #2a2a3a;
}
.cell.ok {
  background: #22c55e;
  box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.3);
}

.submit-btn {
  margin-left: auto;
  padding: 0.95rem 1.4rem 1.15rem;
}

@media (max-width: 700px) {
  .chronology {
    gap: 1rem;
  }
  /* The screen fills the phone and the board centres in it. */
  .sort-screen {
    flex: 1;
  }
  .sort-screen :deep(.screen) {
    display: flex;
    flex-direction: column;
  }
  .board {
    margin: auto 0;
  }
  .axis {
    margin: 0 0 0.5rem;
    font-size: 0.45rem;
  }
  .list + .axis {
    margin: 0.55rem 0 0;
  }
  .list {
    gap: 10px;
  }
  .moves {
    flex-direction: row;
    gap: 9px;
  }
  .move {
    padding: 0.55rem 0.6rem 0.7rem;
  }
  .deck-row {
    padding: 0;
  }
  .cell {
    width: 10px;
    height: 10px;
  }
  .submit-btn {
    padding: 0.85rem 1.1rem 1rem;
  }
}

.title-link {
  text-decoration: none;
}
.title-link:hover {
  text-decoration: underline;
}
</style>
