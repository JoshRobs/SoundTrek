import { supabase } from "@/lib/supabase";
import type { Soundtrack } from "@/types/soundtrack";
import { fetchOverride, fetchOverridesBefore } from "@/games/puzzles";
import type { ClipSource } from "./useClipPlayer";
import { dayTracks, GAME_ID, pickAnswer, priorAppearances, type EarshotOverride, type EarshotTrack } from "./schedule";

export { GAME_ID, type EarshotOverride } from "./schedule";

/** Seconds of audio unlocked at each attempt. */
export const CLIP_LENGTHS = [1, 2, 4, 7, 11, 16];
export const MAX_GUESSES = CLIP_LENGTHS.length;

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
    .select("video_id, title, unavailable, clip_start, audio_checked_at")
    .eq("soundtrack_id", answer.id)
    .order("position")
    .limit(80);
  const tracks = (data ?? []) as EarshotTrack[];

  const appearance = priorAppearances(catalog, answer.id, dateKey, pastOverrides);
  // Each clip starts where its track's music does (scripts/analyse-clip-starts.ts);
  // a track that hasn't been analysed yet starts from the top.
  const sources: ClipSource[] = dayTracks(answer.id, tracks, appearance).map((t) => ({
    videoId: t.video_id,
    title: t.title,
    start: t.clip_start ?? 0,
  }));
  if (override?.video_id) {
    const track = tracks.find((t) => t.video_id === override.video_id);
    sources.unshift({ videoId: override.video_id, title: track?.title ?? null, start: track?.clip_start ?? 0 });
  }
  // A hand-set start wins for the day's own clip (not its stand-ins).
  if (override?.start_seconds != null && sources[0]) sources[0].start = Math.max(0, override.start_seconds);
  if (answer.youtube_video_id) sources.push({ videoId: answer.youtube_video_id, title: null });
  // No synced tracklist: step through the playlist itself instead.
  if (answer.youtube_playlist_id) sources.push({ playlistId: answer.youtube_playlist_id, index: appearance, title: null });

  return { answer, appearance, sources };
}

/** For the admin's upcoming-puzzles list. */
export function preview(catalog: Soundtrack[], dateKey: string, override: unknown): string {
  const a = pickAnswer(catalog, dateKey, (override as EarshotOverride) ?? null);
  return a ? `${a.game_title} (${a.release_year})` : "—";
}
