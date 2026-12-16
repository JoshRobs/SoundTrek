<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { storeToRefs } from "pinia";
import { useSoundtrackStore } from "@/stores/soundtracks";
import type { Soundtrack } from "@/types/soundtrack";
import { useGameSession } from "@/games/session";
import { useDailyProgress } from "@/games/results";
import { guessGrid, resolveGuesses, type GuessEntry } from "@/games/puzzles";
import GameGuessInput from "@/games/components/GameGuessInput.vue";
import GuessList from "@/games/components/GuessList.vue";
import AnswerCard from "@/games/components/AnswerCard.vue";
import ArcadeScreen from "@/games/components/ArcadeScreen.vue";
import SegmentBar, { type Segment } from "@/games/components/SegmentBar.vue";
import GameBanner from "@/games/components/GameBanner.vue";
import PixelHearts from "@/games/components/PixelHearts.vue";
import GameDock from "@/games/components/GameDock.vue";
import PixelCover from "./PixelCover.vue";
import { buildPuzzle, COLUMNS, coverUrl, GAME_ID, MAX_GUESSES } from "./puzzle";

const session = useGameSession();
const store = useSoundtrackStore();
const { allSoundtracks, error: catalogError } = storeToRefs(store);
store.loadAll();

const answer = ref<Soundtrack | null>(null);
const building = ref(true);
const progress = useDailyProgress(GAME_ID, session.dateKey, () => ({ guesses: [] as GuessEntry[] }));

const byId = computed(() => new Map(allSoundtracks.value.map((s) => [s.id, s])));
const rows = computed(() =>
  answer.value ? resolveGuesses(progress.value.guesses, answer.value, byId.value) : [],
);
const solved = computed(() => rows.value.some((r) => r.correct));
const won = computed(() => solved.value || !!session.result.value?.won);
const done = computed(() => won.value || rows.value.length >= MAX_GUESSES || !!session.result.value);
/** Pixels across right now; null once the cover is fully revealed. */
const columns = computed(() => (done.value ? null : COLUMNS[Math.min(rows.value.length, MAX_GUESSES - 1)]));
const guessedIds = computed(() => progress.value.guesses.filter((g): g is string => !!g));
const triesLeft = computed(() => MAX_GUESSES - rows.value.filter((r) => !r.correct).length);
/** Resolution the winning guess was made at. */
const solvedAt = computed(() => {
  const attempts = rows.value.length || session.result.value?.score || 1;
  return COLUMNS[Math.min(attempts, MAX_GUESSES) - 1];
});
const slotLabels = COLUMNS.map((c) => `${c}px`);

// The resolution bar: one equal segment per step.
const segments = computed<Segment[]>(() => {
  const current = columns.value ?? Infinity;
  return COLUMNS.map((c) => ({
    weight: 1,
    label: `${c}px`,
    unlocked: c <= current,
    current: c === columns.value,
  }));
});

async function build() {
  if (answer.value || !allSoundtracks.value.length) return;
  building.value = true;
  answer.value = await buildPuzzle(allSoundtracks.value, session.dateKey);
  building.value = false;
}

onMounted(build);
watch(() => allSoundtracks.value.length, build);
watch(catalogError, (e) => {
  if (e) building.value = false;
});

function finishIfOver() {
  if (session.result.value || !answer.value) return;
  if (!solved.value && rows.value.length < MAX_GUESSES) return;
  session.complete({
    won: solved.value,
    score: solved.value ? rows.value.length : MAX_GUESSES,
    grid: guessGrid(rows.value, MAX_GUESSES, solved.value),
    detail: { answer_id: answer.value.id },
  });
}

function guess(s: Soundtrack) {
  if (done.value) return;
  session.start();
  progress.value.guesses.push(s.id);
  const last = rows.value[rows.value.length - 1];
  session.track("guess", { attempt: rows.value.length, correct: !!last?.correct });
  finishIfOver();
}

function skip() {
  if (done.value) return;
  session.start();
  progress.value.guesses.push(null);
  session.track("skip", { attempt: rows.value.length });
  finishIfOver();
}
</script>

<template>
  <div class="low-res">
    <div v-if="building && !catalogError" class="state gx-pixel">
      <span class="gx-blink">Loading today's cover…</span>
    </div>
    <div v-else-if="!answer" class="state error">
      Today's puzzle couldn't be loaded. Check your connection and refresh.
    </div>

    <template v-else>
      <ArcadeScreen aria-label="Today's cover">
        <template #hud-left>
          <span class="hud-label">Resolution</span>
          <span class="hud-value">{{ columns ? `${columns}px` : "Full" }}</span>
        </template>
        <template #hud-right>
          <span class="hud-label">Tries</span>
          <PixelHearts :total="MAX_GUESSES" :remaining="triesLeft" />
        </template>

        <PixelCover
          class="cover"
          :src="coverUrl(answer)!"
          :columns="columns"
          :alt="done ? `${answer.game_title} cover art` : 'Pixelated cover art of today\'s mystery game'"
        />

        <SegmentBar
          :segments="segments"
          :label="columns ? `${columns} pixels across` : 'Full resolution'"
        />
      </ArcadeScreen>

      <GuessList :rows="rows" :max="MAX_GUESSES" :slot-labels="slotLabels" />

      <GameDock v-if="!done">
        <GameGuessInput
          :soundtracks="allSoundtracks"
          :exclude-ids="guessedIds"
          placeholder="Which game's cover is this?"
          @select="guess"
        />
        <button class="gx-btn gx-btn--ghost skip-btn" @click="skip">
          {{ rows.length + 1 < MAX_GUESSES ? "Sharpen" : "Give up" }}
        </button>
      </GameDock>

      <div v-else class="reveal">
        <GameBanner
          :tone="won ? 'win' : 'lose'"
          :title="won ? 'Stage clear!' : 'Game over'"
          :sub="won ? `You spotted it at just ${solvedAt} pixels across.` : 'Today\'s cover was…'"
        />
        <AnswerCard :soundtrack="answer" />
      </div>
    </template>
  </div>
</template>

<style scoped>
.low-res {
  display: flex;
  flex-direction: column;
  gap: 1.5rem;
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

.cover {
  margin-bottom: 1.4rem;
}

.skip-btn {
  flex-shrink: 0;
}

.reveal {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding: 3px;
}

@media (max-width: 700px) {
  .low-res {
    gap: 1rem;
  }
  .low-res .cover {
    width: min(150px, 42vw);
    margin-bottom: 1rem;
  }
  .skip-btn {
    padding: 0.6rem 0.6rem 0.75rem;
    font-size: 0.5rem;
  }
}
</style>
