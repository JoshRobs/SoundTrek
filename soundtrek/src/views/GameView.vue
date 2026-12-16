<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, useTemplateRef, watch } from "vue";
import { useRoute, RouterLink } from "vue-router";
import { useHead } from "@unhead/vue";
import { getGame } from "@/games/catalog";
import { formatDateKey, localDateKey, puzzleNumber } from "@/games/daily";
import { trackGameEvent } from "@/games/analytics";
import { computeStats, useGameResults } from "@/games/results";
import { useAuth } from "@/composables/useAuth";
import GameStage from "@/games/components/GameStage.vue";
import GameModal from "@/games/components/GameModal.vue";
import GameStats from "@/games/components/GameStats.vue";
import NotFoundView from "@/views/NotFoundView.vue";
import "@/games/games.css";

const route = useRoute();
const meta = computed(() => {
  const g = getGame(String(route.params.gameId ?? ""));
  return g && g.status !== "soon" ? g : null;
});

const SITE = "https://soundtrek.app";
useHead(
  computed(() => {
    const g = meta.value;
    if (!g) return {};
    const title = `${g.name} — Daily Video Game Music Puzzle | SoundTrek`;
    return {
      title,
      meta: [
        { name: "description", content: g.description },
        { property: "og:title", content: `${g.name} · SoundTrek Daily Games` },
        { property: "og:description", content: g.tagline },
        { property: "og:url", content: `${SITE}/games/${g.id}` },
      ],
    };
  }),
);

// The date is the player's own, so the game is client-only: prerendered HTML
// carries the page chrome and rules, and the puzzle mounts in the browser.
const today = ref<string | null>(null);
const showRules = ref(false);
const showStats = ref(false);
const SEEN_KEY = "soundtrek:games:seen";

// ?date=YYYY-MM-DD opens a past day from the archive — signed-in players only.
// Today's date (or a future one) just means today.
const { user, authLoading } = useAuth();
const requested = computed(() => {
  const d = route.query.date;
  return typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
});
const isArchive = computed(() => !!today.value && !!requested.value && requested.value < today.value);
const beforeLaunch = computed(() => isArchive.value && !!meta.value && requested.value! < meta.value.launchDate);
const locked = computed(() => isArchive.value && !authLoading.value && !user.value);
const dateKey = computed(() => (today.value ? (isArchive.value ? requested.value : today.value) : null));
// What's ready to play: a date, and for an archive day a signed-in player.
const playable = computed(
  () => !!dateKey.value && !beforeLaunch.value && (!isArchive.value || (!authLoading.value && !!user.value)),
);

const { results } = useGameResults();
const stats = computed(() =>
  meta.value && today.value ? computeStats(meta.value, results.value[meta.value.id], today.value) : null,
);
const number = computed(() => (meta.value && dateKey.value ? puzzleNumber(meta.value, dateKey.value) : null));
const archivePath = computed(() => `/games/${meta.value?.id}/archive`);
const loginPath = computed(() => `/login?redirect=${encodeURIComponent(route.fullPath)}`);

// One view per day shown (including after midnight rolls over).
watch(
  [playable, dateKey],
  ([ok, d]) => {
    if (ok && d && meta.value) trackGameEvent(meta.value.id, "view", d, isArchive.value ? { archive: true } : {});
  },
);
watch(locked, (l) => {
  if (l && meta.value) trackGameEvent(meta.value.id, "archive_locked", requested.value);
});

onMounted(() => {
  const g = meta.value;
  if (!g) return;
  today.value = localDateKey();

  // First visit to this game: open the rules.
  try {
    const seen = new Set<string>(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]"));
    if (!seen.has(g.id)) {
      showRules.value = true;
      seen.add(g.id);
      localStorage.setItem(SEEN_KEY, JSON.stringify([...seen]));
    }
  } catch {
    /* storage unavailable — skip the auto-open */
  }
});

function openRules() {
  showRules.value = true;
  if (meta.value) trackGameEvent(meta.value.id, "how_to_play", dateKey.value);
}

