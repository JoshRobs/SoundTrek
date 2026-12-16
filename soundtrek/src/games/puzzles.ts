// Helpers shared by the games' puzzle builders.

import { supabase } from "@/lib/supabase";
import type { Soundtrack } from "@/types/soundtrack";

/**
 * A hand-picked puzzle from daily_puzzles (migration 021), if the admin set
 * one for this game and day. Missing table, no row, or any error → null, and
 * the game generates its puzzle as usual.
 */
export async function fetchOverride<T>(gameId: string, dateKey: string): Promise<T | null> {
  try {
    const { data, error } = await supabase
      .from("daily_puzzles")
      .select("payload")
      .eq("game_id", gameId)
      .eq("puzzle_date", dateKey)
      .maybeSingle();
    if (error || !data) return null;
    return data.payload as T;
  } catch {
    return null;
  }
}

/**
 * Every hand-picked puzzle for a game before `dateKey`, by date — for games
 * that replay their own history (Earshot's song rotation). Errors → none.
 */
export async function fetchOverridesBefore<T>(gameId: string, dateKey: string): Promise<Map<string, T>> {
  try {
    const { data, error } = await supabase
      .from("daily_puzzles")
      .select("puzzle_date, payload")
      .eq("game_id", gameId)
      .lt("puzzle_date", dateKey)
      .order("puzzle_date")
      .limit(1000);
    if (error || !data) return new Map();
    return new Map(data.map((r) => [r.puzzle_date as string, r.payload as T]));
  } catch {
    return new Map();
  }
}

/**
 * IGDB's vote count is the best "would people recognise this game?" signal in
 * the catalog. Pools use a floor on it so daily answers aren't obscure.
 */
export function wellKnown(minVotes: number) {
  return (s: Soundtrack) => (s.rating_count ?? 0) >= minVotes;
}

export function realComposers(s: Soundtrack): string[] {
  return (s.composers ?? []).filter((c) => c && c !== "Various Artists");
}

export function normalizeTitle(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** A guess is right if it's the answer — or another catalog entry for the same game. */
export function isSameGame(guess: Soundtrack, answer: Soundtrack): boolean {
  return guess.id === answer.id || normalizeTitle(guess.game_title) === normalizeTitle(answer.game_title);
}

export interface GuessHints {
  console: boolean;
  /** Where the answer sits relative to the guess. */
  year: "match" | "newer" | "older";
  /** Within three years either way. */
  yearClose: boolean;
  composer: boolean;
  studio: boolean;
}

export function compareGuess(guess: Soundtrack, answer: Soundtrack): GuessHints {
  const answerComposers = new Set(realComposers(answer));
  const dy = (answer.release_year ?? 0) - (guess.release_year ?? 0);
  return {
    console: !!guess.console && guess.console === answer.console,
    year: dy === 0 ? "match" : dy > 0 ? "newer" : "older",
    yearClose: Math.abs(dy) <= 3,
    composer: realComposers(guess).some((c) => answerComposers.has(c)),
    studio: !!guess.studio && guess.studio === answer.studio,
  };
}

/** A miss that shares a composer or studio is "close" (🟨 in the share grid). */
export function isCloseMiss(h: GuessHints): boolean {
  return h.composer || h.studio;
}

// ── Guess-the-game rows (Earshot, Low Res) ───────────────────────────────────

/** null = a skip. */
export type GuessEntry = string | null;

export interface ResolvedGuess {
  kind: "skip" | "guess";
  soundtrack?: Soundtrack;
  correct: boolean;
  hints?: GuessHints;
}

export function resolveGuesses(
  ids: GuessEntry[],
  answer: Soundtrack,
  byId: Map<string, Soundtrack>,
): ResolvedGuess[] {
  return ids.map((id) => {
    if (id === null) return { kind: "skip", correct: false };
    const s = byId.get(id);
    if (!s) return { kind: "guess", correct: false };
    const correct = isSameGame(s, answer);
    return { kind: "guess", soundtrack: s, correct, hints: correct ? undefined : compareGuess(s, answer) };
  });
}

/** 🟩 right, 🟨 close miss, 🟥 miss, ⬛ skip — padded with ⬜ to `max`. */
export function guessGrid(rows: ResolvedGuess[], max: number, won: boolean): string {
  const cells: string[] = rows.map((r) =>
    r.correct ? "🟩" : r.kind === "skip" ? "⬛" : r.hints && isCloseMiss(r.hints) ? "🟨" : "🟥",
  );
  if (won) while (cells.length < max) cells.push("⬜");
  return cells.join("");
}
