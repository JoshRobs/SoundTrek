import type { Soundtrack } from "@/types/soundtrack";
import { addedBefore, rankByHash, seededRandom, seededShuffle } from "@/games/daily";
import { fetchOverride, normalizeTitle, wellKnown } from "@/games/puzzles";

export const GAME_ID = "chronology";
export const COUNT = 5;
export const MAX_TRIES = 3;

/** daily_puzzles.payload for Chronology: five games with different release years. */
export interface ChronologyOverride {
  soundtrack_ids: string[];
}

export const OVERRIDE_EXAMPLE: ChronologyOverride = {
  soundtrack_ids: ["<uuid>", "<uuid>", "<uuid>", "<uuid>", "<uuid>"],
};

export interface ChronologyPuzzle {
  /** In the order first shown to the player. */
  items: Soundtrack[];
  /** Ids oldest → newest. */
  solution: string[];
}

const inPool = (s: Soundtrack) => wellKnown(200)(s) && !!s.release_year;

function pickGames(catalog: Soundtrack[], dateKey: string, override: ChronologyOverride | null): Soundtrack[] {
  if (override?.soundtrack_ids?.length) {
    const byId = new Map(catalog.map((s) => [s.id, s]));
    const chosen = override.soundtrack_ids.map((id) => byId.get(id)).filter((s): s is Soundtrack => !!s);
    if (chosen.length >= COUNT && new Set(chosen.map((s) => s.release_year)).size === chosen.length) {
      return chosen.slice(0, COUNT);
    }
  }
  const ranked = rankByHash(addedBefore(catalog.filter(inPool), dateKey), `${GAME_ID}|${dateKey}`);
  const games: Soundtrack[] = [];
  const years = new Set<number>();
  const titles = new Set<string>();
  for (const s of ranked) {
    // Distinct years, or the order would be ambiguous.
    const title = normalizeTitle(s.game_title);
    if (years.has(s.release_year) || titles.has(title)) continue;
    games.push(s);
    years.add(s.release_year);
    titles.add(title);
    if (games.length === COUNT) break;
  }
  return games;
}

export function buildFrom(
  catalog: Soundtrack[],
  dateKey: string,
  override: ChronologyOverride | null,
): ChronologyPuzzle {
  const games = pickGames(catalog, dateKey, override);
  const solution = [...games].sort((a, b) => a.release_year - b.release_year).map((s) => s.id);
  let items = seededShuffle(games, seededRandom(GAME_ID, dateKey, "order"));
  // Never start already solved.
  if (items.every((s, i) => s.id === solution[i])) items = [...items].reverse();
  return { items, solution };
}

export async function buildPuzzle(catalog: Soundtrack[], dateKey: string): Promise<ChronologyPuzzle> {
  const override = await fetchOverride<ChronologyOverride>(GAME_ID, dateKey);
  return buildFrom(catalog, dateKey, override);
}

export function preview(catalog: Soundtrack[], dateKey: string, override: unknown): string {
  const games = pickGames(catalog, dateKey, (override as ChronologyOverride) ?? null);
  return (
    [...games]
      .sort((a, b) => a.release_year - b.release_year)
      .map((s) => `${s.game_title} (${s.release_year})`)
      .join(" → ") || "—"
  );
}
