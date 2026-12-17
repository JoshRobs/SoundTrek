// Which game and which track Earshot plays on a given day — the pure part of
// the puzzle, with no Supabase or browser dependencies, so that
// scripts/analyse-clip-starts.ts can work out the tracks upcoming puzzles
// will use. puzzle.ts does the fetching and builds the puzzle from these.
//
// Imports stay relative (Node resolves no "@/" alias).

import type { Soundtrack } from "../../types/soundtrack";
import { getGame } from "../catalog";
import { addDays, seasonPick, seasonPickHistory, seededRandom, seededShuffle } from "../daily";
import { wellKnown } from "../pools";
import { isBlockedVideo } from "../../utils/blockedVideos";

export const GAME_ID = "earshot";

/**
 * daily_puzzles.payload for Earshot. Only soundtrack_id is required; without
 * video_id a track is chosen as usual from that soundtrack. start_seconds
 * sets where the day's first clip starts, in place of its analysed start.
 */
export interface EarshotOverride {
  soundtrack_id: string;
  video_id?: string;
  start_seconds?: number;
}

/** The fields Earshot needs from a soundtrack. */
export type PoolSoundtrack = Pick<Soundtrack, "id" | "created_at" | "youtube_playlist_id" | "rating_count">;

/** A row of the tracks table, as far as Earshot is concerned. */
export interface EarshotTrack {
  video_id: string;
  title: string | null;
  unavailable: boolean;
  /** Where the music starts (migration 022); null if unknown. */
  clip_start: number | null;
  audio_checked_at: string | null;
}

/** Candidate tracks per puzzle: today's, then stand-ins if it won't play. */
export const MAX_TRACK_SOURCES = 12;

// Recognisable games with a playlist to take a track from. ~500 games at a
// 300-vote floor (December 2026).
export const inPool = (s: PoolSoundtrack) => !!s.youtube_playlist_id && wellKnown(300)(s);

export function pickAnswer<T extends PoolSoundtrack>(
  catalog: T[],
  dateKey: string,
  override: EarshotOverride | null,
): T | null {
  if (override?.soundtrack_id) {
    const chosen = catalog.find((s) => s.id === override.soundtrack_id);
    if (chosen) return chosen;
  }
  return seasonPick(catalog.filter(inPool), GAME_ID, dateKey);
}

/**
 * How many days before `dateKey` had `soundtrackId` as Earshot's answer,
 * counting hand-picked days. Recomputed from the deterministic picks since
 * launch — nothing is stored — so every player gets the same count.
 */
export function priorAppearances(
  catalog: PoolSoundtrack[],
  soundtrackId: string,
  dateKey: string,
  pastOverrides: Map<string, EarshotOverride>,
): number {
  const launch = getGame(GAME_ID)?.launchDate;
  if (!launch || dateKey <= launch) return 0;
  const history = seasonPickHistory(catalog.filter(inPool), GAME_ID, launch, addDays(dateKey, -1));
  let count = 0;
  for (const { dateKey: day, item } of history) {
    const id = pastOverrides.get(day)?.soundtrack_id ?? item.id;
    if (id === soundtrackId) count++;
  }
  return count;
}

/**
 * A soundtrack's tracks in the order Earshot plays them across its
 * appearances: the opening tracks first (usually the title theme and main
 * motif — the most recognisable music), shuffled per soundtrack, then the
 * rest in playlist order. Fixed per soundtrack, so appearance n plays track n.
 */
export function trackRotation<T>(soundtrackId: string, tracks: T[]): T[] {
  const head = seededShuffle(tracks.slice(0, 5), seededRandom(GAME_ID, soundtrackId, "rotation"));
  return [...head, ...tracks.slice(5)];
}

/** Analysed, and no usable start found: silent, or won't play in an embed. */
export const isSilent = (t: EarshotTrack) => !!t.audio_checked_at && t.clip_start == null;

/**
 * The day's candidate tracks, best first: the track this appearance lands on
 * in the rotation, then the next ones, which stand in if it won't play.
 * `tracks` is the soundtrack's rows in playlist order.
 */
export function dayTracks<T extends EarshotTrack>(soundtrackId: string, tracks: T[], appearance: number): T[] {
  // A game that comes back plays the next song in its rotation, so a repeat
  // answer is never a repeat clip until every track has had a turn.
  const available = tracks.filter((t) => !t.unavailable && !isBlockedVideo(t.video_id));
  const rotation = trackRotation(soundtrackId, available);
  const k = rotation.length ? appearance % rotation.length : 0;
  // Silent tracks are skipped here, not left out of the rotation, so the
  // analysis landing doesn't move every later appearance onto another track.
  return [...rotation.slice(k), ...rotation.slice(0, k)].filter((t) => !isSilent(t)).slice(0, MAX_TRACK_SOURCES);
}
