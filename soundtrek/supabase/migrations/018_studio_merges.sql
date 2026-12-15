-- SoundTrek 018: merging duplicate studios.
--
-- Some studios exist twice under different spellings ("Ryu Ga Gotoku
-- Studios" / "Ryu Ga Gotoku Studio") or Sony's changing prefix ("SCE Santa
-- Monica Studio" / "Santa Monica Studio"). merge_studio() folds one into the
-- other in a single transaction and records the merged studio in
-- studio_aliases, so that:
--   - its old /studio/:slug URL still resolves (the page redirects, and the
--     build turns aliases into 301s in _redirects);
--   - the sync trigger sends a soundtrack written with the old name (by
--     ingest or the admin pages) to the surviving studio instead of
--     recreating the duplicate;
--   - the merge can be undone: the alias keeps the old name and igdb_id.
--
-- Company renames and mergers (Namco Bandai Games → Bandai Namco Games) are
-- not duplicates. They stay separate studios linked through parent_id.

CREATE TABLE IF NOT EXISTS studio_aliases (
  slug       TEXT PRIMARY KEY,
  studio_id  UUID NOT NULL REFERENCES studios(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,   -- the merged studio's name
  igdb_id    INT,             -- and its IGDB company, for undoing the merge
  merged_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS studio_aliases_studio_idx ON studio_aliases(studio_id);

ALTER TABLE studio_aliases ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'studio_aliases' AND policyname = 'public read') THEN
    CREATE POLICY "public read" ON studio_aliases FOR SELECT USING (true);
  END IF;
END $$;

GRANT SELECT ON studio_aliases TO anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON studio_aliases FROM anon, authenticated;

-- ── Trigger: an aliased name resolves to the surviving studio ───────────────
CREATE OR REPLACE FUNCTION public.sync_primary_studio()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_name text := nullif(btrim(NEW.studio), '');
  v_slug text;
  v_id   uuid;
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.studio IS NOT DISTINCT FROM OLD.studio THEN
    RETURN NULL;
  END IF;

  DELETE FROM soundtrack_studios
   WHERE soundtrack_id = NEW.id AND role = 'developer' AND position = 0;

  -- ingest.ts writes 'Unknown' when IGDB lists no company at all.
  IF v_name IS NULL OR lower(v_name) = 'unknown' THEN
    RETURN NULL;
  END IF;
  v_slug := slugify(v_name);
  IF v_slug = '' THEN
    RETURN NULL;
  END IF;

  SELECT id INTO v_id FROM studios WHERE slug = v_slug;
  IF v_id IS NULL THEN
    SELECT studio_id INTO v_id FROM studio_aliases WHERE slug = v_slug;
  END IF;
  IF v_id IS NULL THEN
    INSERT INTO studios (slug, name) VALUES (v_slug, v_name)
    ON CONFLICT (slug) DO NOTHING;
    SELECT id INTO v_id FROM studios WHERE slug = v_slug;
  END IF;

  -- The studio may already hold a secondary developer credit (from
  -- enrichment); promote it rather than failing on the primary key.
  INSERT INTO soundtrack_studios (soundtrack_id, studio_id, role, position)
  VALUES (NEW.id, v_id, 'developer', 0)
  ON CONFLICT (soundtrack_id, studio_id, role) DO UPDATE SET position = 0;

  RETURN NULL;
END;
$$;

-- ── merge_studio(from, into) ────────────────────────────────────────────────
-- Folds studio p_from into p_into (both by slug) and returns a summary.
-- Service role only.
CREATE OR REPLACE FUNCTION public.merge_studio(p_from text, p_into text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  f studios%ROWTYPE;
  t studios%ROWTYPE;
  v_renamed   int;
  v_moved     int;
  v_children  int;
BEGIN
  SELECT * INTO f FROM studios WHERE slug = p_from FOR UPDATE;
  SELECT * INTO t FROM studios WHERE slug = p_into FOR UPDATE;
  IF f.id IS NULL THEN RAISE EXCEPTION 'merge_studio: no studio "%"', p_from; END IF;
  IF t.id IS NULL THEN RAISE EXCEPTION 'merge_studio: no studio "%"', p_into; END IF;
  IF f.id = t.id THEN RAISE EXCEPTION 'merge_studio: cannot merge "%" into itself', p_from; END IF;

  -- 1. Soundtracks naming the old studio now name the survivor. The sync
  --    trigger moves each one's primary developer credit along with it.
  UPDATE soundtracks SET studio = t.name
   WHERE slugify(studio) = f.slug;
  GET DIAGNOSTICS v_renamed = ROW_COUNT;

  -- 2. Any other credits (co-developer, publisher, …) move too. A second
  --    primary developer would break soundtrack_studios_primary_uniq, so a
  --    moved primary becomes secondary if the game already has one.
  INSERT INTO soundtrack_studios (soundtrack_id, studio_id, role, position)
  SELECT ss.soundtrack_id, t.id, ss.role,
         CASE WHEN ss.role = 'developer' AND ss.position = 0 AND EXISTS (
                SELECT 1 FROM soundtrack_studios p
                 WHERE p.soundtrack_id = ss.soundtrack_id
                   AND p.role = 'developer' AND p.position = 0
                   AND p.studio_id <> f.id)
              THEN 1 ELSE ss.position END
    FROM soundtrack_studios ss
   WHERE ss.studio_id = f.id
  ON CONFLICT (soundtrack_id, studio_id, role) DO NOTHING;
  DELETE FROM soundtrack_studios WHERE studio_id = f.id;
  GET DIAGNOSTICS v_moved = ROW_COUNT;

  -- 3. Divisions move under the survivor; if the survivor was itself one of
  --    the old studio's divisions, it takes the old studio's place.
  UPDATE studios SET parent_id = t.id WHERE parent_id = f.id AND id <> t.id;
  GET DIAGNOSTICS v_children = ROW_COUNT;
  IF t.parent_id = f.id THEN
    UPDATE studios SET parent_id = f.parent_id WHERE id = t.id;
    t.parent_id := f.parent_id;
  END IF;

  -- 4. The survivor keeps its own details and fills gaps from the old one.
  --    igdb_id is UNIQUE, so the old studio's is cleared first.
  UPDATE studios SET igdb_id = NULL WHERE id = f.id;
  UPDATE studios SET
    parent_id    = coalesce(t.parent_id, CASE WHEN f.parent_id <> t.id THEN f.parent_id END),
    igdb_id      = coalesce(t.igdb_id, f.igdb_id),
    description  = coalesce(t.description, f.description),
    logo_url     = coalesce(t.logo_url, f.logo_url),
    country      = coalesce(t.country, f.country),
    founded_year = coalesce(t.founded_year, f.founded_year),
    websites     = CASE WHEN jsonb_array_length(t.websites) > 0 THEN t.websites ELSE f.websites END,
    enriched_at  = coalesce(t.enriched_at, f.enriched_at)
   WHERE id = t.id;

  -- 5. Record the alias (and re-point aliases that led to the old studio),
  --    then remove it. ON DELETE RESTRICT on soundtrack_studios guarantees
  --    no credit was left behind.
  UPDATE studio_aliases SET studio_id = t.id WHERE studio_id = f.id;
  INSERT INTO studio_aliases (slug, studio_id, name, igdb_id)
  VALUES (f.slug, t.id, f.name, f.igdb_id);
  DELETE FROM studios WHERE id = f.id;

  RETURN jsonb_build_object(
    'from', f.name, 'into', t.name,
    'soundtracks_renamed', v_renamed,
    'other_credits_moved', v_moved,
    'divisions_moved', v_children);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.merge_studio(text, text) FROM PUBLIC, anon, authenticated;
