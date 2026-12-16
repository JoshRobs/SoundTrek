import { supabase } from "@/lib/supabase";
import type { Soundtrack } from "@/types/soundtrack";
import { isBlockedVideo } from "@/utils/blockedVideos";
import { getGame } from "@/games/catalog";
import { addDays, seasonPick, seasonPickHistory, seededRandom, seededShuffle } from "@/games/daily";
import { fetchOverride, fetchOverridesBefore, wellKnown } from "@/games/puzzles";
import type { ClipSource } from "./useClipPlayer";

export const GAME_ID = "earshot";

/** Seconds of audio unlocked at each attempt. */
export const CLIP_LENGTHS = [1, 2, 4, 7, 11, 16];
export const MAX_GUESSES = CLIP_LENGTHS.length;

/**
 * daily_puzzles.payload for Earshot. Only soundtrack_id is required; without
 * video_id a track is chosen as usual from that soundtrack.
 */
export interface EarshotOverride {
  soundtrack_id: string;
  video_id?: string;
  start_seconds?: number;
}

export const OVERRIDE_EXAMPLE: EarshotOverride = {
  soundtrack_id: "<soundtrack uuid>",
  video_id: "<optional YouTube video id>",
  start_seconds: 0,
};

export interface EarshotPuzzle {
  answer: Soundtrack;
  /** How many earlier days had this game as the answer (0 = first time). */
  appearance: number;
  /** Candidate clips, best first — later ones stand in if one won't play. */
  sources: ClipSource[];
  startSeconds: number;
}

// Recognisable games with a playlist to take a track from. ~500 games at a
// 300-vote floor (December 2026).
const inPool = (s: Soundtrack) => !!s.youtube_playlist_id && wellKnown(300)(s);

export function pickAnswer(
  catalog: Soundtrack[],
  dateKey: string,
  override: EarshotOverride | null,
): Soundtrack | null {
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
  catalog: Soundtrack[],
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

export async function buildPuzzle(catalog: Soundtrack[], dateKey: string): Promise<EarshotPuzzle | null> {
  const [override, pastOverrides] = await Promise.all([
    fetchOverride<EarshotOverride>(GAME_ID, dateKey),
    fetchOverridesBefore<EarshotOverride>(GAME_ID, dateKey),
  ]);
  const answer = pickAnswer(catalog, dateKey, override);
  if (!answer) return null;

  const { data } = await supabase
    .from("tracks")
    .select("video_id, title, unavailable")
    .eq("soundtrack_id", answer.id)
    .order("position")
    .limit(80);
  const tracks = (data ?? []).filter((t) => !t.unavailable && !isBlockedVideo(t.video_id));

  // A game that comes back plays the next song in its rotation, so a repeat
  // answer is never a repeat clip until every track has had a turn.
  const appearance = priorAppearances(catalog, answer.id, dateKey, pastOverrides);
  const rotation = trackRotation(answer.id, tracks);
  const k = rotation.length ? appearance % rotation.length : 0;
  // Today's track first; the next few in the rotation stand in if it won't play.
  const ordered = [...rotation.slice(k), ...rotation.slice(0, k)].slice(0, 12);

  const sources: ClipSource[] = ordered.map((t) => ({ videoId: t.video_id, title: t.title }));
  if (override?.video_id) {
    const title = tracks.find((t) => t.video_id === override.video_id)?.title ?? null;
    sources.unshift({ videoId: override.video_id, title });
  }
  if (answer.youtube_video_id) sources.push({ videoId: answer.youtube_video_id, title: null });
  // No synced tracklist: step through the playlist itself instead.
  if (answer.youtube_playlist_id) sources.push({ playlistId: answer.youtube_playlist_id, index: appearance, title: null });

  return { answer, appearance, sources, startSeconds: Math.max(0, override?.start_seconds ?? 0) };
}

/** For the admin's upcoming-puzzles list. */
export function preview(catalog: Soundtrack[], dateKey: string, override: unknown): string {
  const a = pickAnswer(catalog, dateKey, (override as EarshotOverride) ?? null);
  return a ? `${a.game_title} (${a.release_year})` : "—";
}
