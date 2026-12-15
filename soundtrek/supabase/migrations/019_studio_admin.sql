-- SoundTrek 019: editing studios from the admin pages.
--
-- studios and studio_aliases have no write policies (016, 018): every write
-- goes through the functions below, which check that the caller is the
-- admin and validate what plain policies can't, such as parent cycles and
-- slug clashes. Each one runs in its own transaction.
--
--   admin_save_studio(id, fields)  create (id NULL) or update a studio. A
--                                  rename moves the slug, keeps the old one
--                                  as an alias so its URL still resolves, and
--                                  rewrites soundtracks.studio to match.
--   admin_delete_studio(id)        remove a studio with no credits, divisions
--                                  or aliases (e.g. a parent created by
--                                  mistake).
--   merge_studio(from, into)       018's merge, now callable by the admin.
--
-- edited_at marks studios changed by hand. enrich-studios.ts then only fills
-- their empty fields, so a re-run doesn't undo the edits.
--
-- description_source says where the description came from: 'igdb' (the
-- studio page credits IGDB under it) or NULL (written by hand, no credit).
-- Every description so far came from the IGDB enrichment.

ALTER TABLE studios ADD COLUMN IF NOT EXISTS edited_at TIMESTAMPTZ;
ALTER TABLE studios ADD COLUMN IF NOT EXISTS description_source TEXT
  CHECK (description_source IN ('igdb'));

UPDATE studios SET description_source = 'igdb'
 WHERE description IS NOT NULL AND description_source IS NULL AND edited_at IS NULL;

-- ── Admin check ──────────────────────────────────────────────────────────────
-- The same test the router uses (app_metadata.role, which only the service
-- role can set). Callers without a user JWT (service role, direct database
-- connections for scripts and migrations) are trusted; anon/authenticated
-- callers must be the admin.
CREATE OR REPLACE FUNCTION public.require_admin()
RETURNS void
LANGUAGE plpgsql
STABLE
SET search_path = public
AS $$
BEGIN
  IF coalesce(auth.role(), '') IN ('anon', 'authenticated')
     AND coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') <> 'admin' THEN
    RAISE EXCEPTION 'Only the admin can change studios' USING ERRCODE = '42501';
  END IF;
END;
$$;