// Mobile: the game gets exactly the screen below the header — measured,
// because what's above it (site header, archive bar) and below it (the mini
// player) vary. GameStage reads it as --stage-min.
const pageEl = useTemplateRef<HTMLElement>("pageEl");
const stageMin = ref<number | null>(null);
function measureStage() {
  const main = document.getElementById("app-main");
  const stage = pageEl.value?.querySelector<HTMLElement>(".stage");
  if (!main || !stage) return;
  const padBottom = parseFloat(getComputedStyle(main).paddingBottom) || 0;
  // The page's own bottom padding sits under the game too.
  const inner = pageEl.value?.querySelector<HTMLElement>(".page-inner");
  const innerBottom = inner ? parseFloat(getComputedStyle(inner).paddingBottom) || 0 : 0;
  const top = stage.getBoundingClientRect().top - main.getBoundingClientRect().top + main.scrollTop;
  stageMin.value = Math.max(0, Math.floor(main.clientHeight - padBottom - innerBottom - top));
}
let resizeObserver: ResizeObserver | null = null;
onMounted(() => {
  resizeObserver = new ResizeObserver(() => measureStage());
  const main = document.getElementById("app-main");
  if (main) resizeObserver.observe(main);
  const header = pageEl.value?.querySelector(".game-header");
  if (header) resizeObserver.observe(header);
});
onUnmounted(() => resizeObserver?.disconnect());
watch([playable, isArchive, dateKey], () => nextTick(measureStage), { flush: "post" });

function newDay() {
  today.value = localDateKey();
}
</script>

<template>
  <div
    v-if="meta"
    ref="pageEl"
    class="page"
    :style="{ '--game-accent': meta.accent, '--stage-min': stageMin ? `${stageMin}px` : undefined }"
  >
    <div class="page-inner">
      <RouterLink to="/games" class="crumb">← All daily games</RouterLink>

      <!-- Mobile: [← ?]  TITLE  [calendar stats], symmetric. Desktop: title on
           the left, all three buttons on the right (.lead dissolves and help
           is ordered in with the others). -->
      <header class="game-header">
        <div class="lead">
          <RouterLink to="/games" class="back" aria-label="All daily games">
            <svg width="12" height="16" viewBox="0 0 6 8" aria-hidden="true">
              <path d="M3 0h1v1H3zM2 1h1v1H2zM1 2h1v1H1zM0 3h1v2H0zM1 5h1v1H1zM2 6h1v1H2zM3 7h1v1H3z" fill="currentColor" />
            </svg>
          </RouterLink>
          <button class="icon-btn help-btn" aria-label="How to play" title="How to play" @click="openRules">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <circle cx="12" cy="12" r="10" /><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" /><line x1="12" y1="17" x2="12.01" y2="17" />
            </svg>
          </button>
        </div>
        <div class="titles">
          <p class="label">
            <span v-if="isArchive" class="archive-pill">Archive</span>
            <template v-if="dateKey">
              <template v-if="isArchive"> · </template>
              <span v-if="number && number > 0">#{{ number }} · </span>{{ formatDateKey(dateKey) }}
            </template>
          </p>
          <h1 class="name">{{ meta.name }}</h1>
          <p class="tagline">{{ meta.tagline }}</p>
        </div>
        <div class="actions">
          <RouterLink :to="archivePath" class="icon-btn" aria-label="Past puzzles" title="Past puzzles">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="3" y="4" width="18" height="18" rx="2" /><line x1="16" y1="2" x2="16" y2="6" /><line x1="8" y1="2" x2="8" y2="6" /><line x1="3" y1="10" x2="21" y2="10" />
            </svg>
          </RouterLink>
          <button class="icon-btn" aria-label="Your stats" title="Your stats" :disabled="!stats" @click="showStats = true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <line x1="18" y1="20" x2="18" y2="10" /><line x1="12" y1="20" x2="12" y2="4" /><line x1="6" y1="20" x2="6" y2="14" />
            </svg>
          </button>
        </div>
      </header>

      <div v-if="isArchive" class="archive-bar">
        Playing a past puzzle.
        <RouterLink :to="`/games/${meta.id}`">Today's puzzle →</RouterLink>
      </div>

      <div v-if="locked" class="gate">
        <p class="gate-title">Past puzzles are for signed-in players</p>
        <p class="gate-body">
          Sign in to play {{ meta.name }} #{{ number }} and every other day you missed. Today's puzzle is free to
          play.
        </p>
        <div class="gate-actions">
          <RouterLink :to="loginPath" class="gate-btn primary">Sign in</RouterLink>
          <RouterLink :to="`/games/${meta.id}`" class="gate-btn">Play today's puzzle</RouterLink>
        </div>
      </div>
      <div v-else-if="beforeLaunch" class="gate">
        <p class="gate-title">No puzzle that day</p>
        <p class="gate-body">{{ meta.name }} started on {{ formatDateKey(meta.launchDate) }}.</p>
        <div class="gate-actions">
          <RouterLink :to="archivePath" class="gate-btn">Browse the archive</RouterLink>
        </div>
      </div>
      <GameStage
        v-else-if="playable && dateKey"
        :key="dateKey"
        :meta="meta"
        :date-key="dateKey"
        :archive="isArchive"
        @new-day="newDay"
      />
      <div v-else class="placeholder">
        <div class="spinner" />
      </div>

      <section class="about">
        <h2>How to play {{ meta.name }}</h2>
        <p>{{ meta.description }}</p>
        <ol>
          <li v-for="rule in meta.rules" :key="rule">{{ rule }}</li>
        </ol>
        <p class="fine">
          A new puzzle every day at midnight, your time. Every answer is a soundtrack on SoundTrek. Signed-in
          players can catch up on past days in the archive.
        </p>
      </section>
    </div>

    <GameModal v-if="showRules" :title="`How to play ${meta.name}`" @close="showRules = false">
      <ol class="rules">
        <li v-for="rule in meta.rules" :key="rule">{{ rule }}</li>
      </ol>
      <button class="start-btn" @click="showRules = false">Let's play</button>
    </GameModal>

    <GameModal v-if="showStats && stats" :title="`${meta.name} stats`" @close="showStats = false">
      <GameStats :meta="meta" :stats="stats" :highlight="null" />
    </GameModal>
  </div>
  <NotFoundView v-else />
