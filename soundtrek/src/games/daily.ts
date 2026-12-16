// Dates and deterministic randomness for daily puzzles.
//
// Every player must get the same puzzle on the same day without a server
// picking it, so puzzles are built from the catalog with seeded randomness:
// the seed is the game id plus the date, and the date is the player's local
// calendar day (a new puzzle at local midnight, like most daily games).
//
// Two things keep a day's puzzle stable while the catalog changes underneath:
//
//   - Pools only include soundtracks added before a cutoff date, so a
//     soundtrack added today can't shift today's answer for some players and
//     not others (the catalog is cached for up to an hour).
//   - Picks use rendezvous hashing (each candidate gets a score from
//     hash(seed + id); the best score wins) rather than an index into a list,
//     so adding or removing an unrelated soundtrack never changes the result.

import type { GameMeta } from "./catalog";

const DAY_MS = 86_400_000;

/** The player's local calendar date as YYYY-MM-DD. */
export function localDateKey(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

/** Days since 1970-01-01 for a YYYY-MM-DD key (calendar arithmetic, no TZ). */
export function dayNumber(dateKey: string): number {
  const [y, m, d] = dateKey.split("-").map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function dateKeyFromDayNumber(n: number): string {
  return new Date(n * DAY_MS).toISOString().slice(0, 10);
}

export function addDays(dateKey: string, n: number): string {
  return dateKeyFromDayNumber(dayNumber(dateKey) + n);
}

/** Puzzle #1 is the game's launch date. Can be ≤ 0 before launch. */
export function puzzleNumber(meta: GameMeta, dateKey: string): number {
  return dayNumber(dateKey) - dayNumber(meta.launchDate) + 1;
}

/** Milliseconds until the player's next local midnight. */
export function msUntilNextPuzzle(now: Date = new Date()): number {
  const next = new Date(now);
  next.setHours(24, 0, 0, 0);
  return next.getTime() - now.getTime();
}

/** "Mon 16 Dec" style label for a date key. */
export function formatDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString(undefined, {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
}

// ── Hashing & RNG ────────────────────────────────────────────────────────────

/** cyrb53: a fast, well-distributed 53-bit string hash. */
export function hashString(str: string, seed = 0): number {
  let h1 = 0xdeadbeef ^ seed;
  let h2 = 0x41c6ce57 ^ seed;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507);
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507);
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return 4294967296 * (2097151 & h2) + (h1 >>> 0);
}

/** A seeded PRNG (mulberry32) returning floats in [0, 1). */
export function seededRandom(...seedParts: (string | number)[]): () => number {
  let a = hashString(seedParts.join("|")) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle<T>(items: readonly T[], rng: () => number): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ── Pools & picks ────────────────────────────────────────────────────────────

interface Pickable {
  id: string;
  created_at: string;
}

/** Items added to the catalog before the start of `dateKey` (UTC). */
export function addedBefore<T extends Pickable>(pool: readonly T[], dateKey: string): T[] {
  const cutoff = Date.parse(`${dateKey}T00:00:00Z`);
  return pool.filter((s) => {
    const t = Date.parse(s.created_at);
    return Number.isNaN(t) || t < cutoff;
  });
}

/**
 * The pool ordered by hash(seed + id), best first. Stable under unrelated
 * additions and removals: an item's rank among the others only depends on
 * the items themselves.
 */
export function rankByHash<T extends { id: string }>(pool: readonly T[], seed: string): T[] {
  return pool
    .map((item) => ({ item, score: hashString(`${seed}|${item.id}`) }))
    .sort((a, b) => b.score - a.score || (a.item.id < b.item.id ? -1 : 1))
    .map((x) => x.item);
}

/** Length of a no-repeat season, in days. */
export const SEASON_DAYS = 56;

const seasonCache = new Map<string, Pickable[]>();

/**
 * Every day's pick for the season starting on day `seasonStart`, in order.
 *
 * Days are grouped into fixed seasons. A season's pool is frozen to the items
 * added before it began; each day of the season takes the best-hashed item
 * that no earlier day of the season took. Soundtracks added mid-season join
 * the next one. The sequence only depends on the season, so computing it
 * whole gives the same picks as computing it up to any one day.
 */
function seasonPicks<T extends Pickable>(pool: readonly T[], gameId: string, seasonStart: number): T[] {
  const eligible = addedBefore(pool, dateKeyFromDayNumber(seasonStart));
  if (eligible.length === 0) return [];

  const cacheKey = `${gameId}|${seasonStart}|${eligible.length}`;
  const cached = seasonCache.get(cacheKey);
  if (cached) return cached as T[];

  const picks: T[] = [];
  const taken = new Set<string>();
  for (let day = seasonStart; day < seasonStart + SEASON_DAYS; day++) {
    // A season longer than the pool would run dry — start reusing.
    if (taken.size >= eligible.length) taken.clear();
    let best: T | null = null;
    let bestScore = -1;
    for (const item of eligible) {
      if (taken.has(item.id)) continue;
      const score = hashString(`${gameId}|${day}|${item.id}`);
      if (score > bestScore) {
        best = item;
        bestScore = score;
      }
    }
    if (!best) break;
    taken.add(best.id);
    picks.push(best);
  }
  seasonCache.set(cacheKey, picks);
  return picks;
}

const seasonOf = (day: number) => Math.floor(day / SEASON_DAYS) * SEASON_DAYS;

/** One item for the day, never repeating within a season. */
export function seasonPick<T extends Pickable>(pool: readonly T[], gameId: string, dateKey: string): T | null {
  const today = dayNumber(dateKey);
  const start = seasonOf(today);
  return seasonPicks(pool, gameId, start)[today - start] ?? null;
}

/**
 * The generated pick for every day from `fromKey` to `toKey` (inclusive) —
 * a game's answer history, recomputed rather than stored.
 */
export function seasonPickHistory<T extends Pickable>(
  pool: readonly T[],
  gameId: string,
  fromKey: string,
  toKey: string,
): { dateKey: string; item: T }[] {
  const from = dayNumber(fromKey);
  const to = dayNumber(toKey);
  const out: { dateKey: string; item: T }[] = [];
  for (let start = seasonOf(from); start <= to; start += SEASON_DAYS) {
    const picks = seasonPicks(pool, gameId, start);
    for (let i = 0; i < picks.length; i++) {
      const day = start + i;
      if (day >= from && day <= to) out.push({ dateKey: dateKeyFromDayNumber(day), item: picks[i] });
    }
  }
  return out;
}
