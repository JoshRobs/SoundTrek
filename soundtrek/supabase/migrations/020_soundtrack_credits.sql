-- SoundTrek 020: every company IGDB credits on a game, with its roles.
--
-- Until now ingest kept only IGDB's first developer, as soundtracks.studio
-- (mirrored into the primary developer credit by sync_primary_studio). This
-- records the rest: co-developers, publishers, porting and supporting
-- studios, in soundtrack_studios.
--
--   soundtracks.igdb_id       the IGDB game a soundtrack came from, so its
--                             credits can be fetched again later.
--   match_studio(id, name)    our studio for an IGDB company: by IGDB id,
--                             then by name, each also through merged names
--                             (studio_aliases). Read-only; ingest uses it to
--                             write soundtracks.studio with our studio name.
--   set_soundtrack_credits()  replaces a soundtrack's credits from IGDB's
--                             company list, creating studios it doesn't know.
--
-- The primary developer credit (role 'developer', position 0) still belongs
-- to soundtracks.studio and the trigger; set_soundtrack_credits never touches
-- it, so a studio set by hand in the admin is kept.

ALTER TABLE soundtracks ADD COLUMN IF NOT EXISTS igdb_id INT;
CREATE INDEX IF NOT EXISTS soundtracks_igdb_id_idx ON soundtracks(igdb_id);

-- ── match_studio ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.match_studio(p_igdb_id int, p_name text)
RETURNS TABLE(id uuid, slug text, name text)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  WITH hit AS (
    SELECT coalesce(
      (SELECT s.id FROM studios s WHERE p_igdb_id IS NOT NULL AND s.igdb_id = p_igdb_id),
      (SELECT a.studio_id FROM studio_aliases a WHERE p_igdb_id IS NOT NULL AND a.igdb_id = p_igdb_id LIMIT 1),
      (SELECT s.id FROM studios s WHERE s.slug = slugify(p_name)),
      (SELECT a.studio_id FROM studio_aliases a WHERE a.slug = slugify(p_name))
    ) AS id
  )
  SELECT s.id, s.slug, s.name FROM hit JOIN studios s ON s.id = hit.id;
$$;

GRANT EXECUTE ON FUNCTION public.match_studio(int, text) TO anon, authenticated, service_role;

-- ── set_soundtrack_credits ───────────────────────────────────────────────────
-- p_companies is IGDB's involved_companies in IGDB's order:
--   [{ "igdb_id": 70, "name": "Nintendo EPD", "developer": true,
--      "publisher": false, "porting": false, "supporting": false }, …]
-- A company with several roles gets a credit for each. Positions follow the
-- list; developers start at 1 because 0 is the primary. Calling it again
-- with the same list gives the same credits.
CREATE OR REPLACE FUNCTION public.set_soundtrack_credits(
  p_soundtrack_id uuid,
  p_companies     jsonb,
  p_igdb_game_id  int DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_primary   uuid;
  v_company   jsonb;
  v_name      text;
  v_igdb      int;
  v_slug      text;
  v_studio    uuid;
  v_role      text;
  v_pos       jsonb := '{"developer": 1, "publisher": 0, "porting": 0, "supporting": 0}';
  v_credits   int := 0;
  v_created   int := 0;
  v_first_dev uuid;
  v_rows      int;
BEGIN
  PERFORM require_admin();
  IF NOT EXISTS (SELECT 1 FROM soundtracks WHERE id = p_soundtrack_id) THEN
    RAISE EXCEPTION 'No soundtrack with id %', p_soundtrack_id;
  END IF;
  IF jsonb_typeof(coalesce(p_companies, 'null')) <> 'array' THEN
    RAISE EXCEPTION 'p_companies must be an array';
  END IF;

  IF p_igdb_game_id IS NOT NULL THEN
    UPDATE soundtracks SET igdb_id = p_igdb_game_id WHERE id = p_soundtrack_id;
  END IF;

  SELECT studio_id INTO v_primary
    FROM soundtrack_studios
   WHERE soundtrack_id = p_soundtrack_id AND role = 'developer' AND position = 0;

  DELETE FROM soundtrack_studios
   WHERE soundtrack_id = p_soundtrack_id
     AND NOT (role = 'developer' AND position = 0);

  FOR v_company IN SELECT value FROM jsonb_array_elements(p_companies) LOOP
    v_name := nullif(btrim(v_company ->> 'name'), '');
    v_igdb := nullif(v_company ->> 'igdb_id', '')::int;
    CONTINUE WHEN v_name IS NULL AND v_igdb IS NULL;

    SELECT m.id INTO v_studio FROM match_studio(v_igdb, coalesce(v_name, '')) m;
    IF v_studio IS NULL THEN
      v_slug := slugify(coalesce(v_name, ''));
      CONTINUE WHEN v_slug = '';
      INSERT INTO studios (slug, name, igdb_id)
      VALUES (v_slug, v_name, v_igdb)
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_studio;
      IF v_studio IS NULL THEN
        SELECT s.id INTO v_studio FROM studios s WHERE s.slug = v_slug;
      ELSE
        v_created := v_created + 1;
      END IF;
      CONTINUE WHEN v_studio IS NULL;
    END IF;

    FOREACH v_role IN ARRAY ARRAY['developer', 'publisher', 'porting', 'supporting'] LOOP
      CONTINUE WHEN coalesce((v_company ->> v_role)::boolean, false) = false;
      IF v_role = 'developer' THEN
        v_first_dev := coalesce(v_first_dev, v_studio);
        CONTINUE WHEN v_studio = v_primary;  -- already the primary credit
      END IF;
      INSERT INTO soundtrack_studios (soundtrack_id, studio_id, role, position)
      VALUES (p_soundtrack_id, v_studio, v_role, (v_pos ->> v_role)::int)
      ON CONFLICT (soundtrack_id, studio_id, role) DO NOTHING;
      GET DIAGNOSTICS v_rows = ROW_COUNT;
      IF v_rows > 0 THEN
        v_credits := v_credits + 1;
        v_pos := jsonb_set(v_pos, ARRAY[v_role], to_jsonb((v_pos ->> v_role)::int + 1));
      END IF;
    END LOOP;
  END LOOP;

  RETURN jsonb_build_object(
    'credits', v_credits,
    'studios_created', v_created,
    -- false when IGDB's first developer isn't the soundtrack's primary studio
    -- (a studio set by hand, or a different company); worth a look.
    'primary_agrees', v_first_dev IS NULL OR v_first_dev = v_primary);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.set_soundtrack_credits(uuid, jsonb, int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_soundtrack_credits(uuid, jsonb, int) TO authenticated, service_role;
