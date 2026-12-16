<script setup lang="ts">
import { computed, onMounted, ref, watch } from "vue";
import { storeToRefs } from "pinia";
import { supabase } from "@/lib/supabase";
import { useSoundtrackStore } from "@/stores/soundtracks";
import type { Soundtrack } from "@/types/soundtrack";
import { GAMES, type GameMeta } from "@/games/catalog";
import { GAME_MODULES } from "@/games/registry";
import { addDays, formatDateKey, localDateKey, puzzleNumber } from "@/games/daily";
import GameGuessInput from "@/games/components/GameGuessInput.vue";

// Daily games: per-game analytics (migration 021's admin_game_* functions,
// built on the game_events table) and the upcoming puzzle schedule, where a
// generated puzzle can be replaced by a hand-picked one (daily_puzzles).

const { allSoundtracks } = storeToRefs(useSoundtrackStore());
const today = localDateKey();

// ── Summary ──────────────────────────────────────────────────────────────────
interface SummaryRow {
  game_id: string;
  views: number;
  visitors: number;
  starters: number;
  completers: number;
  winners: number;
  avg_score: number | null;
  shares: number;
  signed_in: number;
  returning_players: number;
  answer_plays: number;
  answer_opens: number;
}

const RANGES = [
  { label: "Today", days: 1 },
  { label: "7 days", days: 7 },
  { label: "30 days", days: 30 },
  { label: "90 days", days: 90 },
];
const rangeDays = ref(7);
const from = computed(() => addDays(today, -(rangeDays.value - 1)));
const summary = ref<SummaryRow[]>([]);
const summaryError = ref<string | null>(null);
const loadingSummary = ref(false);

async function loadSummary() {
  loadingSummary.value = true;
  summaryError.value = null;
  const { data, error } = await supabase.rpc("admin_game_summary", { p_from: from.value, p_to: today });
  loadingSummary.value = false;
  if (error) {
    summaryError.value = error.message;
    summary.value = [];
    return;
  }
  summary.value = (data ?? []) as SummaryRow[];
}

const rows = computed(() =>
  GAMES.map((meta) => ({ meta, s: summary.value.find((r) => r.game_id === meta.id) ?? null })),
);

const pct = (num: number | undefined, den: number | undefined) =>
  !den ? "—" : `${Math.round(((num ?? 0) / den) * 100)}%`;
const n = (v: number | null | undefined) => (v === null || v === undefined ? "—" : Number(v).toLocaleString());

// ── Selected game: daily breakdown + schedule ────────────────────────────────
const selectedId = ref(GAMES[0].id);
const selected = computed<GameMeta>(() => GAMES.find((g) => g.id === selectedId.value) ?? GAMES[0]);

interface DailyRow {
  day: string;
  visitors: number;
  starters: number;
  completers: number;
  winners: number;
  avg_score: number | null;
  shares: number;
}
const daily = ref<DailyRow[]>([]);

async function loadDaily() {
  const { data, error } = await supabase.rpc("admin_game_daily", {
    p_game_id: selectedId.value,
    p_from: from.value,
    p_to: today,
  });
  daily.value = error ? [] : ((data ?? []) as DailyRow[]);
}

interface Override {
  puzzle_date: string;
  payload: Record<string, unknown>;
  note: string | null;
}
const SCHEDULE_DAYS = 14;
const overrides = ref<Map<string, Override>>(new Map());
const scheduleError = ref<string | null>(null);

async function loadOverrides() {
  const { data, error } = await supabase
    .from("daily_puzzles")
    .select("puzzle_date, payload, note")
    .eq("game_id", selectedId.value)
    .gte("puzzle_date", addDays(today, -1))
    .lte("puzzle_date", addDays(today, SCHEDULE_DAYS));
  scheduleError.value = error?.message ?? null;
  overrides.value = new Map(((data ?? []) as Override[]).map((o) => [o.puzzle_date, o]));
}

