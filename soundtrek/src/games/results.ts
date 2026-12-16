// Finished puzzles and the stats derived from them.
//
// Mirrors useListens/useLikes: anonymous players keep their results in
// localStorage; on sign-in those are pushed up into game_results (migration
// 021) and the account's results are pulled down, so streaks follow the
// player across devices. If the server can't be reached (or the migration
// isn't applied yet) results simply stay local.
//
// In-progress puzzle state is separate (useDailyProgress below) and always
// local: it only matters on the device you're playing on.

import { ref, watch, type Ref } from "vue";
import { supabase } from "@/lib/supabase";
import type { GameMeta } from "./catalog";
import { addDays } from "./daily";

export interface GameResult {
  won: boolean;
  /** Attempts used or points scored, per the game's scoring. */
  score: number;
  /** The emoji grid for sharing, plus any game-specific detail. */
  detail: { grid?: string; [key: string]: unknown };
  completedAt: string;
  /** Played after its day, from the archive — doesn't count toward streaks. */
  archive?: boolean;
}

/** gameId → dateKey → result */
export type ResultsMap = Record<string, Record<string, GameResult>>;

const LS_KEY = "soundtrek:games:results";
const PROGRESS_PREFIX = "soundtrek:games:progress:";
const isBrowser = typeof window !== "undefined";

function loadLS(): ResultsMap {
  if (!isBrowser) return {};
  try {
    const raw = localStorage.getItem(LS_KEY);
    return raw ? (JSON.parse(raw) as ResultsMap) : {};
  } catch {
    return {};
  }
}

function saveLS(map: ResultsMap) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(map));
  } catch {
    /* storage full — results just won't survive a reload */
  }
}

function merge(a: ResultsMap, b: ResultsMap): ResultsMap {
  const out: ResultsMap = {};
  for (const src of [a, b]) {
    for (const [game, days] of Object.entries(src)) {
      out[game] = { ...(out[game] ?? {}), ...days };
    }
  }
  return out;
}

const results = ref<ResultsMap>(loadLS());
let userId: string | null = null;

interface ResultRow {
  game_id: string;
  puzzle_date: string;
  won: boolean;
  score: number;
  detail: GameResult["detail"];
  archive: boolean;
  completed_at: string;
}

function toRows(uid: string, map: ResultsMap) {
  return Object.entries(map).flatMap(([game_id, days]) =>
    Object.entries(days).map(([puzzle_date, r]) => ({
      user_id: uid,
      game_id,
      puzzle_date,
      won: r.won,
      score: r.score,
      detail: r.detail,
      archive: !!r.archive,
      completed_at: r.completedAt,
    })),
  );
}

async function syncResults(uid: string) {
  const local = loadLS();
  const rows = toRows(uid, local);
  let pushed = rows.length === 0;
  if (rows.length) {
    const { error } = await supabase
      .from("game_results")
      .upsert(rows, { onConflict: "user_id,game_id,puzzle_date", ignoreDuplicates: true });
    pushed = !error;
    // Pushed — the server is now the record. Otherwise keep them local and
    // try again next sign-in.
    if (pushed) localStorage.removeItem(LS_KEY);
  }

  const server: ResultsMap = {};
  const PAGE = 1000;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from("game_results")
      .select("game_id, puzzle_date, won, score, detail, archive, completed_at")
      .eq("user_id", uid)
      .order("puzzle_date", { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) break;
    for (const r of (data ?? []) as ResultRow[]) {
      (server[r.game_id] ??= {})[r.puzzle_date] = {
        won: r.won,
        score: r.score,
        detail: r.detail ?? {},
        completedAt: r.completed_at,
        archive: r.archive,
      };
    }
    if (!data || data.length < PAGE) break;
  }
  if (userId !== uid) return; // signed out meanwhile
  results.value = merge(server, pushed ? local : loadLS());
}

if (isBrowser) {
  supabase.auth.onAuthStateChange((event, session) => {
    if ((event === "SIGNED_IN" || event === "INITIAL_SESSION") && session?.user) {
      if (userId === session.user.id) return;
      userId = session.user.id;
      syncResults(userId);
    } else if (event === "SIGNED_OUT") {
      userId = null;
      results.value = loadLS();
    }
  });
}

export function recordResult(gameId: string, dateKey: string, result: GameResult) {
  results.value = {
    ...results.value,
    [gameId]: { ...(results.value[gameId] ?? {}), [dateKey]: result },
  };
  const uid = userId;
  if (!uid) {
    saveLS(merge(loadLS(), { [gameId]: { [dateKey]: result } }));
    return;
  }
  supabase
    .from("game_results")
    .upsert(toRows(uid, { [gameId]: { [dateKey]: result } }), {
      onConflict: "user_id,game_id,puzzle_date",
      ignoreDuplicates: true,
    })
    .then(({ error }) => {
      // Couldn't save to the account — keep it locally; the next sign-in
      // sync pushes it up.
      if (error) saveLS(merge(loadLS(), { [gameId]: { [dateKey]: result } }));
    });
}

export function useGameResults() {
  return { results };
}

// ── Stats ────────────────────────────────────────────────────────────────────

