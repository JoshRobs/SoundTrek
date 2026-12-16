// The daily games, as data. This file is the source of truth for which games
// exist: the /games hub, the header badge, prerendered routes (vite.config.ts),
// the sitemap (scripts/generate-sitemap.ts) and the admin analytics all read
// it. Keep it dependency-free — it's imported from Node at build time.
//
// To add a game:
//   1. Add its entry here (id is its URL slug and its analytics/results key —
//      never rename a live game's id).
//   2. Build it under src/games/<id>/ — a component that uses useGameSession()
//      and a puzzle.ts that builds the day's puzzle.
//   3. Register both in src/games/registry.ts.

export type GameScoring =
  // Solved within `max` attempts; fewer is better. A loss is shown as "X".
  | { kind: "attempts"; max: number }
  // Points out of `max`; more is better. `passMark` and up counts as a win
  // (for streaks and the win rate).
  | { kind: "points"; max: number; passMark: number };

export interface GameMeta {
  id: string;
  name: string;
  /** One line for cards and the share text. */
  tagline: string;
  /** A sentence or two for the game page's meta description and the hub. */
  description: string;
  /** "How to play", one step per entry. */
  rules: string[];
  /** The headline game: featured first on the hub and badged in the header. */
  flagship?: boolean;
  /** "soon" games show on the hub as teasers and have no playable page. */
  status: "live" | "beta" | "soon";
  /** The date of puzzle #1 (YYYY-MM-DD). */
  launchDate: string;
  /** Card and highlight colour. */
  accent: string;
  /** Leads the share text. */
  emoji: string;
  scoring: GameScoring;
  /** Plays sound — the hub marks it so nobody's caught out in a quiet room. */
  audio?: boolean;
}

export const GAMES: GameMeta[] = [
  {
    id: "earshot",
    name: "Earshot",
    tagline: "Name the game from a second of its soundtrack.",
    description:
      "A daily video game music quiz. Hear a clip from a game's soundtrack and guess the game — every miss plays a little more.",
    rules: [
      "Press play to hear the first second of today's track.",
      "Guess the game it's from. Every wrong guess or skip unlocks a longer clip.",
      "Wrong guesses show what they share with the answer: console, era, composer, studio.",
      "You have six tries. Come back tomorrow for a new track.",
    ],
    flagship: true,
    status: "live",
    launchDate: "2026-12-16",
    accent: "#7c3aed",
    emoji: "🎧",
    scoring: { kind: "attempts", max: 6 },
    audio: true,
  },
  {
    id: "low-res",
    name: "Low Res",
    tagline: "Guess the game from its cover art, one pixel at a time.",
    description:
      "A daily cover art puzzle. The box art starts as a blur of giant pixels and sharpens with every guess.",
    rules: [
      "Today's cover art starts heavily pixelated.",
      "Guess the game. Each miss or skip sharpens the image.",
      "Wrong guesses show what they share with the answer.",
      "You have six tries.",
    ],
    status: "live",
    launchDate: "2026-12-16",
    accent: "#0891b2",
    emoji: "👾",
    scoring: { kind: "attempts", max: 6 },
  },
  {
    id: "credits-roll",
    name: "Credits Roll",
    tagline: "Five games. Who wrote the music?",
    description:
      "A daily composer quiz. Five games, four names each — pick the composer who scored it.",
    rules: [
      "You'll see five games, one at a time.",
      "Pick the composer who worked on each soundtrack from four names.",
      "Score a point for each one you get right. Three or more keeps your streak alive.",
    ],
    status: "live",
    launchDate: "2026-12-16",
    accent: "#059669",
    emoji: "🎼",
    scoring: { kind: "points", max: 5, passMark: 3 },
  },
  {
    id: "chronology",
    name: "Chronology",
    tagline: "Put five soundtracks in release order.",
    description:
      "A daily timeline puzzle. Sort five game soundtracks from oldest to newest in three tries or fewer.",
    rules: [
      "Arrange the five soundtracks from oldest (top) to newest (bottom).",
      "Submit to check. Soundtracks in the right place lock in green.",
      "You have three tries to get the whole order right.",
    ],
    status: "live",
    launchDate: "2026-12-16",
    accent: "#d97706",
    emoji: "📅",
    scoring: { kind: "attempts", max: 3 },
  },
];

export const PLAYABLE_GAMES = GAMES.filter((g) => g.status !== "soon");

export function getGame(id: string): GameMeta | undefined {
  return GAMES.find((g) => g.id === id);
}

export const FLAGSHIP_GAME: GameMeta =
  GAMES.find((g) => g.flagship) ?? GAMES[0];
