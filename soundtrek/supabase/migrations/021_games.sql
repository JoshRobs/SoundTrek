-- SoundTrek 021: daily games.
--
-- The games themselves live in the frontend (src/games/): each one builds its
-- daily puzzle deterministically from the soundtrack catalog, so no puzzle
-- rows are needed for a game to run. This migration adds what the games share:
--
--   daily_puzzles   optional hand-picked puzzles. A row for (game, date)
--                   replaces that day's generated puzzle; payload is the
--                   game's own shape (see each game's puzzle.ts).
--   game_results    a signed-in player's finished puzzles — one row per
--                   (user, game, date). Anonymous players keep the same rows
--                   in localStorage; they're pushed up on sign-in
--                   (src/games/results.ts), like likes and listen history.
--                   archive marks a past day played from the archive (a
--                   signed-in feature); those don't count toward streaks.
--   game_events     first-party, per-game analytics. Insert-only for the
--                   public; read by the admin through the functions below.
--
--   game_puzzle_stats(game, date)   public: how many played / solved a
--                                   puzzle, for the result screen.
--   admin_game_summary(from, to)    admin: per-game funnel over a range.
--   admin_game_daily(game, from, to) admin: the same, per day.
--
-- game_id is the game's slug in src/games/catalog.ts. There's no games
-- table: the catalog in code is the source of truth, and a CHECK keeps ids
-- slug-shaped.

-- ── daily_puzzles ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.daily_puzzles (
  game_id     text        NOT NULL CHECK (game_id ~ '^[a-z0-9-]{1,40}$'),
  puzzle_date date        NOT NULL,
  payload     jsonb       NOT NULL DEFAULT '{}'::jsonb,
  note        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (game_id, puzzle_date)
);

ALTER TABLE public.daily_puzzles ENABLE ROW LEVEL SECURITY;

-- The public may read today's puzzle, and tomorrow's: players east of UTC
-- reach tomorrow's date first. Anything later is the admin's.
CREATE POLICY "daily_puzzles_read_current" ON public.daily_puzzles
  FOR SELECT USING (
    puzzle_date <= current_date + 1
    OR coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin'
  );