-- ── admin_save_studio ────────────────────────────────────────────────────────
-- p holds the fields to change; a missing key leaves that field as it is, a
-- null or empty value clears it. Keys: name, parent_id, igdb_id, description,
-- logo_url, country, founded_year, status, websites. Returns the saved row
-- plus soundtracks_renamed and old_slug (set when the slug changed).
CREATE OR REPLACE FUNCTION public.admin_save_studio(p_id uuid, p jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s          studios%ROWTYPE;
  v_name     text;
  v_slug     text;
  v_old_slug text;
  v_parent   uuid;
  v_igdb     int;
  v_country  text;
  v_year     int;
  v_status   text;
  v_websites jsonb;
  v_other    text;
  v_renamed  int := 0;
BEGIN
  PERFORM require_admin();
  p := coalesce(p, '{}'::jsonb);

  IF p_id IS NULL THEN
    v_name := nullif(btrim(p ->> 'name'), '');
    IF v_name IS NULL THEN
      RAISE EXCEPTION 'A new studio needs a name';
    END IF;
    v_slug := slugify(v_name);
    IF v_slug = '' THEN
      RAISE EXCEPTION 'The name "%" has no letters or digits', v_name;
    END IF;
    SELECT name INTO v_other FROM studios WHERE slug = v_slug;
    IF v_other IS NOT NULL THEN
      RAISE EXCEPTION '"%" already exists', v_other;
    END IF;
    SELECT st.name INTO v_other
      FROM studio_aliases a JOIN studios st ON st.id = a.studio_id
     WHERE a.slug = v_slug;
    IF v_other IS NOT NULL THEN
      RAISE EXCEPTION '"%" was merged into "%"; edit that studio instead', v_name, v_other;
    END IF;
    INSERT INTO studios (slug, name) VALUES (v_slug, v_name) RETURNING * INTO s;
  ELSE
    SELECT * INTO s FROM studios WHERE id = p_id FOR UPDATE;
    IF s.id IS NULL THEN
      RAISE EXCEPTION 'No studio with id %', p_id;
    END IF;
  END IF;

  -- Name. The slug follows the name; a changed slug leaves an alias behind.
  v_name := s.name;
  v_slug := s.slug;
  IF p ? 'name' THEN
    v_name := nullif(btrim(p ->> 'name'), '');
    IF v_name IS NULL THEN
      RAISE EXCEPTION 'A studio needs a name';
    END IF;
    v_slug := slugify(v_name);
    IF v_slug = '' THEN
      RAISE EXCEPTION 'The name "%" has no letters or digits', v_name;
    END IF;
  END IF;

  IF v_slug <> s.slug THEN
    SELECT name INTO v_other FROM studios WHERE slug = v_slug AND id <> s.id;
    IF v_other IS NOT NULL THEN
      RAISE EXCEPTION '"%" already exists. To combine the two, merge them instead of renaming', v_other;
    END IF;
    SELECT st.name INTO v_other
      FROM studio_aliases a JOIN studios st ON st.id = a.studio_id
     WHERE a.slug = v_slug AND a.studio_id <> s.id;
    IF v_other IS NOT NULL THEN
      RAISE EXCEPTION 'The URL /studio/% belongs to "%" (a merged name)', v_slug, v_other;
    END IF;
    -- Renaming back to an earlier name reclaims its alias.
    DELETE FROM studio_aliases WHERE slug = v_slug AND studio_id = s.id;
    INSERT INTO studio_aliases (slug, studio_id, name) VALUES (s.slug, s.id, s.name);
    v_old_slug := s.slug;
    UPDATE studios SET slug = v_slug WHERE id = s.id;
  END IF;

  IF v_name <> s.name OR v_old_slug IS NOT NULL THEN
    -- Cards show soundtracks.studio, so it follows the rename. The sync
    -- trigger re-resolves each row by the new slug, which is this studio.
    UPDATE soundtracks SET studio = v_name
     WHERE slugify(studio) = coalesce(v_old_slug, s.slug)
       AND studio IS DISTINCT FROM v_name;
    GET DIAGNOSTICS v_renamed = ROW_COUNT;
  END IF;

  -- Parent: must exist, and can't be the studio or one of its divisions.
  v_parent := s.parent_id;
  IF p ? 'parent_id' THEN
    v_parent := nullif(p ->> 'parent_id', '')::uuid;
    IF v_parent IS NOT NULL THEN
      IF NOT EXISTS (SELECT 1 FROM studios WHERE id = v_parent) THEN
        RAISE EXCEPTION 'The parent studio no longer exists';
      END IF;
      IF EXISTS (SELECT 1 FROM studio_tree WHERE ancestor_id = s.id AND studio_id = v_parent) THEN
        RAISE EXCEPTION 'A studio can''t be part of itself or of one of its own divisions';
      END IF;
    END IF;
  END IF;

  v_igdb := s.igdb_id;
  IF p ? 'igdb_id' THEN
    v_igdb := nullif(p ->> 'igdb_id', '')::int;
    IF v_igdb IS NOT NULL THEN
      SELECT name INTO v_other FROM studios WHERE igdb_id = v_igdb AND id <> s.id;
      IF v_other IS NOT NULL THEN
        RAISE EXCEPTION 'IGDB company % is already linked to "%"', v_igdb, v_other;
      END IF;
    END IF;
  END IF;

  v_country := s.country;
  IF p ? 'country' THEN
    v_country := upper(nullif(btrim(p ->> 'country'), ''));
    IF v_country IS NOT NULL AND v_country !~ '^[A-Z]{2}$' THEN
      RAISE EXCEPTION 'Country must be a two-letter ISO code, like JP or US';
    END IF;
  END IF;

  v_year := s.founded_year;
  IF p ? 'founded_year' THEN
    v_year := nullif(p ->> 'founded_year', '')::int;
    IF v_year IS NOT NULL AND (v_year < 1850 OR v_year > extract(year FROM now())::int + 1) THEN
      RAISE EXCEPTION 'Founded year % doesn''t look right', v_year;
    END IF;
  END IF;

  -- Only non-default statuses are stored (see enrich-studios.ts).
  v_status := s.status;
  IF p ? 'status' THEN
    v_status := nullif(nullif(p ->> 'status', ''), 'active');
  END IF;

  v_websites := s.websites;
  IF p ? 'websites' THEN
    v_websites := coalesce(nullif(p -> 'websites', 'null'::jsonb), '[]'::jsonb);
    IF jsonb_typeof(v_websites) <> 'array' OR EXISTS (
         SELECT 1 FROM jsonb_array_elements(v_websites) w
          WHERE jsonb_typeof(w) <> 'object'
             OR coalesce(btrim(w ->> 'url'), '') !~* '^https?://[^\s/]+\.[^\s]+$'
             OR coalesce(w ->> 'type', '') !~ '^[a-z0-9-]+$') THEN
      RAISE EXCEPTION 'Each link needs a type and a full http(s) URL';
    END IF;
    SELECT coalesce(jsonb_agg(jsonb_build_object('type', w ->> 'type', 'url', btrim(w ->> 'url')) ORDER BY i), '[]')
      INTO v_websites
      FROM jsonb_array_elements(v_websites) WITH ORDINALITY AS e(w, i);
  END IF;

  UPDATE studios SET
    name         = v_name,
    parent_id    = v_parent,
    igdb_id      = v_igdb,
    description  = CASE WHEN p ? 'description' THEN nullif(btrim(p ->> 'description'), '') ELSE description END,
    -- Changed text is the admin's own, so it loses the IGDB credit.
    description_source = CASE
      WHEN p ? 'description' AND nullif(btrim(p ->> 'description'), '') IS DISTINCT FROM s.description
        THEN NULL
      ELSE description_source END,
    logo_url     = CASE WHEN p ? 'logo_url' THEN nullif(btrim(p ->> 'logo_url'), '') ELSE logo_url END,
    country      = v_country,
    founded_year = v_year,
    status       = v_status,
    websites     = v_websites,
    edited_at    = now()
   WHERE id = s.id
  RETURNING * INTO s;

  RETURN to_jsonb(s) || jsonb_build_object(
    'soundtracks_renamed', v_renamed,
    'old_slug', v_old_slug);
END;
$$;

-- ── admin_delete_studio ──────────────────────────────────────────────────────
-- Only for a studio nothing depends on. One with credits should be merged
-- into the right studio instead, which keeps its URL working.
CREATE OR REPLACE FUNCTION public.admin_delete_studio(p_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  s studios%ROWTYPE;
BEGIN
  PERFORM require_admin();
  SELECT * INTO s FROM studios WHERE id = p_id FOR UPDATE;
  IF s.id IS NULL THEN
    RAISE EXCEPTION 'No studio with id %', p_id;
  END IF;
  IF EXISTS (SELECT 1 FROM soundtrack_studios WHERE studio_id = s.id) THEN
    RAISE EXCEPTION '"%" is credited on soundtracks; merge it into another studio instead', s.name;
  END IF;
  IF EXISTS (SELECT 1 FROM studios WHERE parent_id = s.id) THEN
    RAISE EXCEPTION '"%" has divisions; move them first', s.name;
  END IF;
  IF EXISTS (SELECT 1 FROM studio_aliases WHERE studio_id = s.id) THEN
    RAISE EXCEPTION '"%" has old names that redirect to it; merge it instead', s.name;
  END IF;
  DELETE FROM studios WHERE id = s.id;
END;
$$;

-- ── merge_studio, now for the admin too ─────────────────────────────────────
-- As in 018, plus the admin check; description_source travels with the
-- description the survivor keeps.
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
  PERFORM require_admin();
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
    description_source = CASE WHEN t.description IS NOT NULL THEN t.description_source ELSE f.description_source END,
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

-- anon never gets these; signed-in users can call them but require_admin()
-- turns away everyone except the admin.
REVOKE EXECUTE ON FUNCTION public.require_admin() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_save_studio(uuid, jsonb) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.admin_delete_studio(uuid) FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.merge_studio(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.require_admin() TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_save_studio(uuid, jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_studio(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.merge_studio(text, text) TO authenticated, service_role;
