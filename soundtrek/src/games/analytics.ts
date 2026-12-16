// First-party, per-game analytics → the game_events table (migration 021).
//
// Events are queued and sent in small batches straight to PostgREST with
// fetch(..., { keepalive: true }), so the last events of a visit still arrive
// when the tab is closed mid-game. Each browser gets a random session id in
// localStorage — no fingerprinting, nothing personal; signed-in players are
// also tagged with their user id by the database (from the JWT).
//
// Standard events (the admin dashboard's funnel is built on these):
//   view      the game page was opened
//   start     the player made their first move on a puzzle
//   complete  the puzzle finished — props { won, score }
//   share     the result was shared — props { method }
// Games may send their own events too (e.g. guess, skip, clip_error); names are
// lowercase snake_case, props a small flat object.
//
// Nothing is sent from the dev server (set VITE_GAME_ANALYTICS_DEV=true to
// test the pipeline locally) or during prerender.

import { supabase } from "@/lib/supabase";

const SESSION_KEY = "soundtrek:anon-id";
const FLUSH_DELAY_MS = 3000;
const MAX_BATCH = 50;

export type GameEventProps = Record<string, string | number | boolean | null>;

interface QueuedEvent {
  game_id: string;
  event: string;
  puzzle_date: string | null;
  session_id: string;
  props: GameEventProps;
}

const enabled =
  !import.meta.env.SSR &&
  !!import.meta.env.VITE_SUPABASE_URL &&
  (!import.meta.env.DEV || import.meta.env.VITE_GAME_ANALYTICS_DEV === "true");

const queue: QueuedEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let accessToken: string | null = null;
let listenersAttached = false;

function sessionId(): string {
  try {
    let id = localStorage.getItem(SESSION_KEY);
    if (!id) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
      localStorage.setItem(SESSION_KEY, id);
    }
    return id;
  } catch {
    return "no-storage-session";
  }
}

function attachListeners() {
  if (listenersAttached) return;
  listenersAttached = true;
  // Keep the token at hand: a pagehide flush can't wait on getSession().
  supabase.auth.getSession().then(({ data }) => {
    accessToken = data.session?.access_token ?? null;
  });
  supabase.auth.onAuthStateChange((_event, session) => {
    accessToken = session?.access_token ?? null;
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushGameEvents();
  });
  window.addEventListener("pagehide", () => flushGameEvents());
}

export function trackGameEvent(
  gameId: string,
  event: string,
  puzzleDate: string | null,
  props: GameEventProps = {},
) {
  if (import.meta.env.DEV) {
    console.debug(`[games] ${gameId}.${event}`, puzzleDate, props);
  }
  if (!enabled) return;
  attachListeners();
  queue.push({
    game_id: gameId,
    event,
    puzzle_date: puzzleDate,
    session_id: sessionId(),
    props,
  });
  if (queue.length >= MAX_BATCH) flushGameEvents();
  else if (!timer) timer = setTimeout(flushGameEvents, FLUSH_DELAY_MS);
}

export function flushGameEvents() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!enabled || queue.length === 0) return;
  const batch = queue.splice(0, MAX_BATCH);
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  fetch(`${import.meta.env.VITE_SUPABASE_URL}/rest/v1/game_events`, {
    method: "POST",
    keepalive: true,
    headers: {
      apikey: anonKey,
      Authorization: `Bearer ${accessToken ?? anonKey}`,
      "Content-Type": "application/json",
      // missing=default: columns not sent (user_id, id, created_at) take
      // their database defaults — user_id comes from the JWT.
      Prefer: "return=minimal, missing=default",
    },
    body: JSON.stringify(batch),
  }).catch(() => {
    /* analytics are best-effort — never surface a failure to the player */
  });
  if (queue.length) flushGameEvents();
}
