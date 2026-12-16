// The contract between the game page (GameStage) and a game component.
//
// GameStage creates a session for (game, date) and provides it; the game
// calls useGameSession() and reports back through it:
//
//   session.start()            on the player's first move (analytics funnel)
//   session.track(event, ...)  any game-specific analytics event
//   session.complete(outcome)  once, when the puzzle is over
//
// The page handles everything common to every game — the result panel,
// stats, sharing, the countdown to tomorrow — from session.result.

import { computed, inject, provide, type ComputedRef, type InjectionKey } from "vue";
import type { GameMeta } from "./catalog";
import { puzzleNumber } from "./daily";
import { flushGameEvents, trackGameEvent, type GameEventProps } from "./analytics";
import { markStarted, recordResult, useGameResults, type GameResult } from "./results";

export interface GameOutcome {
  won: boolean;
  /** Attempts used or points scored, per the game's scoring. */
  score: number;
  /** Emoji grid for the share text — one or more lines. */
  grid: string;
  /** Anything else worth keeping with the result (small; it's stored). */
  detail?: Record<string, unknown>;
}

export interface GameSession {
  meta: GameMeta;
  dateKey: string;
  puzzleNumber: number;
  /** A past day, played from the archive (signed-in players only). */
  archive: boolean;
  /** Today's finished result, once there is one (including from a past visit). */
  result: ComputedRef<GameResult | null>;
  start(): void;
  track(event: string, props?: GameEventProps): void;
  complete(outcome: GameOutcome): void;
}

const KEY: InjectionKey<GameSession> = Symbol("game-session");

export function createGameSession(
  meta: GameMeta,
  dateKey: string,
  opts: { archive?: boolean } = {},
): GameSession {
  const archive = !!opts.archive;
  const { results } = useGameResults();
  const result = computed(() => results.value[meta.id]?.[dateKey] ?? null);
  let started = false;

  const track = (event: string, props: GameEventProps = {}) =>
    trackGameEvent(meta.id, event, dateKey, archive ? { ...props, archive: true } : props);

  const session: GameSession = {
    meta,
    dateKey,
    puzzleNumber: puzzleNumber(meta, dateKey),
    archive,
    result,
    start() {
      if (started || result.value) return;
      started = true;
      markStarted(meta.id, dateKey);
      track("start");
    },
    track,
    complete(outcome) {
      if (result.value) return; // already finished — e.g. a double submit
      recordResult(meta.id, dateKey, {
        won: outcome.won,
        score: outcome.score,
        detail: { ...(outcome.detail ?? {}), grid: outcome.grid },
        completedAt: new Date().toISOString(),
        archive,
      });
      track("complete", { won: outcome.won, score: outcome.score });
      // Send now, so the result screen's community stats include this player.
      flushGameEvents();
    },
  };
  return session;
}

export function provideGameSession(session: GameSession) {
  provide(KEY, session);
}

export function useGameSession(): GameSession {
  const session = inject(KEY);
  if (!session) throw new Error("useGameSession() used outside a game page");
  return session;
}

/** The text a result shares as: title line, grid, link. */
export function shareText(session: GameSession, r: GameResult): string {
  const { meta } = session;
  const score =
    meta.scoring.kind === "attempts"
      ? `${r.won ? r.score : "X"}/${meta.scoring.max}`
      : `${r.score}/${meta.scoring.max}`;
  const number = session.puzzleNumber > 0 ? ` #${session.puzzleNumber}` : "";
  return [
    `${meta.emoji} SoundTrek ${meta.name}${number} — ${score}`,
    r.detail.grid ?? "",
    `https://soundtrek.app/games/${meta.id}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Native share sheet on mobile, clipboard elsewhere. */
export async function shareResultText(text: string): Promise<"shared" | "copied" | "failed"> {
  const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  if (mobile && typeof navigator.share === "function") {
    try {
      await navigator.share({ text });
      return "shared";
    } catch {
      /* dismissed — fall through to copying */
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    return "copied";
  } catch {
    return "failed";
  }
}