const schedule = computed(() => {
  const mod = GAME_MODULES[selectedId.value];
  if (!mod || !allSoundtracks.value.length) return [];
  return Array.from({ length: SCHEDULE_DAYS }, (_, i) => {
    const dateKey = addDays(today, i);
    const override = overrides.value.get(dateKey) ?? null;
    return {
      dateKey,
      number: puzzleNumber(selected.value, dateKey),
      preview: mod.preview(allSoundtracks.value, dateKey, override?.payload ?? null),
      override,
    };
  });
});

// ── Override editor ──────────────────────────────────────────────────────────
const editing = ref<string | null>(null);
const draft = ref("");
const draftNote = ref("");
const editError = ref<string | null>(null);
const saving = ref(false);

function edit(dateKey: string) {
  const existing = overrides.value.get(dateKey);
  editing.value = dateKey;
  draft.value = JSON.stringify(existing?.payload ?? {}, null, 2);
  draftNote.value = existing?.note ?? "";
  editError.value = null;
}

// Fill soundtrack ids from a search instead of pasting UUIDs.
function addSoundtrack(s: Soundtrack) {
  let obj: Record<string, unknown> = {};
  try {
    obj = JSON.parse(draft.value || "{}");
  } catch {
    /* replace unparseable drafts */
  }
  const example = GAME_MODULES[selectedId.value]?.overrideExample as Record<string, unknown>;
  if (example && "soundtrack_ids" in example) {
    const ids = Array.isArray(obj.soundtrack_ids) ? (obj.soundtrack_ids as string[]) : [];
    obj.soundtrack_ids = [...ids.filter((id) => id !== s.id), s.id];
  } else {
    obj.soundtrack_id = s.id;
  }
  draft.value = JSON.stringify(obj, null, 2);
}

async function saveOverride() {
  if (!editing.value) return;
  let payload: unknown;
  try {
    payload = JSON.parse(draft.value);
  } catch (e) {
    editError.value = `Not valid JSON: ${(e as Error).message}`;
    return;
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    editError.value = "The override must be a JSON object.";
    return;
  }
  saving.value = true;
  const { error } = await supabase.from("daily_puzzles").upsert({
    game_id: selectedId.value,
    puzzle_date: editing.value,
    payload,
    note: draftNote.value.trim() || null,
    updated_at: new Date().toISOString(),
  });
  saving.value = false;
  if (error) {
    editError.value = error.message;
    return;
  }
  editing.value = null;
  loadOverrides();
}

async function removeOverride(dateKey: string) {
  if (!confirm(`Remove the hand-picked ${selected.value.name} puzzle for ${dateKey}? The generated one will be used.`)) return;
  const { error } = await supabase
    .from("daily_puzzles")
    .delete()
    .eq("game_id", selectedId.value)
    .eq("puzzle_date", dateKey);
  if (error) scheduleError.value = error.message;
  if (editing.value === dateKey) editing.value = null;
  loadOverrides();
}

const overrideExample = computed(() =>
  JSON.stringify(GAME_MODULES[selectedId.value]?.overrideExample ?? {}, null, 2),
);

onMounted(() => {
  loadSummary();
  loadDaily();
  loadOverrides();
});
watch(rangeDays, () => {
  loadSummary();
  loadDaily();
});
watch(selectedId, () => {
  editing.value = null;
  loadDaily();
  loadOverrides();
});
</script>