CREATE POLICY "daily_puzzles_admin_write" ON public.daily_puzzles
  FOR ALL
  USING (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin')
  WITH CHECK (coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin');

-- ── game_results ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.game_results (
  user_id      uuid        NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  game_id      text        NOT NULL CHECK (game_id ~ '^[a-z0-9-]{1,40}$'),
  puzzle_date  date        NOT NULL,
  won          boolean     NOT NULL,
  -- Attempts used (lower is better) or points (higher is better), per the
  -- game's scoring in the catalog.
  score        int         NOT NULL CHECK (score BETWEEN 0 AND 1000),
  -- The share grid and any game-specific detail, for showing a past result.
  detail       jsonb       NOT NULL DEFAULT '{}'::jsonb
                           CHECK (pg_column_size(detail) <= 4096),
  -- Played after its day, from the archive.
  archive      boolean     NOT NULL DEFAULT false,
  completed_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id, puzzle_date)
);

CREATE INDEX IF NOT EXISTS game_results_game_date
  ON public.game_results (game_id, puzzle_date);

ALTER TABLE public.game_results ENABLE ROW LEVEL SECURITY;

CREATE POLICY "game_results_select_own" ON public.game_results
  FOR SELECT USING (auth.uid() = user_id);

CREATE POLICY "game_results_insert_own" ON public.game_results
  FOR INSERT WITH CHECK (auth.uid() = user_id);

-- No UPDATE policy: a finished puzzle stays finished. The client upserts
-- with ignoreDuplicates, so a replayed sync is a no-op rather than an error.

CREATE POLICY "game_results_delete_own" ON public.game_results
  FOR DELETE USING (auth.uid() = user_id);

-- ── game_events ──────────────────────────────────────────────────────────────
-- One row per analytics event. session_id is a random id the browser keeps in
-- localStorage (no fingerprinting, nothing personal); user_id is filled from
-- the JWT when the player is signed in and can't be set to anyone else.
CREATE TABLE IF NOT EXISTS public.game_events (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id     text        NOT NULL CHECK (game_id ~ '^[a-z0-9-]{1,40}$'),
  event       text        NOT NULL CHECK (event ~ '^[a-z_]{1,32}$'),
  puzzle_date date,
  session_id  text        NOT NULL CHECK (length(session_id) BETWEEN 8 AND 64),
  user_id     uuid        DEFAULT auth.uid(),
  props       jsonb       NOT NULL DEFAULT '{}'::jsonb
                          CHECK (pg_column_size(props) <= 2048),
  created_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS game_events_game_time
  ON public.game_events (game_id, created_at);
CREATE INDEX IF NOT EXISTS game_events_puzzle
  ON public.game_events (game_id, puzzle_date, event);

ALTER TABLE public.game_events ENABLE ROW LEVEL SECURITY;

-- Anyone may record an event, only as themselves. No SELECT policy: raw
-- events are read through the admin functions below.
CREATE POLICY "game_events_insert" ON public.game_events
  FOR INSERT WITH CHECK (user_id IS NOT DISTINCT FROM auth.uid());

REVOKE SELECT, UPDATE, DELETE ON public.game_events FROM anon, authenticated;
GRANT INSERT ON public.game_events TO anon, authenticated;

-- ── is_admin ─────────────────────────────────────────────────────────────────
-- require_admin() (migration 019) raises a studio-specific message, so the
-- game functions check the claim themselves.
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SET search_path = public
AS $$
  SELECT coalesce(auth.jwt() -> 'app_metadata' ->> 'role', '') = 'admin';
$$;

GRANT EXECUTE ON FUNCTION public.is_admin() TO anon, authenticated, service_role;

-- ── game_puzzle_stats ────────────────────────────────────────────────────────
-- Aggregates only — safe to expose. Counts each browser once (its first
-- completion), so a player who clears storage and replays doesn't count twice
-- on the same device.
CREATE OR REPLACE FUNCTION public.game_puzzle_stats(p_game_id text, p_puzzle_date date)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  WITH done AS (
    SELECT DISTINCT ON (session_id)
           (props ->> 'won')::boolean AS won,
           (props ->> 'score')::int   AS score
      FROM game_events
     WHERE game_id = p_game_id
       AND puzzle_date = p_puzzle_date
       AND event = 'complete'
     ORDER BY session_id, created_at
  )
  SELECT jsonb_build_object(
    'players', (SELECT count(*) FROM done),
    'wins',    (SELECT count(*) FROM done WHERE won),
    'scores',  coalesce(
      (SELECT jsonb_object_agg(score, n)
         FROM (SELECT score, count(*) AS n FROM done WHERE score IS NOT NULL GROUP BY score) s),
      '{}'::jsonb)
  );
$$;

GRANT EXECUTE ON FUNCTION public.game_puzzle_stats(text, date) TO anon, authenticated, service_role;

-- ── admin_game_summary ───────────────────────────────────────────────────────
-- Per-game funnel over [p_from, p_to] (dates of created_at, UTC):
--   views → sessions that opened the game page
--   starts → sessions that made a first move
--   completes / wins → sessions that finished / solved a puzzle
--   answer_plays / answer_opens → clicks from a revealed answer through to
--   the soundtrack (play it / open its page): the games' pull on the catalog
CREATE OR REPLACE FUNCTION public.admin_game_summary(p_from date, p_to date)
RETURNS TABLE (
  game_id          text,
  views            bigint,
  visitors         bigint,
  starters         bigint,
  completers       bigint,
  winners          bigint,
  avg_score        numeric,
  shares           bigint,
  signed_in        bigint,
  returning_players bigint,
  answer_plays     bigint,
  answer_opens     bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF NOT is_admin() AND coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Only the admin can read game analytics' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH ev AS (
    SELECT e.* FROM game_events e
     WHERE e.created_at >= p_from::timestamptz
       AND e.created_at <  (p_to + 1)::timestamptz
  ),
  completions AS (
    SELECT DISTINCT ON (e.game_id, e.session_id, e.puzzle_date)
           e.game_id, e.session_id,
           (e.props ->> 'won')::boolean AS won,
           (e.props ->> 'score')::numeric AS score
      FROM ev e
     WHERE e.event = 'complete'
     ORDER BY e.game_id, e.session_id, e.puzzle_date, e.created_at
  ),
  -- Players who completed puzzles on two or more different days in range.
  repeaters AS (
    SELECT e.game_id, e.session_id
      FROM ev e
     WHERE e.event = 'complete'
     GROUP BY e.game_id, e.session_id
    HAVING count(DISTINCT e.puzzle_date) > 1
  )
  SELECT g.game_id,
         count(*) FILTER (WHERE g.event = 'view'),
         count(DISTINCT g.session_id) FILTER (WHERE g.event = 'view'),
         count(DISTINCT g.session_id) FILTER (WHERE g.event = 'start'),
         (SELECT count(DISTINCT c.session_id) FROM completions c WHERE c.game_id = g.game_id),
         (SELECT count(DISTINCT c.session_id) FROM completions c WHERE c.game_id = g.game_id AND c.won),
         (SELECT round(avg(c.score), 2) FROM completions c WHERE c.game_id = g.game_id),
         count(*) FILTER (WHERE g.event = 'share'),
         count(DISTINCT g.user_id) FILTER (WHERE g.user_id IS NOT NULL),
         (SELECT count(*) FROM repeaters r WHERE r.game_id = g.game_id),
         count(*) FILTER (WHERE g.event = 'answer_play'),
         count(*) FILTER (WHERE g.event = 'answer_open')
    FROM ev g
   GROUP BY g.game_id
   ORDER BY g.game_id;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_game_summary(date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_game_summary(date, date) TO authenticated, service_role;

-- ── admin_game_daily ─────────────────────────────────────────────────────────
-- One row per day for one game: visitors, starters, completers, winners,
-- average score and shares. Days with no events are included (as zeros) so
-- the admin table has no gaps.
CREATE OR REPLACE FUNCTION public.admin_game_daily(p_game_id text, p_from date, p_to date)
RETURNS TABLE (
  day        date,
  visitors   bigint,
  starters   bigint,
  completers bigint,
  winners    bigint,
  avg_score  numeric,
  shares     bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
  IF NOT is_admin() AND coalesce(auth.role(), '') <> 'service_role' THEN
    RAISE EXCEPTION 'Only the admin can read game analytics' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  WITH days AS (
    SELECT d::date AS day FROM generate_series(p_from, p_to, interval '1 day') d
  ),
  ev AS (
    SELECT e.*, (e.created_at AT TIME ZONE 'UTC')::date AS day
      FROM game_events e
     WHERE e.game_id = p_game_id
       AND e.created_at >= p_from::timestamptz
       AND e.created_at <  (p_to + 1)::timestamptz
  ),
  completions AS (
    SELECT DISTINCT ON (e.day, e.session_id)
           e.day, e.session_id,
           (e.props ->> 'won')::boolean AS won,
           (e.props ->> 'score')::numeric AS score
      FROM ev e
     WHERE e.event = 'complete'
     ORDER BY e.day, e.session_id, e.created_at
  )
  SELECT d.day,
         (SELECT count(DISTINCT e.session_id) FROM ev e WHERE e.day = d.day AND e.event = 'view'),
         (SELECT count(DISTINCT e.session_id) FROM ev e WHERE e.day = d.day AND e.event = 'start'),
         (SELECT count(*) FROM completions c WHERE c.day = d.day),
         (SELECT count(*) FROM completions c WHERE c.day = d.day AND c.won),
         (SELECT round(avg(c.score), 2) FROM completions c WHERE c.day = d.day),
         (SELECT count(*) FROM ev e WHERE e.day = d.day AND e.event = 'share')
    FROM days d
   ORDER BY d.day DESC;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.admin_game_daily(text, date, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_game_daily(text, date, date) TO authenticated, service_role;
