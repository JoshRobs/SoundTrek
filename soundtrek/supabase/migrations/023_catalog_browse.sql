-- SoundTrek: server-side browsing for the Catalog page, which used to load the
-- whole soundtracks table and group it client-side. The page now asks for one
-- page of rows at a time, filtered by first letter and/or a search term.

-- Every soundtrack with the derived columns the catalog filters and sorts on.
-- Columns are listed rather than s.* so a column added to soundtracks later
-- doesn't make CREATE OR REPLACE VIEW fail; they match SOUNDTRACK_LIST_COLUMNS
-- in src/lib/supabase.ts.
--   sort_title   accent- and case-insensitive title, for A–Z ordering
--   letter       'A'–'Z' by the title's first letter (accents stripped, so
--                "Ōkami" files under O), '#' for anything else
--   search_text  title, studio and composers, lowercased and unaccented
CREATE OR REPLACE VIEW public.catalog_entries
WITH (security_invoker = true) AS
  SELECT s.id,
         s.slug,
         s.game_title,
         s.studio,
         s.composers,
         s.console,
         s.release_year,
         s.cover_image_url,
         s.cover_image_url_hd,
         s.youtube_playlist_id,
         s.youtube_video_id,
         s.source_type,
         s.spotify_id,
         s.spotify_type,
         s.streaming_links,
         s.genre_tags,
         s.theme_tags,
         s.likes,
         s.rating_count,
         s.total_likes,
         s.created_at,
         lower(unaccent(s.game_title)) AS sort_title,
         CASE WHEN unaccent(s.game_title) ~* '^[a-z]'
              THEN upper(left(unaccent(s.game_title), 1))
              ELSE '#'
         END AS letter,
         lower(unaccent(
           s.game_title || ' ' ||
           coalesce(s.studio, '') || ' ' ||
           coalesce(array_to_string(s.composers, ' '), '')
         )) AS search_text
    FROM soundtracks s;

GRANT SELECT ON public.catalog_entries TO anon, authenticated;

-- Catalog rows matching a search term (all rows when q is null or blank).
-- Callers narrow, order and page through PostgREST:
--   .rpc('catalog_search', { q }, { count: 'exact' })
--     .eq('letter', 'B').order('sort_title').range(0, 47)
-- LIKE wildcards in q are escaped, so "100%" matches literally.
CREATE OR REPLACE FUNCTION public.catalog_search(q text DEFAULT NULL)
RETURNS SETOF catalog_entries
LANGUAGE sql
STABLE
AS $$
  SELECT *
    FROM catalog_entries
   WHERE coalesce(btrim(q), '') = ''
      OR search_text LIKE '%' || replace(replace(replace(
           lower(unaccent(btrim(q))),
           '\', '\\'), '%', '\%'), '_', '\_') || '%';
$$;

-- How many matches each letter has, for the letter bar. Letters with none
-- are simply absent.
CREATE OR REPLACE FUNCTION public.catalog_letter_counts(q text DEFAULT NULL)
RETURNS TABLE(letter text, count bigint)
LANGUAGE sql
STABLE
AS $$
  SELECT letter, count(*)
    FROM catalog_search(q)
   GROUP BY letter;
$$;

GRANT EXECUTE ON FUNCTION public.catalog_search(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.catalog_letter_counts(text) TO anon, authenticated;
