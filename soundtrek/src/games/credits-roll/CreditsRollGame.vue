<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from "vue";
import { storeToRefs } from "pinia";
import { RouterLink } from "vue-router";
import { useSoundtrackStore } from "@/stores/soundtracks";
import type { Soundtrack } from "@/types/soundtrack";
import { useGameSession } from "@/games/session";
import { useDailyProgress } from "@/games/results";
import ArcadeScreen from "@/games/components/ArcadeScreen.vue";
import GameRow from "@/games/components/GameRow.vue";
import GameBanner from "@/games/components/GameBanner.vue";
import ConsoleBadge from "@/games/components/ConsoleBadge.vue";
import YearBadge from "@/games/components/YearBadge.vue";
import GameDock from "@/games/components/GameDock.vue";
import { toSlug } from "@/utils/slug";
import { buildPuzzle, GAME_ID, ROUNDS, type CreditsRound } from "./puzzle";

const session = useGameSession();
const store = useSoundtrackStore();
const { allSoundtracks, error: catalogError } = storeToRefs(store);
store.loadAll();

const rounds = ref<CreditsRound[]>([]);
const building = ref(true);
// answers[i] is the composer picked in round i.
const progress = useDailyProgress(GAME_ID, session.dateKey, () => ({ answers: [] as string[] }));
// The round on screen. It stays on an answered round (showing the feedback)
// until the player moves on.
const showing = ref(Math.min(progress.value.answers.length, ROUNDS));

const results = computed(() => progress.value.answers.map((a, i) => a === rounds.value[i]?.correct));
const score = computed(() =>
  results.value.length ? results.value.filter(Boolean).length : (session.result.value?.score ?? 0),
);
const round = computed(() => rounds.value[showing.value] ?? null);
const picked = computed(() => progress.value.answers[showing.value] ?? null);
const passMark = session.meta.scoring.kind === "points" ? session.meta.scoring.passMark : ROUNDS;
const KEYS = ["A", "B", "C", "D"];

const cover = (s: Soundtrack) => s.cover_image_url_hd || s.cover_image_url;

async function build() {
  if (rounds.value.length || !allSoundtracks.value.length) return;
  building.value = true;
  rounds.value = await buildPuzzle(allSoundtracks.value, session.dateKey);
  building.value = false;
  // A finished day opens on the summary.
  if (session.result.value || progress.value.answers.length >= rounds.value.length) {
    showing.value = rounds.value.length;
  }
}

onMounted(build);
watch(() => allSoundtracks.value.length, build);
watch(catalogError, (e) => {
  if (e) building.value = false;
});

function choose(name: string) {
  if (picked.value || !round.value) return;
  session.start();
  progress.value.answers.push(name);
  const correct = name === round.value.correct;
  session.track("answer", { round: showing.value + 1, correct });

  if (progress.value.answers.length === rounds.value.length && !session.result.value) {
    session.complete({
      won: score.value >= passMark,
      score: score.value,
      grid: results.value.map((r) => (r ? "🟩" : "🟥")).join(""),
      detail: { answers: progress.value.answers },
    });
  }
}

function next() {
  showing.value = Math.min(showing.value + 1, rounds.value.length);
}

function optionClass(name: string) {
  if (!picked.value || !round.value) return "";
  if (name === round.value.correct) return "right";
  if (name === picked.value) return "wrong";
  return "dim";
}

// Keyboard: A–D or 1–4 to answer, Enter or → to move on.
function onKey(e: KeyboardEvent) {
  const t = e.target as HTMLElement | null;
  if (t?.closest("input, textarea, [contenteditable]") || e.metaKey || e.ctrlKey || e.altKey) return;
  if (!round.value || showing.value >= rounds.value.length) return;
  if (picked.value) {
    if (e.key === "Enter" || e.key === "ArrowRight") {
      e.preventDefault();
      next();
    }
    return;
  }
  const k = e.key.toUpperCase();
  const index = KEYS.indexOf(k) >= 0 ? KEYS.indexOf(k) : ["1", "2", "3", "4"].indexOf(k);
  const option = round.value.options[index];
  if (option) {
    e.preventDefault();
    choose(option);
  }
}
onMounted(() => window.addEventListener("keydown", onKey));
onUnmounted(() => window.removeEventListener("keydown", onKey));
</script>

