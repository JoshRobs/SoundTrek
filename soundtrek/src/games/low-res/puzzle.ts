import type { Soundtrack } from "@/types/soundtrack";
import { seasonPick } from "@/games/daily";
import { fetchOverride, wellKnown } from "@/games/puzzles";

export const GAME_ID = "low-res";

/** Pixels across the cover at each attempt; the reveal is full resolution. */
export const COLUMNS = [5, 8, 13, 21, 34, 55];
export const MAX_GUESSES = COLUMNS.length;

/** daily_puzzles.payload for Low Res. */
export interface LowResOverride {
  soundtrack_id: string;
}

export const OVERRIDE_EXAMPLE: LowResOverride = { soundtrack_id: "<soundtrack uuid>" };

export function coverUrl(s: Soundtrack): string | null {
  return s.cover_image_url_hd || s.cover_image_url;
}

const inPool = (s: Soundtrack) => !!coverUrl(s) && wellKnown(200)(s);

export function pickAnswer(
  catalog: Soundtrack[],
  dateKey: string,
  override: LowResOverride | null,
): Soundtrack | null {
  if (override?.soundtrack_id) {
    const chosen = catalog.find((s) => s.id === override.soundtrack_id);
    if (chosen && coverUrl(chosen)) return chosen;
  }
  return seasonPick(catalog.filter(inPool), GAME_ID, dateKey);
}

export async function buildPuzzle(catalog: Soundtrack[], dateKey: string): Promise<Soundtrack | null> {
  const override = await fetchOverride<LowResOverride>(GAME_ID, dateKey);
  return pickAnswer(catalog, dateKey, override);
}

export function preview(catalog: Soundtrack[], dateKey: string, override: unknown): string {
  const a = pickAnswer(catalog, dateKey, (override as LowResOverride) ?? null);
  return a ? `${a.game_title} (${a.release_year})` : "—";
}
