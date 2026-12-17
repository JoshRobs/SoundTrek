-- SoundTrek 022: where each track's music starts, for Earshot.
--
-- Earshot plays the first 1–16 seconds of a track. Many soundtrack tracks open
-- with silence or a slow fade-in, so a clip taken from 0:00 can be silent all
-- the way through. scripts/analyse-clip-starts.ts plays tracks through the
-- YouTube embed (exactly what players hear) and records:
--
--   clip_start        seconds into the video where the music becomes audible,
--                     less a short lead-in. NULL = not analysed, or analysed
--                     and no usable start found (see audio_checked_at).
--   audio_checked_at  when the analysis ran. Set with clip_start NULL, the
--                     track never got audible within the scan window, or won't
--                     play in an embed: Earshot skips it.
--
-- Tracklist syncs (scripts/sync-tracklists.ts, src/utils/syncTracklist.ts)
-- rewrite a soundtrack's rows wholesale; they carry both columns over by
-- video_id so a resync doesn't throw the analysis away.

ALTER TABLE tracks
  ADD COLUMN IF NOT EXISTS clip_start       REAL CHECK (clip_start >= 0),
  ADD COLUMN IF NOT EXISTS audio_checked_at TIMESTAMPTZ;
