<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef, watch } from "vue";
import { storeToRefs } from "pinia";
import { useSoundtrackStore } from "@/stores/soundtracks";
import type { Soundtrack } from "@/types/soundtrack";
import { useGameSession } from "@/games/session";
import { useDailyProgress } from "@/games/results";
import { guessGrid, resolveGuesses, type GuessEntry } from "@/games/puzzles";
import GameGuessInput from "@/games/components/GameGuessInput.vue";
import GuessList from "@/games/components/GuessList.vue";
import AnswerCard from "@/games/components/AnswerCard.vue";
import PixelHearts from "@/games/components/PixelHearts.vue";
import ArcadeScreen from "@/games/components/ArcadeScreen.vue";
import SegmentBar, { type Segment } from "@/games/components/SegmentBar.vue";
import GameBanner from "@/games/components/GameBanner.vue";
import GameDock from "@/games/components/GameDock.vue";
import { buildPuzzle, CLIP_LENGTHS, GAME_ID, MAX_GUESSES, type EarshotPuzzle } from "./puzzle";
import { useClipPlayer } from "./useClipPlayer";

const session = useGameSession();
const store = useSoundtrackStore();
const { allSoundtracks, error: catalogError } = storeToRefs(store);
store.loadAll();

const puzzle = ref<EarshotPuzzle | null>(null);
const building = ref(true);
const progress = useDailyProgress(GAME_ID, session.dateKey, () => ({ guesses: [] as GuessEntry[] }));

const ytContainer = useTemplateRef<HTMLElement>("yt");
const clip = useClipPlayer(ytContainer, (index, code) =>
  session.track("clip_error", { source_index: index, code }),
);

const byId = computed(() => new Map(allSoundtracks.value.map((s) => [s.id, s])));
const rows = computed(() =>
  puzzle.value ? resolveGuesses(progress.value.guesses, puzzle.value.answer, byId.value) : [],
);
const won = computed(() => rows.value.some((r) => r.correct) || !!session.result.value?.won);
const done = computed(() => won.value || rows.value.length >= MAX_GUESSES || !!session.result.value);
const unlocked = computed(() =>
  done.value ? CLIP_LENGTHS[MAX_GUESSES - 1] : CLIP_LENGTHS[Math.min(rows.value.length, MAX_GUESSES - 1)],
);
const total = CLIP_LENGTHS[MAX_GUESSES - 1];
const nextGain = computed(() => {
  const n = rows.value.length;
  return n + 1 < MAX_GUESSES ? CLIP_LENGTHS[n + 1] - CLIP_LENGTHS[n] : 0;
});
const guessedIds = computed(() => progress.value.guesses.filter((g): g is string => !!g));
const trackTitle = computed(() => puzzle.value?.sources[clip.sourceIndex.value]?.title ?? null);
const triesLeft = computed(() => MAX_GUESSES - rows.value.filter((r) => !r.correct).length);
/** Seconds of audio unlocked when the winning guess was made. */
const solvedWith = computed(() => {
  const attempts = rows.value.length || session.result.value?.score || 1;
  return CLIP_LENGTHS[Math.min(attempts, MAX_GUESSES) - 1];
});
const slotLabels = CLIP_LENGTHS.map((s) => `${s}s`);

// The time bar: one segment per attempt, sized by the seconds it adds.
const segments = computed<Segment[]>(() =>
  CLIP_LENGTHS.map((end, i) => {
    const start = i === 0 ? 0 : CLIP_LENGTHS[i - 1];
    return {
      weight: end - start,
      label: `${end}s`,
      unlocked: end <= unlocked.value,
      current: end === unlocked.value,
      fill: Math.min(Math.max((clip.position.value - start) / (end - start), 0), 1),
    };
  }),
);

// LED visualiser columns: an idle height and an animation pattern each.
const COLUMNS = 30;
const columns = Array.from({ length: COLUMNS }, (_, i) => ({
  idle: 1 + Math.round(Math.abs(Math.sin(i * 1.3) * 2.2)),
  pattern: i % 3,
  duration: 0.55 + ((i * 7) % 5) * 0.09,
  delay: -((i * 0.137) % 1),
}));

const playing = computed(() => clip.status.value === "playing");
const loading = computed(() => clip.status.value === "loading" || clip.status.value === "buffering");
const hasPlayed = ref(false);

async function build() {
  if (puzzle.value || !allSoundtracks.value.length) return;
  building.value = true;
  puzzle.value = await buildPuzzle(allSoundtracks.value, session.dateKey);
  building.value = false;
  if (puzzle.value) clip.load(puzzle.value.sources, puzzle.value.startSeconds);
}

onMounted(build);
watch(() => allSoundtracks.value.length, build);
watch(catalogError, (e) => {
  if (e) building.value = false;
});

