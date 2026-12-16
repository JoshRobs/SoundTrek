import type { Soundtrack } from "@/types/soundtrack";
import { addedBefore, rankByHash, seededRandom, seededShuffle } from "@/games/daily";
import { fetchOverride, normalizeTitle, realComposers, wellKnown } from "@/games/puzzles";

export const GAME_ID = "credits-roll";
export const ROUNDS = 5;
const OPTIONS = 4;
/** Distractors come from composers active within this many years of the game. */
const ERA_YEARS = 8;

/** daily_puzzles.payload for Credits Roll: the five games, in order. */
export interface CreditsRollOverride {
  soundtrack_ids: string[];
}

export const OVERRIDE_EXAMPLE: CreditsRollOverride = {
  soundtrack_ids: ["<uuid>", "<uuid>", "<uuid>", "<uuid>", "<uuid>"],
};

export interface CreditsRound {
  soundtrack: Soundtrack;
  /** The composer counted as correct (the first credited). */
  correct: string;
  options: string[];
}

// Recognisable games with a small, known composer credit — a 15-person
// credit list makes for a muddled multiple choice.
const inPool = (s: Soundtrack) => wellKnown(150)(s) && realComposers(s).length > 0 && realComposers(s).length <= 4;

function pickGames(catalog: Soundtrack[], dateKey: string, override: CreditsRollOverride | null): Soundtrack[] {
  if (override?.soundtrack_ids?.length) {
    const byId = new Map(catalog.map((s) => [s.id, s]));
    const chosen = override.soundtrack_ids
      .map((id) => byId.get(id))
      .filter((s): s is Soundtrack => !!s && realComposers(s).length > 0);
    if (chosen.length >= ROUNDS) return chosen.slice(0, ROUNDS);
  }

  const ranked = rankByHash(addedBefore(catalog.filter(inPool), dateKey), `${GAME_ID}|${dateKey}`);
  const games: Soundtrack[] = [];
  const usedComposers = new Set<string>();
  const usedTitles = new Set<string>();
  for (const s of ranked) {
    const lead = realComposers(s)[0];
    const title = normalizeTitle(s.game_title);
    // One round per composer and per game, or the day gives itself away.
    if (usedComposers.has(lead) || usedTitles.has(title)) continue;
    games.push(s);
    usedComposers.add(lead);
    usedTitles.add(title);
    if (games.length === ROUNDS) break;
  }
  return games;
}

export async function buildPuzzle(catalog: Soundtrack[], dateKey: string): Promise<CreditsRound[]> {
  const override = await fetchOverride<CreditsRollOverride>(GAME_ID, dateKey);
  return buildRounds(catalog, dateKey, override);
}

export function buildRounds(
  catalog: Soundtrack[],
  dateKey: string,
  override: CreditsRollOverride | null,
): CreditsRound[] {
  const games = pickGames(catalog, dateKey, override);
  const rng = seededRandom(GAME_ID, dateKey, "options");

  // Composers with at least two soundtracks in the catalog (names a player
  // might know), with the years they were active.
  const years = new Map<string, number[]>();
  for (const s of addedBefore(catalog, dateKey)) {
    for (const c of realComposers(s)) {
      if (!years.has(c)) years.set(c, []);
      years.get(c)!.push(s.release_year);
    }
  }
  const candidates = [...years.entries()]
    .filter(([, ys]) => ys.length >= 2)
    .map(([name, ys]) => ({ name, years: ys }))
    .sort((a, b) => (a.name < b.name ? -1 : 1));

  return games.map((s) => {
    const credited = new Set(realComposers(s));
    const correct = realComposers(s)[0];
    const others = candidates.filter((c) => !credited.has(c.name));
    const sameEra = others.filter((c) => c.years.some((y) => Math.abs(y - s.release_year) <= ERA_YEARS));
    const distractors = seededShuffle(sameEra.length >= OPTIONS - 1 ? sameEra : others, rng)
      .slice(0, OPTIONS - 1)
      .map((c) => c.name);
    return { soundtrack: s, correct, options: seededShuffle([correct, ...distractors], rng) };
  });
}

export function preview(catalog: Soundtrack[], dateKey: string, override: unknown): string {
  const games = pickGames(catalog, dateKey, (override as CreditsRollOverride) ?? null);
  return games.map((s) => s.game_title).join(" · ") || "—";
}
