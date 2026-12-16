// Code for each game in catalog.ts: its component (lazy-loaded — each game is
// its own chunk, so the hub and the rest of the site don't pay for them) and
// its puzzle preview for the admin.

import { defineAsyncComponent, type Component } from "vue";
import type { Soundtrack } from "@/types/soundtrack";
import * as earshot from "./earshot/puzzle";
import * as lowRes from "./low-res/puzzle";
import * as creditsRoll from "./credits-roll/puzzle";
import * as chronology from "./chronology/puzzle";

export interface GameModule {
  component: Component;
  /** One line describing a day's answer, for the admin's schedule. */
  preview: (catalog: Soundtrack[], dateKey: string, override: unknown) => string;
  /** The shape of a daily_puzzles override, shown in the admin editor. */
  overrideExample: unknown;
}

export const GAME_MODULES: Record<string, GameModule> = {
  earshot: {
    component: defineAsyncComponent(() => import("./earshot/EarshotGame.vue")),
    preview: earshot.preview,
    overrideExample: earshot.OVERRIDE_EXAMPLE,
  },
  "low-res": {
    component: defineAsyncComponent(() => import("./low-res/LowResGame.vue")),
    preview: lowRes.preview,
    overrideExample: lowRes.OVERRIDE_EXAMPLE,
  },
  "credits-roll": {
    component: defineAsyncComponent(() => import("./credits-roll/CreditsRollGame.vue")),
    preview: creditsRoll.preview,
    overrideExample: creditsRoll.OVERRIDE_EXAMPLE,
  },
  chronology: {
    component: defineAsyncComponent(() => import("./chronology/ChronologyGame.vue")),
    preview: chronology.preview,
    overrideExample: chronology.OVERRIDE_EXAMPLE,
  },
};