export interface GameStats {
  played: number;
  wins: number;
  winRate: number;
  currentStreak: number;
  maxStreak: number;
  /** Bucket label → count, in display order ("1".."6","X" or "0".."max"). */
  distribution: { label: string; count: number }[];
}

export function scoreLabel(meta: GameMeta, r: Pick<GameResult, "won" | "score">): string {
  if (meta.scoring.kind === "attempts") return r.won ? String(r.score) : "X";
  return String(r.score);
}

export function computeStats(
  meta: GameMeta,
  byDate: Record<string, GameResult> | undefined,
  todayKey: string,
): GameStats {
  const days = byDate ?? {};
  const keys = Object.keys(days).sort();
  const played = keys.length;
  const wins = keys.filter((k) => days[k].won).length;

  // Streaks only count puzzles won on their own day — catching up in the
  // archive can't rebuild a broken streak.
  const streakWin = (k: string) => !!days[k]?.won && !days[k].archive;

  let maxStreak = 0;
  let run = 0;
  let prev: string | null = null;
  for (const k of keys) {
    if (streakWin(k) && prev && addDays(prev, 1) === k && streakWin(prev)) run++;
    else run = streakWin(k) ? 1 : 0;
    maxStreak = Math.max(maxStreak, run);
    prev = k;
  }

  // Today counts if it's been played; an unplayed today doesn't break the
  // streak yet.
  let currentStreak = 0;
  let d = days[todayKey] ? todayKey : addDays(todayKey, -1);
  while (streakWin(d)) {
    currentStreak++;
    d = addDays(d, -1);
  }

  const labels =
    meta.scoring.kind === "attempts"
      ? [...Array.from({ length: meta.scoring.max }, (_, i) => String(i + 1)), "X"]
      : Array.from({ length: meta.scoring.max + 1 }, (_, i) => String(i));
  const counts = new Map(labels.map((l) => [l, 0]));
  for (const k of keys) {
    const label = scoreLabel(meta, days[k]);
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }

  return {
    played,
    wins,
    winRate: played ? Math.round((wins / played) * 100) : 0,
    currentStreak,
    maxStreak,
    distribution: labels.map((label) => ({ label, count: counts.get(label) ?? 0 })),
  };
}

// ── In-progress state ────────────────────────────────────────────────────────

const STARTED_KEY = "soundtrek:games:started";

const STARTED_CAP = 60;

/** gameId → the dates whose puzzle has been begun, newest first. */
function loadStarted(): Record<string, string[]> {
  try {
    const raw = localStorage.getItem(STARTED_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, string[] | string>) : {};
    // Normalise single-date values to lists.
    return Object.fromEntries(
      Object.entries(map).map(([g, v]) => [g, Array.isArray(v) ? v : [v]]),
    );
  } catch {
    return {};
  }
}

/** Remember that a day's puzzle has been begun (so it can say "Continue"). */
export function markStarted(gameId: string, dateKey: string) {
  try {
    const map = loadStarted();
    map[gameId] = [dateKey, ...(map[gameId] ?? []).filter((d) => d !== dateKey)].slice(0, STARTED_CAP);
    localStorage.setItem(STARTED_KEY, JSON.stringify(map));
  } catch {
    /* storage unavailable */
  }
}

export function isStarted(gameId: string, dateKey: string): boolean {
  if (!isBrowser) return false;
  return (loadStarted()[gameId] ?? []).includes(dateKey);
}

/** Days of in-progress state kept per game (today plus archive days). */
const PROGRESS_DAYS_KEPT = 10;

function loadProgress(key: string): Record<string, unknown> {
  try {
    const raw = localStorage.getItem(key);
    const saved = raw ? JSON.parse(raw) : null;
    if (!saved || typeof saved !== "object") return {};
    // Single-day shape { dateKey, state } → { [dateKey]: state }.
    if (typeof saved.dateKey === "string" && "state" in saved) return { [saved.dateKey]: saved.state };
    return saved.days && typeof saved.days === "object" ? saved.days : {};
  } catch {
    return {};
  }
}

/**
 * A game's in-progress state for one day, persisted to localStorage so a
 * reload (or coming back later) resumes where the player left off. The most
 * recently played few days are kept per game, so dipping into the archive
 * doesn't wipe today's half-finished puzzle. Call from setup in the browser.
 */
export function useDailyProgress<T extends object>(
  gameId: string,
  dateKey: string,
  initial: () => T,
): Ref<T> {
  const key = PROGRESS_PREFIX + gameId;
  let start = initial();
  if (isBrowser) {
    const saved = loadProgress(key)[dateKey] as Partial<T> | undefined;
    if (saved && typeof saved === "object") start = { ...start, ...saved };
  }
  const state = ref(start) as Ref<T>;
  watch(
    state,
    (s) => {
      try {
        // Re-read so days saved meanwhile (another tab) aren't lost.
        const { [dateKey]: _current, ...others } = loadProgress(key);
        const keep = Object.keys(others).sort().reverse().slice(0, PROGRESS_DAYS_KEPT - 1);
        const days: Record<string, unknown> = { [dateKey]: s };
        for (const d of keep) days[d] = others[d];
        localStorage.setItem(key, JSON.stringify({ days }));
      } catch {
        /* storage full */
      }
    },
    { deep: true },
  );
  return state;
}
