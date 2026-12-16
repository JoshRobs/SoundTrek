<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import { RouterLink, useRoute } from "vue-router";
import { useHead } from "@unhead/vue";
import { getGame } from "@/games/catalog";
import { addDays, dayNumber, formatDateKey, localDateKey, puzzleNumber } from "@/games/daily";
import { isStarted, scoreLabel, useGameResults } from "@/games/results";
import NotFoundView from "@/views/NotFoundView.vue";

// Every past day of one game. Signed-in only (route meta requiresAuth); each
// day opens the game page with ?date=.

const route = useRoute();
const meta = computed(() => {
  const g = getGame(String(route.params.gameId ?? ""));
  return g && g.status !== "soon" ? g : null;
});

useHead(
  computed(() => ({
    title: meta.value ? `${meta.value.name} archive | SoundTrek` : "Archive | SoundTrek",
    meta: [{ name: "robots", content: "noindex" }],
  })),
);

const today = ref<string | null>(null);
onMounted(() => (today.value = localDateKey()));

const { results } = useGameResults();

interface Day {
  dateKey: string;
  number: number;
  status: "won" | "lost" | "played" | "started" | "new";
  label: string;
}

// Newest first, yesterday back to launch, grouped by month.
const months = computed(() => {
  const g = meta.value;
  if (!g || !today.value) return [];
  const byDate = results.value[g.id] ?? {};
  const first = dayNumber(g.launchDate);
  const groups: { label: string; days: Day[] }[] = [];
  for (let n = dayNumber(today.value) - 1; n >= first; n--) {
    const dateKey = addDays(g.launchDate, n - first);
    const r = byDate[dateKey];
    let status: Day["status"] = "new";
    let label = "Play";
    if (r) {
      status = g.scoring.kind === "attempts" ? (r.won ? "won" : "lost") : r.won ? "won" : "played";
      label = `${scoreLabel(g, r)}/${g.scoring.max}`;
    } else if (isStarted(g.id, dateKey)) {
      status = "started";
      label = "Continue";
    }
    const [y, m] = dateKey.split("-").map(Number);
    const month = new Date(y, m - 1, 1).toLocaleDateString(undefined, { month: "long", year: "numeric" });
    if (groups[groups.length - 1]?.label !== month) groups.push({ label: month, days: [] });
    groups[groups.length - 1].days.push({ dateKey, number: puzzleNumber(g, dateKey), status, label });
  }
  return groups;
});

const totals = computed(() => {
  const days = months.value.flatMap((m) => m.days);
  return { all: days.length, done: days.filter((d) => d.status !== "new" && d.status !== "started").length };
});
</script>

<template>
  <div v-if="meta" class="page" :style="{ '--game-accent': meta.accent }">
    <div class="page-inner">
      <RouterLink :to="`/games/${meta.id}`" class="crumb">← Today's {{ meta.name }}</RouterLink>

      <header class="head">
        <p class="label">Archive</p>
        <h1 class="name">{{ meta.name }}</h1>
        <p v-if="today && totals.all" class="sub">
          {{ totals.done }} of {{ totals.all }} past puzzles played. Archive puzzles count toward your stats, but not
          your streak.
        </p>
      </header>

      <div v-if="!today" class="placeholder"><div class="spinner" /></div>

      <div v-else-if="!totals.all" class="empty">
        <p>No past puzzles yet — {{ meta.name }} #1 is {{ today === meta.launchDate ? "today" : formatDateKey(meta.launchDate) }}.</p>
        <RouterLink :to="`/games/${meta.id}`" class="play-today">Play today's puzzle</RouterLink>
      </div>

      <template v-else>
      <section v-for="month in months" :key="month.label" class="month">
        <h2 class="month-title">{{ month.label }}</h2>
        <ul class="days">
          <li v-for="d in month.days" :key="d.dateKey">
            <RouterLink :to="`/games/${meta.id}?date=${d.dateKey}`" class="day" :class="d.status">
              <span class="day-number">#{{ d.number }}</span>
              <span class="day-date">{{ formatDateKey(d.dateKey) }}</span>
              <span class="day-status">{{ d.label }}</span>
            </RouterLink>
          </li>
        </ul>
      </section>
      </template>
    </div>
  </div>
  <NotFoundView v-else />
</template>

<style scoped>
.page {
  flex: 1;
}

.page-inner {
  max-width: 760px;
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

.head {
  margin-bottom: 1.5rem;
}

.label {
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.1em;
  text-transform: uppercase;
  color: var(--game-accent);
}

.name {
  font-family: "Bebas Neue", sans-serif;
  font-size: clamp(2.6rem, 7vw, 3.4rem);
  font-weight: 400;
  letter-spacing: 0.04em;
  line-height: 1;
}

.sub {
  margin-top: 0.4rem;
  font-size: 0.88rem;
  color: var(--text-secondary);
}

.placeholder {
  display: flex;
  justify-content: center;
  padding: 4rem 0;
}

.empty {
  padding: 2.5rem 1.5rem;
  border-radius: 14px;
  border: 1px dashed var(--border);
  text-align: center;
  color: var(--text-secondary);
  font-size: 0.9rem;
}

.play-today {
  display: inline-block;
  margin-top: 1rem;
  padding: 0.6rem 1.1rem;
  border-radius: 10px;
  background: var(--game-accent);
  color: #fff;
  font-weight: 700;
  text-decoration: none;
}

.month + .month {
  margin-top: 1.5rem;
}

.month-title {
  font-size: 0.78rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  color: var(--text-muted);
  margin-bottom: 0.6rem;
}

.days {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(130px, 1fr));
  gap: 0.5rem;
}

.day {
  display: flex;
  flex-direction: column;
  gap: 0.1rem;
  padding: 0.7rem 0.8rem;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--surface);
  color: inherit;
  text-decoration: none;
  transition: border-color 0.15s, transform 0.15s;
}
.day:hover {
  border-color: var(--game-accent);
  transform: translateY(-1px);
}

.day-number {
  font-weight: 800;
  font-variant-numeric: tabular-nums;
}

.day-date {
  font-size: 0.76rem;
  color: var(--text-muted);
}

.day-status {
  margin-top: 0.35rem;
  font-size: 0.78rem;
  font-weight: 700;
  color: var(--game-accent);
}

.day.won {
  border-color: color-mix(in srgb, #16a34a 55%, var(--border));
}
.day.won .day-status {
  color: #4ade80;
}
.day.lost .day-status,
.day.played .day-status {
  color: var(--text-secondary);
}
.day.started .day-status {
  color: #facc15;
}
</style>