<template>
  <div class="admin-games">
    <section>
      <div class="section-head">
        <h2 class="section-title">Funnel by game</h2>
        <div class="ranges">
          <button
            v-for="r in RANGES"
            :key="r.days"
            class="range"
            :class="{ active: rangeDays === r.days }"
            @click="rangeDays = r.days"
          >
            {{ r.label }}
          </button>
        </div>
      </div>

      <p v-if="summaryError" class="error">
        Couldn't load analytics: {{ summaryError }}. Has migration 021 been applied?
      </p>

      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Game</th>
              <th title="Distinct browsers that opened the game">Visitors</th>
              <th title="Visitors who made a first move">Started</th>
              <th title="Of those who started, how many finished">Finished</th>
              <th title="Of those who finished, how many won">Won</th>
              <th>Avg score</th>
              <th>Shares</th>
              <th title="Answer → played the soundtrack / opened its page">Answer → play / open</th>
              <th title="Finished puzzles on two or more days in the range">Returning</th>
              <th title="Distinct signed-in players">Signed in</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="{ meta, s } in rows"
              :key="meta.id"
              :class="{ selected: meta.id === selectedId }"
              @click="selectedId = meta.id"
            >
              <td class="game-cell">
                <span class="dot" :style="{ background: meta.accent }" />
                {{ meta.name }}
                <span v-if="meta.flagship" class="tag">flagship</span>
              </td>
              <td>{{ n(s?.visitors ?? 0) }}</td>
              <td>{{ n(s?.starters ?? 0) }} <span class="sub">{{ pct(s?.starters, s?.visitors) }}</span></td>
              <td>{{ n(s?.completers ?? 0) }} <span class="sub">{{ pct(s?.completers, s?.starters) }}</span></td>
              <td>{{ n(s?.winners ?? 0) }} <span class="sub">{{ pct(s?.winners, s?.completers) }}</span></td>
              <td>{{ s?.avg_score ?? "—" }}</td>
              <td>{{ n(s?.shares ?? 0) }}</td>
              <td>{{ n(s?.answer_plays ?? 0) }} / {{ n(s?.answer_opens ?? 0) }}</td>
              <td>{{ n(s?.returning_players ?? 0) }}</td>
              <td>{{ n(s?.signed_in ?? 0) }}</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="hint">
        {{ loadingSummary ? "Loading…" : `${from} → ${today} (UTC days).` }} Click a game for its daily numbers and schedule.
      </p>
    </section>

    <section>
      <h2 class="section-title">{{ selected.name }} by day</h2>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Day</th>
              <th>Visitors</th>
              <th>Started</th>
              <th>Finished</th>
              <th>Won</th>
              <th>Avg score</th>
              <th>Shares</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="d in daily" :key="d.day">
              <td>{{ d.day }}</td>
              <td>{{ n(d.visitors) }}</td>
              <td>{{ n(d.starters) }}</td>
              <td>{{ n(d.completers) }}</td>
              <td>{{ n(d.winners) }} <span class="sub">{{ pct(d.winners, d.completers) }}</span></td>
              <td>{{ d.avg_score ?? "—" }}</td>
              <td>{{ n(d.shares) }}</td>
            </tr>
            <tr v-if="!daily.length">
              <td colspan="7" class="empty">No data for this range.</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <section>
      <h2 class="section-title">{{ selected.name }} schedule — next {{ SCHEDULE_DAYS }} days</h2>
      <p class="hint">
        Puzzles are generated from the catalog. Override a day to hand-pick it; the game falls back to
        the generated puzzle if an override doesn't fit.
      </p>
      <p v-if="scheduleError" class="error">{{ scheduleError }}</p>

      <ul class="schedule">
        <li v-for="d in schedule" :key="d.dateKey" class="day" :class="{ today: d.dateKey === today }">
          <div class="day-row">
            <span class="day-date">
              {{ formatDateKey(d.dateKey) }}
              <span class="sub">#{{ d.number }}</span>
            </span>
            <span class="day-preview">
              <span v-if="d.override" class="tag override">override</span>
              {{ d.preview }}
              <span v-if="d.override?.note" class="sub">— {{ d.override.note }}</span>
            </span>
            <span class="day-actions">
              <button class="small" @click="edit(d.dateKey)">{{ d.override ? "Edit" : "Override" }}</button>
              <button v-if="d.override" class="small danger" @click="removeOverride(d.dateKey)">Remove</button>
            </span>
          </div>

          <div v-if="editing === d.dateKey" class="editor">
            <div class="editor-search">
              <GameGuessInput
                :soundtracks="allSoundtracks"
                placeholder="Search to add a soundtrack…"
                @select="addSoundtrack"
              />
            </div>
            <textarea v-model="draft" rows="7" spellcheck="false" />
            <input v-model="draftNote" class="note" placeholder="Note (only shown here)" />
            <p class="hint">Shape: <code>{{ overrideExample }}</code></p>
            <p v-if="editError" class="error">{{ editError }}</p>
            <div class="editor-actions">
              <button class="small primary" :disabled="saving" @click="saveOverride">
                {{ saving ? "Saving…" : "Save override" }}
              </button>
              <button class="small" @click="editing = null">Cancel</button>
            </div>
          </div>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.admin-games {
  max-width: 1100px;
  display: flex;
  flex-direction: column;
  gap: 2.25rem;
}