<template>
  <div class="credits">
    <div v-if="building && !catalogError" class="state gx-pixel">
      <span class="gx-blink">Rolling the credits…</span>
    </div>
    <div v-else-if="!rounds.length" class="state error">
      Today's puzzle couldn't be loaded. Check your connection and refresh.
    </div>

    <!-- ── A round ────────────────────────────────────────────────────────── -->
    <template v-else-if="round && showing < rounds.length">
    <ArcadeScreen
      :key="showing"
      :backdrop="cover(round.soundtrack)"
      class="round-screen"
      :aria-label="`Round ${showing + 1} of ${rounds.length}`"
    >
      <template #hud-left>
        <span class="hud-label">Round</span>
        <span class="hud-value">{{ showing + 1 }}<span class="hud-of">/{{ rounds.length }}</span></span>
      </template>
      <template #hud-right>
        <span class="hud-label">Score</span>
        <span class="pips" role="img" :aria-label="`${results.filter(Boolean).length} correct so far`">
          <span
            v-for="(_, i) in rounds"
            :key="i"
            class="pip"
            :class="{ right: results[i] === true, wrong: results[i] === false, current: i === showing && !picked }"
          />
        </span>
      </template>

      <div class="round">
        <img v-if="cover(round.soundtrack)" class="cover" :src="cover(round.soundtrack)!" :alt="`${round.soundtrack.game_title} cover art`" />
        <div class="round-info">
          <h2 class="game-title">{{ round.soundtrack.game_title }}</h2>
          <div class="badges">
            <ConsoleBadge :console="round.soundtrack.console" />
            <YearBadge :year="round.soundtrack.release_year" />
          </div>
          <p class="prompt gx-pixel">Who composed the music?</p>
        </div>
      </div>

      <template #deck>
        <div class="options" role="group" aria-label="Composers">
          <button
            v-for="(name, i) in round.options"
            :key="name"
            class="option"
            :class="optionClass(name)"
            :disabled="!!picked"
            :aria-keyshortcuts="KEYS[i]"
            @click="choose(name)"
          >
            <span class="key gx-pixel" aria-hidden="true">{{ KEYS[i] }}</span>
            <span class="name">{{ name }}</span>
          </button>
        </div>

        <div v-if="picked" class="feedback gx-desktop-only" aria-live="polite">
          <p class="verdict">
            <span class="verdict-word gx-pixel" :class="picked === round.correct ? 'ok' : 'miss'">
              {{ picked === round.correct ? "Correct!" : "Miss!" }}
            </span>
            <span v-if="picked !== round.correct" class="verdict-detail">
              It was <strong>{{ round.correct }}</strong>.
            </span>
          </p>
          <button class="gx-btn next-btn" @click="next">
            {{ showing + 1 < rounds.length ? "Next game" : "Results" }}
            <svg width="8" height="12" viewBox="0 0 4 6" aria-hidden="true">
              <path d="M0 0h1v6H0zM1 1h1v4H1zM2 2h1v2H2z" fill="currentColor" />
            </svg>
          </button>
        </div>
        <p v-else class="hint">Press <kbd>A</kbd>–<kbd>D</kbd> to answer</p>
      </template>
    </ArcadeScreen>

    <!-- Mobile: once answered, the verdict and Next are docked to the bottom
         of the screen, so moving on never needs a scroll. -->
    <GameDock v-if="picked" class="gx-mobile-only">
      <div class="feedback dock-feedback" aria-live="polite">
        <p class="verdict">
          <span class="verdict-word gx-pixel" :class="picked === round.correct ? 'ok' : 'miss'">
            {{ picked === round.correct ? "Correct!" : "Miss!" }}
          </span>
          <span v-if="picked !== round.correct" class="verdict-detail">
            It was <strong>{{ round.correct }}</strong>.
          </span>
        </p>
        <button class="gx-btn next-btn" @click="next">
          {{ showing + 1 < rounds.length ? "Next game" : "Results" }}
          <svg width="8" height="12" viewBox="0 0 4 6" aria-hidden="true">
            <path d="M0 0h1v6H0zM1 1h1v4H1zM2 2h1v2H2z" fill="currentColor" />
          </svg>
        </button>
      </div>
    </GameDock>
    </template>

    <!-- ── Summary ────────────────────────────────────────────────────────── -->
    <template v-else>
      <GameBanner
        :tone="score === rounds.length ? 'perfect' : score >= passMark ? 'win' : 'lose'"
        :title="score === rounds.length ? 'Perfect!' : score >= passMark ? 'Stage clear!' : 'Game over'"
        :sub="`You named ${score} of ${rounds.length} composers.`"
      />
      <ol class="summary">
        <GameRow
          v-for="(r, i) in rounds"
          :key="r.soundtrack.id"
          :state="results[i] === undefined ? 'neutral' : results[i] ? 'correct' : 'wrong'"
          :label="String(i + 1)"
          :cover="cover(r.soundtrack)"
          :verdict="results[i] === undefined ? undefined : results[i] ? 'CLEAR' : 'MISS'"
        >
          <RouterLink :to="`/soundtrack/${r.soundtrack.slug ?? r.soundtrack.id}`" class="row-title title-link">
            {{ r.soundtrack.game_title }}
          </RouterLink>
          <div class="row-hints">
            <span class="credit">
              <span class="credit-label">Music</span>
              <RouterLink :to="`/composer/${toSlug(r.correct)}`" class="credit-name">{{ r.correct }}</RouterLink>
            </span>
            <span v-if="progress.answers[i] && progress.answers[i] !== r.correct" class="said">
              You said {{ progress.answers[i] }}
            </span>
          </div>
        </GameRow>
      </ol>
    </template>
  </div>
