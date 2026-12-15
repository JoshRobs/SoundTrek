-- SoundTrek 017: track which studios the IGDB enrichment has filled in.
--
-- scripts/enrich-studios.ts sets enriched_at when it writes a studio's IGDB
-- details, and by default only processes studios where it is NULL. Studios
-- with no IGDB match are left NULL so they are retried on the next run; to
-- fix one by hand, set its igdb_id and rerun.

ALTER TABLE studios ADD COLUMN IF NOT EXISTS enriched_at TIMESTAMPTZ;