</template>

<style scoped>
.page {
  flex: 1;
}

.page-inner {
  max-width: 640px;
  width: 100%;
  margin: 0 auto;
  padding: 1.25rem 1.25rem 4rem;
}

.crumb {
  display: inline-block;
  font-size: 0.82rem;
  color: var(--text-muted);
  text-decoration: none;
  margin-bottom: 1rem;
}
.crumb:hover {
  color: var(--text-primary);
}

.game-header {
  display: flex;
  align-items: flex-start;
  gap: 0.4rem;
  margin-bottom: 1.5rem;
}

/* Desktop: the lead group dissolves; help sits with the other buttons. */
.lead {
  display: contents;
}
.titles {
  order: 1;
  flex: 1;
  min-width: 0;
  margin-right: 0.6rem;
}
.help-btn {
  order: 2;
}
.actions {
  order: 3;
}

.label {
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--game-accent);
  min-height: 1.2em;
}

.name {
  font-family: "Bebas Neue", sans-serif;
  font-size: clamp(2.8rem, 8vw, 3.8rem);
  font-weight: 400;
  letter-spacing: 0.04em;
  line-height: 1;
}

.tagline {
  margin-top: 0.35rem;
  font-size: 0.95rem;
  color: var(--text-secondary);
}

.actions {
  display: flex;
  gap: 0.4rem;
  flex-shrink: 0;
}

.icon-btn {
  width: 40px;
  height: 40px;
  border-radius: 0;
  border: none;
  box-shadow:
    0 -2px 0 0 var(--border),
    0 2px 0 0 var(--border),
    -2px 0 0 0 var(--border),
    2px 0 0 0 var(--border);
  background: var(--surface);
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  text-decoration: none;
  transition: color 0.15s, border-color 0.15s;
}
.icon-btn:hover:not(:disabled) {
  color: var(--text-primary);
  box-shadow:
    0 -2px 0 0 var(--game-accent),
    0 2px 0 0 var(--game-accent),
    -2px 0 0 0 var(--game-accent),
    2px 0 0 0 var(--game-accent);
}
.icon-btn:disabled {
  opacity: 0.4;
  cursor: default;
}

.archive-pill {
  padding: 0.1rem 0.45rem;
  border-radius: 4px;
  background: var(--game-accent);
  color: #fff;
}