function finishIfOver() {
  if (session.result.value || !puzzle.value) return;
  const solved = rows.value.some((r) => r.correct);
  if (!solved && rows.value.length < MAX_GUESSES) return;
  session.complete({
    won: solved,
    score: solved ? rows.value.length : MAX_GUESSES,
    grid: guessGrid(rows.value, MAX_GUESSES, solved),
    detail: { answer_id: puzzle.value.answer.id },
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

function togglePlay() {
  if (playing.value || clip.status.value === "buffering") {
    clip.stop();
    return;
  }
  hasPlayed.value = true;
  session.start();
  clip.play(unlocked.value);
}

watch(clip.status, (s) => {
  if (s === "blocked") session.track("clip_blocked");
});
</script>

<template>
  <div class="earshot">
    <div v-if="building && !catalogError" class="state gx-pixel">
      <span class="gx-blink">Loading today's track…</span>
    </div>
    <div v-else-if="!puzzle" class="state error">
      Today's puzzle couldn't be loaded. Check your connection and refresh.
    </div>

    <template v-else>
      <!-- ── The player ─────────────────────────────────────────────────── -->
      <ArcadeScreen aria-label="Clip player" :deck-desktop-only="!done">
        <template #hud-left>
          <span class="hud-label">Clip</span>
          <span class="hud-value">
            {{ clip.position.value.toFixed(1) }}<small>s</small>
            <span class="hud-of">/ {{ unlocked }}s</span>
          </span>
        </template>
        <template #hud-right>
          <span class="hud-label">Tries</span>
          <PixelHearts :total="MAX_GUESSES" :remaining="triesLeft" />
        </template>

        <div class="viz" :class="{ live: playing }" aria-hidden="true">
          <span
            v-for="(c, i) in columns"
            :key="i"
            class="col"
            :class="`p${c.pattern}`"
            :style="{
              '--idle': `${c.idle * 10}px`,
              animationDuration: `${c.duration}s`,
              animationDelay: `${c.delay}s`,
            }"
          />
        </div>

        <SegmentBar :segments="segments" :label="`${unlocked} of ${total} seconds unlocked`" />

        <template #deck>
          <p v-if="!hasPlayed && !done && clip.status.value === 'ready'" class="press gx-pixel gx-blink">
            Press play
          </p>
          <button
            class="gx-btn play-btn"
            :disabled="clip.status.value === 'loading' || clip.status.value === 'error'"
            :aria-label="playing ? 'Stop clip' : `Play ${unlocked} second clip`"
            @click="togglePlay"
          >
            <template v-if="loading"><span class="gx-blink">Loading</span></template>
            <template v-else-if="playing">
              <svg width="12" height="12" viewBox="0 0 6 6" aria-hidden="true"><path d="M0 0h6v6H0z" fill="currentColor" /></svg>
              Stop
            </template>
            <template v-else>
              <svg width="12" height="14" viewBox="0 0 6 7" aria-hidden="true">
                <path d="M0 0h1v7H0zM1 1h2v5H1zM3 2h2v3H3zM5 3h1v1H5z" fill="currentColor" />
              </svg>
              {{ done ? `Replay ${total}s` : `Play ${unlocked}s` }}
            </template>
          </button>
          <p v-if="clip.status.value === 'error'" class="clip-note error">
            This clip won't play in your browser right now. Try refreshing.
          </p>
          <p v-else-if="clip.status.value === 'blocked'" class="clip-note">
            Your browser held the audio back — press play again.
          </p>
        </template>
      </ArcadeScreen>

      <!-- ── Guesses ────────────────────────────────────────────────────── -->
      <GuessList :rows="rows" :max="MAX_GUESSES" :slot-labels="slotLabels" />

      <!-- Desktop: under the guesses. Mobile: docked to the bottom of the
           screen, with the play button, so listening and guessing are both
           under your thumb. -->
      <GameDock v-if="!done">
        <button
          class="gx-btn dock-play gx-mobile-only"
          :class="{ attention: !hasPlayed && clip.status.value === 'ready' }"
          :disabled="clip.status.value === 'loading' || clip.status.value === 'error'"
          :aria-label="playing ? 'Stop clip' : `Play ${unlocked} second clip`"
          @click="togglePlay"
        >
          <svg v-if="playing" width="12" height="12" viewBox="0 0 6 6" aria-hidden="true"><path d="M0 0h6v6H0z" fill="currentColor" /></svg>
          <svg v-else width="12" height="14" viewBox="0 0 6 7" aria-hidden="true">
            <path d="M0 0h1v7H0zM1 1h2v5H1zM3 2h2v3H3zM5 3h1v1H5z" fill="currentColor" />
          </svg>
          <span class="dock-play-len">{{ loading ? "…" : playing ? "Stop" : `${unlocked}s` }}</span>
        </button>
        <GameGuessInput
          :soundtracks="allSoundtracks"
          :exclude-ids="guessedIds"
          placeholder="Which game is this from?"
          @select="guess"
        />
        <button class="gx-btn gx-btn--ghost skip-btn" @click="skip">
          <template v-if="nextGain">
            <span>Skip</span>
            <span class="skip-gain">+{{ nextGain }}s</span>
          </template>
          <template v-else>Give up</template>
        </button>
      </GameDock>

      <!-- ── Reveal ─────────────────────────────────────────────────────── -->
      <div v-else class="reveal">
        <GameBanner
          :tone="won ? 'win' : 'lose'"
          :title="won ? 'Stage clear!' : 'Game over'"
          :sub="won ? `You named it with ${solvedWith} second${solvedWith === 1 ? '' : 's'} of audio.` : 'Today\'s game was…'"
        />
        <AnswerCard :soundtrack="puzzle.answer" :detail="trackTitle ?? undefined" />
      </div>
    </template>

    <!-- The clip player: full-size so YouTube will play it, invisible so the
         video can't give the answer away. -->
    <div ref="yt" class="yt-host" aria-hidden="true" />
  </div>
</template>

<style scoped>
.earshot {
  position: relative;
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

.hud-value small {
  font-size: 0.55rem;
}
.hud-of {
  margin-left: 0.35rem;
  font-size: 0.55rem;
  color: var(--text-muted);
  text-shadow: none;
}

/* LED equaliser: each column is a stack of cells; the lit part grows from
   the bottom. Heights are whole cells (10px), so it moves in LED steps. */
.viz {
  position: relative;
  display: flex;
  justify-content: space-between;
  align-items: flex-end;
  gap: 3px;
  height: 100px;
  margin-bottom: 1.1rem;
}

.col {
  position: relative;
  overflow: hidden;
  flex: 1;
  height: 100%;
  background: repeating-linear-gradient(to top, #14141f 0 7px, transparent 7px 10px);
  animation-iteration-count: infinite;
  animation-timing-function: steps(1, end);
}
.col::after {
  content: "";
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  height: var(--h, var(--idle));
  background: linear-gradient(to top, #22d3ee, #a78bfa 55%, #f0abfc) bottom / 100% 100px no-repeat;
  -webkit-mask: repeating-linear-gradient(to top, #000 0 7px, transparent 7px 10px) bottom;
  mask: repeating-linear-gradient(to top, #000 0 7px, transparent 7px 10px) bottom;
  opacity: 0.45;
}
.viz.live .col::after {
  opacity: 1;
}
/* Named here, not inline: scoped styles rename keyframes, and only rules in
   this block get the new names. Only while playing — even a paused
   animation would hold its frame over the idle heights. */
.viz.live .col.p0 {
  animation-name: eq-0;
}
.viz.live .col.p1 {
  animation-name: eq-1;
}
.viz.live .col.p2 {
  animation-name: eq-2;
}
@property --h {
  syntax: "<length>";
  inherits: true;
  initial-value: 0px;
}
@keyframes eq-0 {
  0% { --h: 30px; }
  20% { --h: 80px; }
  40% { --h: 50px; }
  60% { --h: 100px; }
  80% { --h: 40px; }
  100% { --h: 70px; }
}
@keyframes eq-1 {
  0% { --h: 60px; }
  25% { --h: 20px; }
  50% { --h: 90px; }
  75% { --h: 50px; }
  100% { --h: 70px; }
}
@keyframes eq-2 {
  0% { --h: 40px; }
  30% { --h: 70px; }
  55% { --h: 30px; }
  80% { --h: 80px; }
  100% { --h: 50px; }
}
.viz:not(.live) .col {
  --h: var(--idle);
}
@media (prefers-reduced-motion: reduce) {
  .viz.live .col {
    animation: none;
    --h: 60px;
  }
}

.press {
  font-size: 0.55rem;
  color: var(--game-accent);
  filter: brightness(1.6);
}

.play-btn {
  min-width: 13rem;
  padding: 1rem 1.5rem 1.2rem;
  font-size: 0.8rem;
}

.clip-note {
  font-size: 0.82rem;
  color: var(--text-secondary);
  text-align: center;
}
.clip-note.error {
  color: #f87171;
}

.skip-btn {
  flex-shrink: 0;
}

/* Mobile dock: play | guess | skip. */
.dock-play {
  flex-shrink: 0;
  flex-direction: column;
  gap: 0.35rem;
  min-width: 3.6rem;
  padding: 0.6rem 0.6rem 0.75rem;
}
.dock-play-len {
  font-size: 0.5rem;
}
.dock-play.attention {
  animation: dock-pulse 1.4s ease-in-out infinite;
}
@keyframes dock-pulse {
  50% {
    background: color-mix(in srgb, var(--game-accent) 70%, #fff);
  }
}
@media (prefers-reduced-motion: reduce) {
  .dock-play.attention {
    animation: none;
  }
}

.reveal {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  padding: 3px;
}

.yt-host {
  position: fixed;
  left: 0;
  bottom: 0;
  width: 200px;
  height: 200px;
  opacity: 0;
  pointer-events: none;
  z-index: -1;
}

@media (max-width: 700px) {
  .earshot {
    gap: 1rem;
  }
  .viz {
    gap: 2px;
    height: 60px;
    margin-bottom: 0.7rem;
  }
  .skip-btn {
    flex-direction: column;
    gap: 0.35rem;
    min-width: 3.6rem;
    padding: 0.6rem 0.55rem 0.75rem;
    font-size: 0.5rem;
  }
}
</style>