</template>

<style scoped>
.credits {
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

/* ── HUD ─────────────────────────────────────────────────────────────────── */
.hud-of {
  font-size: 0.55rem;
  color: var(--text-muted);
  text-shadow: none;
}

.pips {
  display: flex;
  gap: 5px;
}
.pip {
  width: 14px;
  height: 14px;
  background: #1a1a26;
  box-shadow: inset 0 0 0 1px #2a2a3a;
}
.pip.current {
  box-shadow: inset 0 0 0 2px var(--game-accent);
  filter: brightness(1.6);
}
.pip.right {
  background: #22c55e;
  box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.3);
}
.pip.wrong {
  background: #dc2626;
  box-shadow: inset 0 -3px 0 rgba(0, 0, 0, 0.3);
}

/* ── Round ───────────────────────────────────────────────────────────────── */
.round {
  position: relative;
  display: flex;
  gap: 1.4rem;
  align-items: center;
  padding: 0.25rem 0.25rem 0.5rem;
}

.cover {
  width: 120px;
  aspect-ratio: 3 / 4;
  object-fit: cover;
  flex-shrink: 0;
  box-shadow:
    0 0 0 3px #000,
    7px 7px 0 0 #000;
}

.round-info {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
}

.game-title {
  font-family: "Bebas Neue", sans-serif;
  font-size: 2.3rem;
  font-weight: 400;
  letter-spacing: 0.03em;
  line-height: 1;
  color: #fff;
  text-shadow: 3px 3px 0 #000;
}

