<script setup lang="ts">
import { isCloseMiss, type ResolvedGuess } from "@/games/puzzles";
import GameRow from "./GameRow.vue";
import ConsoleBadge from "./ConsoleBadge.vue";
import YearBadge from "./YearBadge.vue";

// The guess slots of a guess-the-game puzzle (Earshot, Low Res). Each guess
// shows the guessed game's cover with its console and year, and how it
// compares to the answer.
const props = defineProps<{
  rows: ResolvedGuess[];
  max: number;
  /** A label per slot (e.g. the clip length heard); defaults to 1…max. */
  slotLabels?: string[];
}>();

function state(r: ResolvedGuess | undefined) {
  if (!r) return "empty";
  if (r.correct) return "correct";
  if (r.kind === "skip") return "skip";
  return r.hints && isCloseMiss(r.hints) ? "close" : "wrong";
}

const VERDICT: Record<string, string | undefined> = { correct: "CLEAR", close: "CLOSE", wrong: "MISS" };

function cover(r: ResolvedGuess | undefined) {
  const s = r?.soundtrack;
  return s ? s.cover_image_url_hd || s.cover_image_url : null;
}

const label = (i: number) => props.slotLabels?.[i] ?? String(i + 1);
</script>

<template>
  <ol class="guess-list" aria-label="Your guesses">
    <GameRow
      v-for="(_, i) in max"
      :key="i"
      :state="state(rows[i])"
      :label="label(i)"
      :cover="cover(rows[i])"
      :verdict="VERDICT[state(rows[i])]"
    >
      <span v-if="!rows[i]" class="row-muted placeholder" aria-label="Not guessed yet">? ? ?</span>

      <span v-else-if="rows[i].kind === 'skip'" class="row-muted">
        <svg width="14" height="10" viewBox="0 0 7 5" aria-hidden="true">
          <path d="M0 0h1v5H0zM1 1h1v3H1zM2 2h1v1H2zM3 0h1v5H3zM4 1h1v3H4zM5 2h1v1H5z" fill="currentColor" />
        </svg>
        SKIPPED
      </span>

      <template v-else>
        <span class="row-title">{{ rows[i].soundtrack?.game_title ?? "Unknown game" }}</span>
        <div class="row-hints">
          <ConsoleBadge
            :console="rows[i].soundtrack?.console"
            :state="rows[i].correct ? 'plain' : rows[i].hints?.console ? 'hit' : 'miss'"
            size="sm"
          />
          <YearBadge
            :year="rows[i].soundtrack?.release_year"
            :direction="rows[i].correct ? 'match' : rows[i].hints?.year"
            :close="rows[i].hints?.yearClose"
            size="sm"
          />
          <template v-if="rows[i].hints">
            <span
              class="row-chip"
              :class="{ hit: rows[i].hints!.composer }"
              :title="rows[i].hints!.composer ? 'Shares a composer with the answer' : 'No composer in common'"
            >
              <svg class="chip-icon" width="10" height="10" viewBox="0 0 5 5" aria-hidden="true">
                <path d="M2 0h3v1H2zM2 1h1v4H2zM4 1h1v1H4zM0 3h2v2H0z" fill="currentColor" />
              </svg>
              <span class="chip-text">Composer</span>
            </span>
            <span
              class="row-chip"
              :class="{ hit: rows[i].hints!.studio }"
              :title="rows[i].hints!.studio ? 'Same studio as the answer' : 'Different studio'"
            >
              <svg class="chip-icon" width="10" height="10" viewBox="0 0 5 5" aria-hidden="true">
                <path d="M2 0h1v1H2zM1 1h3v1H1zM0 2h5v1H0zM0 3h1v1H0zM2 3h1v1H2zM4 3h1v1H4zM0 4h5v1H0z" fill="currentColor" />
              </svg>
              <span class="chip-text">Studio</span>
            </span>
          </template>
        </div>
      </template>
    </GameRow>
  </ol>
</template>

<style scoped>
.guess-list {
  list-style: none;
  margin: 0;
  padding: 3px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.placeholder {
  color: #2a2a3a;
  letter-spacing: 0.4em;
}

.row-chip {
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
}

/* Mobile: empty slots are thin (they still show what each try unlocks), and
   the match chips shrink to their icons. */
@media (max-width: 700px) {
  .guess-list {
    gap: 10px;
  }
  .guess-list > .empty {
    min-height: 32px;
    padding-top: 0;
    padding-bottom: 0;
  }
  .chip-text {
    display: none;
  }
  .row-chip {
    padding-left: 0.4rem;
    padding-right: 0.4rem;
  }
}
</style>