.archive-bar {
  display: flex;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 1rem;
  padding: 0.6rem 0.9rem;
  border-radius: 10px;
  border: 1px dashed var(--border);
  font-size: 0.84rem;
  color: var(--text-secondary);
}
.archive-bar a {
  color: var(--text-primary);
  font-weight: 600;
  text-decoration: none;
}

.gate {
  padding: 2rem 1.5rem;
  border-radius: 14px;
  border: 1px solid var(--border);
  background: var(--surface);
  text-align: center;
}

.gate-title {
  font-family: "Bebas Neue", sans-serif;
  font-size: 1.8rem;
  letter-spacing: 0.03em;
  line-height: 1.1;
}

.gate-body {
  margin: 0.5rem auto 1.25rem;
  max-width: 40ch;
  font-size: 0.9rem;
  color: var(--text-secondary);
}

.gate-actions {
  display: flex;
  justify-content: center;
  flex-wrap: wrap;
  gap: 0.5rem;
}

.gate-btn {
  padding: 0.65rem 1.1rem;
  border-radius: 10px;
  border: 1px solid var(--border);
  color: var(--text-secondary);
  font-weight: 700;
  font-size: 0.88rem;
  text-decoration: none;
}
.gate-btn:hover {
  color: var(--text-primary);
}
.gate-btn.primary {
  border-color: transparent;
  background: var(--game-accent);
  color: #fff;
}

/* ── Mobile: one compact bar instead of the big title block ─────────────── */
.back {
  display: none;
}

@media (max-width: 700px) {
  .page-inner {
    /* Nothing below the game on mobile: the dock sits flush with the bottom. */
    padding: 0.6rem 0.75rem 0;
  }
  .crumb {
    display: none;
  }
  .game-header {
    align-items: center;
    gap: 0.6rem;
    margin-bottom: 0.7rem;
  }
  .lead {
    display: flex;
    gap: 0.45rem;
    order: 0;
    flex-shrink: 0;
  }
  .help-btn {
    order: 0;
  }
  .actions {
    order: 2;
  }
  .back {
    display: grid;
    place-items: center;
    flex-shrink: 0;
    width: 34px;
    height: 34px;
    color: var(--text-secondary);
    background: var(--surface);
    box-shadow:
      0 -2px 0 0 var(--border),
      0 2px 0 0 var(--border),
      -2px 0 0 0 var(--border),
      2px 0 0 0 var(--border);
  }
  .titles {
    flex: 1;
    min-width: 0;
    margin-right: 0;
    display: flex;
    flex-direction: column-reverse;
    align-items: center;
    text-align: center;
  }
  .name {
    max-width: 100%;
    font-size: clamp(1.35rem, 7vw, 1.9rem);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .label {
    max-width: 100%;
    min-height: 0;
    font-size: 0.6rem;
    letter-spacing: 0.08em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tagline {
    display: none;
  }
  .actions {
    gap: 0.45rem;
  }
  .icon-btn {
    width: 34px;
    height: 34px;
  }
  .archive-bar {
    margin-bottom: 0.6rem;
    padding: 0.4rem 0.7rem;
    font-size: 0.78rem;
  }
  /* The game is the whole screen on mobile; the rules are a tap away (the ?
     button, and they open on a first visit). Still in the HTML for search. */
  .about {
    display: none;
  }
}

.placeholder {
  display: flex;
  justify-content: center;
  padding: 4rem 0;
}

.about {
  margin-top: 3rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--border);
  font-size: 0.88rem;
  color: var(--text-secondary);
}

.about h2 {
  font-size: 1rem;
  color: var(--text-primary);
  margin-bottom: 0.5rem;
}

.about ol {
  margin: 0.75rem 0;
  padding-left: 1.25rem;
}

.about li + li {
  margin-top: 0.3rem;
}

.fine {
  font-size: 0.8rem;
  color: var(--text-muted);
}

.rules {
  margin: 0 0 1.25rem;
  padding-left: 1.25rem;
  color: var(--text-secondary);
  font-size: 0.92rem;
}
.rules li + li {
  margin-top: 0.5rem;
}

.start-btn {
  width: 100%;
  padding: 0.75rem;
  border-radius: 10px;
  border: none;
  background: var(--game-accent);
  color: #fff;
  font-weight: 700;
  font-size: 0.95rem;
  cursor: pointer;
}
.start-btn:hover {
  filter: brightness(1.1);
}
</style>