.badges {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.prompt {
  margin-top: 0.3rem;
  font-size: 0.6rem;
  text-transform: uppercase;
  color: var(--game-accent);
  filter: brightness(1.5);
}

/* ── Options: quiz-show buttons with a key cap ───────────────────────────── */
.options {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
  width: 100%;
  padding: 3px;
}

.option {
  --gx-t: 3px;
  --frame: #2a2a3a;
  display: flex;
  align-items: center;
  gap: 0.8rem;
  min-height: 3.4rem;
  padding: 0.55rem 0.9rem 0.55rem 0.55rem;
  border: none;
  background: #12121b;
  color: var(--text-primary);
  text-align: left;
  cursor: pointer;
  box-shadow:
    inset 0 -4px 0 0 rgba(0, 0, 0, 0.35),
    0 -3px 0 0 var(--frame),
    0 3px 0 0 var(--frame),
    -3px 0 0 0 var(--frame),
    3px 0 0 0 var(--frame);
  transition: transform 0.06s, background-color 0.15s, opacity 0.2s;
}
.option:hover:not(:disabled) {
  --frame: var(--game-accent);
  background: color-mix(in srgb, var(--game-accent) 14%, #12121b);
}
.option:active:not(:disabled) {
  transform: translateY(2px);
}
.option:focus-visible {
  outline: 2px solid #fff;
  outline-offset: 5px;
}
.option:disabled {
  cursor: default;
}
.option.right {
  --frame: #22c55e;
  background: color-mix(in srgb, #22c55e 22%, #0b0b12);
}
.option.wrong {
  --frame: #dc2626;
  background: color-mix(in srgb, #dc2626 18%, #0b0b12);
}
.option.dim {
  opacity: 0.4;
}

.key {
  flex-shrink: 0;
  display: grid;
  place-items: center;
  width: 2.1rem;
  height: 2.1rem;
  font-size: 0.65rem;
  background: var(--game-accent);
  color: #fff;
  box-shadow: inset 0 -3px 0 0 rgba(0, 0, 0, 0.35);
}
.right .key {
  background: #16a34a;
}
.wrong .key {
  background: #b91c1c;
}

.name {
  font-weight: 700;
  font-size: 0.98rem;
  line-height: 1.25;
}

.feedback {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  width: 100%;
  padding: 0.35rem 3px 0;
}

.verdict {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 0.75rem;
}

.verdict-word {
  font-size: 0.8rem;
  text-transform: uppercase;
  text-shadow: 2px 2px 0 #000;
}
.verdict-word.ok {
  color: #4ade80;
}
.verdict-word.miss {
  color: #f87171;
}

.verdict-detail {
  font-size: 0.92rem;
  color: var(--text-secondary);
}
.verdict-detail strong {
  color: var(--text-primary);
}

.next-btn {
  flex-shrink: 0;
}

.hint {
  font-size: 0.8rem;
  color: var(--text-muted);
}
.hint kbd {
  padding: 0.1rem 0.35rem;
  font: 400 0.55rem/1 "Press Start 2P", monospace;
  background: #1a1a26;
  box-shadow: inset 0 -2px 0 rgba(0, 0, 0, 0.5), 0 0 0 1px #2a2a3a;
  color: var(--text-secondary);
}

/* ── Summary ─────────────────────────────────────────────────────────────── */
.summary {
  list-style: none;
  margin: 0;
  padding: 3px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.title-link {
  text-decoration: none;
}
.title-link:hover {
  text-decoration: underline;
}

.credit {
  display: inline-flex;
  align-items: baseline;
  gap: 0.5rem;
  font-size: 0.9rem;
}
.credit-label {
  font: 400 0.5rem/1 "Press Start 2P", monospace;
  text-transform: uppercase;
  color: var(--game-accent);
  filter: brightness(1.5);
}
.credit-name {
  color: var(--text-primary);
  font-weight: 600;
  text-decoration: none;
}
.credit-name:hover {
  text-decoration: underline;
}

/* Names stay in the body font — long ones in pixel type wrap into the verdict. */
.said {
  font-size: 0.82rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

/* Mobile: the screen fills the phone, so the answers sit at the bottom under
   the thumb; everything tightens to fit one screen. */
@media (max-width: 700px) {
  .round-screen {
    flex: 1;
  }
  /* The round stacks and centres in the space above the answers. */
  .round-screen :deep(.screen) {
    display: flex;
    flex-direction: column;
  }
  .round {
    flex: 1;
    flex-direction: column;
    justify-content: center;
    gap: 1rem;
    padding: 0.25rem 0 0.5rem;
    text-align: center;
  }
  .cover {
    width: min(132px, 36vw);
    box-shadow:
      0 0 0 3px #000,
      6px 6px 0 0 #000;
  }
  .round-info {
    align-items: center;
    gap: 0.55rem;
  }
  .badges {
    justify-content: center;
  }
  .game-title {
    font-size: 1.55rem;
  }
  .prompt {
    font-size: 0.5rem;
  }
  .options {
    gap: 12px;
  }
  .option {
    min-height: 3.1rem;
    gap: 0.55rem;
    padding: 0.45rem 0.55rem 0.5rem 0.45rem;
  }
  .key {
    width: 1.65rem;
    height: 1.65rem;
    font-size: 0.55rem;
  }
  .name {
    font-size: 0.84rem;
  }
  .feedback {
    flex-direction: column;
    align-items: stretch;
    gap: 0.7rem;
  }
  .dock-feedback {
    padding: 0;
  }
  .next-btn {
    width: 100%;
  }
  .hint {
    display: none;
  }
}

/* Short phones: a smaller round leaves room for the docked Next button. */
@media (max-width: 700px) and (max-height: 740px) {
  .round {
    gap: 0.6rem;
    padding: 0;
  }
  .cover {
    width: min(80px, 24vw);
  }
  .round-info {
    gap: 0.4rem;
  }
  .game-title {
    font-size: 1.3rem;
  }
  .option {
    min-height: 2.8rem;
  }
}
</style>
