-- SoundTrek 016: first-class studios.
--
-- Until now a studio was just the soundtracks.studio text column (IGDB's
-- first-listed developer). This adds:
--
--   studios             one row per studio, with a stable slug, room for
--                       page content (description, logo, country, …), and a
--                       parent_id so divisions roll up into their company
--                       (Nintendo EAD → Nintendo).
--   soundtrack_studios  many-to-many credits with a role, so a game can name
--                       co-developers, publishers and porting studios.
--
-- Rollout is expand-then-contract: soundtracks.studio stays and is still the
-- display string on cards and the field ingest/admin write. A trigger mirrors
-- it into soundtrack_studios as the game's *primary* developer credit (role
-- 'developer', position 0), so no writer has to change yet. Additional
-- credits (co-developers, publishers) come from enrichment and are never
-- touched by the trigger.

-- ── Slugs ────────────────────────────────────────────────────────────────────
-- SQL twin of toSlug() in src/utils/slug.ts. It must give the same output as
-- that function, because existing /studio/:slug URLs are built with it. It was
-- checked against every studio and composer name in the catalog (0
-- mismatches). Note the JS strips only the ASCII apostrophe, so this does too.
CREATE OR REPLACE FUNCTION public.slugify(t text)
RETURNS text
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT trim(both '-' FROM regexp_replace(
           regexp_replace(
             regexp_replace(normalize(lower(t), NFD), '[̀-ͯ]', '', 'g'),
             '''', '', 'g'),
           '[^a-z0-9]+', '-', 'g'));
$$;

-- ── Tables ───────────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS studios (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug         TEXT NOT NULL UNIQUE,
  name         TEXT NOT NULL,
  parent_id    UUID REFERENCES studios(id) ON DELETE SET NULL,
  -- Page content, filled by a later enrichment pass (IGDB companies).
  igdb_id      INT UNIQUE,
  description  TEXT,
  logo_url     TEXT,
  country      TEXT,  -- ISO 3166-1 alpha-2
  founded_year INT,
  status       TEXT CHECK (status IN ('active', 'defunct', 'merged', 'renamed')),
  websites     JSONB NOT NULL DEFAULT '[]',  -- [{ "type": "official" | "wikipedia" | …, "url": "…" }]
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT studios_not_own_parent CHECK (parent_id IS DISTINCT FROM id)
);

CREATE INDEX IF NOT EXISTS studios_parent_id_idx ON studios(parent_id);

CREATE TABLE IF NOT EXISTS soundtrack_studios (
  soundtrack_id UUID NOT NULL REFERENCES soundtracks(id) ON DELETE CASCADE,
  -- RESTRICT: a studio with credits can't be deleted by accident. To merge
  -- two studios, repoint their credits first.
  studio_id     UUID NOT NULL REFERENCES studios(id) ON DELETE RESTRICT,
  role          TEXT NOT NULL CHECK (role IN ('developer', 'publisher', 'porting', 'supporting')),
  -- Credit order within a role. The developer at position 0 is the primary
  -- one, mirrored from soundtracks.studio by the trigger below.
  position      SMALLINT NOT NULL DEFAULT 0,
  PRIMARY KEY (soundtrack_id, studio_id, role)
);

CREATE INDEX IF NOT EXISTS soundtrack_studios_studio_idx
  ON soundtrack_studios(studio_id, role);

-- At most one primary developer per soundtrack.
CREATE UNIQUE INDEX IF NOT EXISTS soundtrack_studios_primary_uniq
  ON soundtrack_studios(soundtrack_id)
  WHERE role = 'developer' AND position = 0;

-- ── RLS: public read, writes only via service role / the trigger ────────────
ALTER TABLE studios ENABLE ROW LEVEL SECURITY;
ALTER TABLE soundtrack_studios ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'studios' AND policyname = 'public read') THEN
    CREATE POLICY "public read" ON studios FOR SELECT USING (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'soundtrack_studios' AND policyname = 'public read') THEN
    CREATE POLICY "public read" ON soundtrack_studios FOR SELECT USING (true);
  END IF;
END $$;

GRANT SELECT ON studios, soundtrack_studios TO anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON studios, soundtrack_studios FROM anon, authenticated;

-- ── Keep the primary developer credit in step with soundtracks.studio ───────
-- SECURITY DEFINER so the admin pages (authenticated, no write policy on the
-- new tables) can keep saving soundtracks as they do today. A studio is
-- matched by slug, so "Foo Inc" and "Foo, Inc." resolve to one row.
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

  INSERT INTO studios (slug, name) VALUES (v_slug, v_name)
  ON CONFLICT (slug) DO NOTHING;
  SELECT id INTO v_id FROM studios WHERE slug = v_slug;

  -- The studio may already hold a secondary developer credit (from
  -- enrichment); promote it rather than failing on the primary key.
  INSERT INTO soundtrack_studios (soundtrack_id, studio_id, role, position)
  VALUES (NEW.id, v_id, 'developer', 0)
  ON CONFLICT (soundtrack_id, studio_id, role) DO UPDATE SET position = 0;

  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS soundtracks_sync_primary_studio ON soundtracks;
CREATE TRIGGER soundtracks_sync_primary_studio
  AFTER INSERT OR UPDATE OF studio ON soundtracks
  FOR EACH ROW EXECUTE FUNCTION public.sync_primary_studio();

-- ── Backfill from the existing text column ───────────────────────────────────
INSERT INTO studios (slug, name)
SELECT DISTINCT ON (slugify(studio)) slugify(studio), btrim(studio)
  FROM soundtracks
 WHERE nullif(btrim(studio), '') IS NOT NULL
   AND lower(btrim(studio)) <> 'unknown'
   AND slugify(studio) <> ''
 ORDER BY slugify(studio), studio
ON CONFLICT (slug) DO NOTHING;

INSERT INTO soundtrack_studios (soundtrack_id, studio_id, role, position)
SELECT s.id, st.id, 'developer', 0
  FROM soundtracks s
  JOIN studios st ON st.slug = slugify(s.studio)
ON CONFLICT DO NOTHING;

-- ── Hierarchy ────────────────────────────────────────────────────────────────
-- Every (ancestor, descendant) pair, including each studio paired with
-- itself. UNION (not UNION ALL) also stops the recursion if a parent_id
-- cycle is ever introduced.
CREATE OR REPLACE VIEW public.studio_tree
WITH (security_invoker = true) AS
  WITH RECURSIVE t(ancestor_id, studio_id) AS (
    SELECT id, id FROM studios
    UNION
    SELECT t.ancestor_id, s.id
      FROM t JOIN studios s ON s.parent_id = t.studio_id
  )
  SELECT ancestor_id, studio_id FROM t;

-- Per-studio counts with divisions rolled up: soundtrack_count is distinct
-- games developed by the studio or any descendant, direct_count only the
-- studio's own credits. Developer credits only; publisher/porting credits
-- will get their own sections on the studio page.
CREATE OR REPLACE VIEW public.studio_stats
WITH (security_invoker = true) AS
  WITH rollup AS (
    SELECT t.ancestor_id AS studio_id,
           ss.soundtrack_id,
           bool_or(ss.studio_id = t.ancestor_id) AS direct
      FROM studio_tree t
      JOIN soundtrack_studios ss
        ON ss.studio_id = t.studio_id AND ss.role = 'developer'
     GROUP BY 1, 2
  )
  SELECT st.id,
         st.slug,
         st.name,
         st.parent_id,
         p.slug AS parent_slug,
         p.name AS parent_name,
         st.logo_url,
         count(r.soundtrack_id) AS soundtrack_count,
         count(r.soundtrack_id) FILTER (WHERE r.direct) AS direct_count,
         coalesce(sum(s.total_likes), 0) AS total_likes
    FROM studios st
    LEFT JOIN studios p ON p.id = st.parent_id
    LEFT JOIN rollup r ON r.studio_id = st.id
    LEFT JOIN soundtracks s ON s.id = r.soundtrack_id
   GROUP BY st.id, p.id;

GRANT SELECT ON public.studio_tree, public.studio_stats TO anon, authenticated;

-- ── Read functions ───────────────────────────────────────────────────────────
-- Search-dropdown suggestions, the studio counterpart of search_composers.
CREATE OR REPLACE FUNCTION public.search_studios(q text, p_limit int DEFAULT 5)
RETURNS TABLE(
  slug text,
  name text,
  parent_name text,
  logo_url text,
  soundtrack_count bigint
)
LANGUAGE sql
STABLE
AS $$
  SELECT slug, name, parent_name, logo_url, soundtrack_count
    FROM studio_stats
   WHERE soundtrack_count > 0
     AND unaccent(name) ILIKE '%' || unaccent(q) || '%'
   ORDER BY soundtrack_count DESC, name
   LIMIT p_limit;
$$;

-- A studio's soundtracks, including those of its divisions. Callers pick
-- columns and order through PostgREST (.select / .order on the rpc).
CREATE OR REPLACE FUNCTION public.studio_soundtracks(
  p_studio_id uuid,
  p_roles text[] DEFAULT ARRAY['developer']
)
RETURNS SETOF soundtracks
LANGUAGE sql
STABLE
AS $$
  SELECT s.*
    FROM soundtracks s
   WHERE s.id IN (
     SELECT ss.soundtrack_id
       FROM studio_tree t
       JOIN soundtrack_studios ss ON ss.studio_id = t.studio_id
      WHERE t.ancestor_id = p_studio_id
        AND ss.role = ANY (p_roles)
   );
$$;

GRANT EXECUTE ON FUNCTION public.search_studios(text, int) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.studio_soundtracks(uuid, text[]) TO anon, authenticated;