.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  margin-bottom: 0.75rem;
}

.section-title {
  font-size: 0.85rem;
  font-weight: 700;
  color: var(--text-secondary);
  margin: 0 0 0.75rem;
}
.section-head .section-title {
  margin: 0;
}

.ranges {
  display: flex;
  gap: 0.25rem;
}

.range {
  padding: 0.3rem 0.7rem;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-secondary);
  font-size: 0.78rem;
  cursor: pointer;
}
.range.active {
  background: var(--surface-2);
  color: var(--text-primary);
  border-color: var(--text-muted);
}

.table-wrap {
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 10px;
}

table {
  width: 100%;
  border-collapse: collapse;
  font-size: 0.83rem;
  font-variant-numeric: tabular-nums;
}

th,
td {
  padding: 0.55rem 0.75rem;
  text-align: right;
  white-space: nowrap;
  border-bottom: 1px solid var(--border);
}

th:first-child,
td:first-child {
  text-align: left;
}

th {
  font-size: 0.7rem;
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--text-muted);
  background: var(--surface);
}

tbody tr {
  cursor: pointer;
}
tbody tr:hover {
  background: var(--surface);
}
tbody tr.selected {
  background: var(--surface-2);
}
tbody tr:last-child td {
  border-bottom: none;
}

.game-cell {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  font-weight: 600;
}

.dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
}

.sub {
  color: var(--text-muted);
  font-size: 0.75rem;
  margin-left: 0.2rem;
}

.tag {
  padding: 0.05rem 0.4rem;
  border-radius: 4px;
  font-size: 0.62rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  background: var(--surface-2);
  color: var(--text-secondary);
}
.tag.override {
  background: var(--accent);
  color: #fff;
}

.empty {
  text-align: center !important;
  color: var(--text-muted);
}

.hint {
  margin: 0.5rem 0 0;
  font-size: 0.78rem;
  color: var(--text-muted);
}

.hint code {
  white-space: pre-wrap;
  font-size: 0.72rem;
}

.error {
  margin: 0.5rem 0;
  font-size: 0.82rem;
  color: #f87171;
}

.schedule {
  list-style: none;
  margin: 0.75rem 0 0;
  padding: 0;
  border: 1px solid var(--border);
  border-radius: 10px;
}

.day {
  border-bottom: 1px solid var(--border);
}
.day:last-child {
  border-bottom: none;
}
.day.today {
  background: var(--surface);
}

.day-row {
  display: grid;
  grid-template-columns: 9rem 1fr auto;
  align-items: center;
  gap: 1rem;
  padding: 0.6rem 0.9rem;
  font-size: 0.84rem;
}

.day-date {
  font-weight: 600;
}

.day-preview {
  color: var(--text-secondary);
  min-width: 0;
}

.day-actions {
  display: flex;
  gap: 0.35rem;
}

.small {
  padding: 0.3rem 0.65rem;
  border-radius: 6px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-secondary);
  font-size: 0.76rem;
  cursor: pointer;
}
.small:hover {
  color: var(--text-primary);
  border-color: var(--text-muted);
}
.small.primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #fff;
}
.small.danger {
  color: #f87171;
}
.small:disabled {
  opacity: 0.5;
  cursor: default;
}

.editor {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0 0.9rem 0.9rem;
}

.editor-search {
  display: flex;
}

textarea,
.note {
  width: 100%;
  padding: 0.6rem 0.75rem;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: #0a0a0a;
  color: var(--text-primary);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 0.8rem;
}
.note {
  font-family: inherit;
}

.editor-actions {
  display: flex;
  gap: 0.4rem;
}
</style>
