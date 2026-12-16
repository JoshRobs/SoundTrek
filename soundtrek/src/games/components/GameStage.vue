<script setup lang="ts">
import { nextTick, useTemplateRef, watch } from "vue";
import type { GameMeta } from "@/games/catalog";
import { GAME_MODULES } from "@/games/registry";
import { createGameSession, provideGameSession } from "@/games/session";
import GameResultPanel from "./GameResultPanel.vue";

// One day's puzzle of one game — today's, or a past day from the archive.
// GameView keys this by date, so changing day builds a fresh session and game.
const props = defineProps<{ meta: GameMeta; dateKey: string; archive?: boolean }>();
const emit = defineEmits<{ newDay: [] }>();

const session = createGameSession(props.meta, props.dateKey, { archive: props.archive });
provideGameSession(session);
const mod = GAME_MODULES[props.meta.id];

// Finishing a puzzle brings its banner into view — on a phone it's otherwise
// below the fold. Only on finishing now, not when reopening a finished day.
const stageEl = useTemplateRef<HTMLElement>("stageEl");
watch(
  () => session.result.value,
  (now, before) => {
    if (!now || before) return;
    nextTick(() => {
      const target = stageEl.value?.querySelector(".banner") ?? stageEl.value?.querySelector(".result");
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    });
  },
);
</script>

<template>
  <div ref="stageEl" class="stage">
    <component :is="mod.component" v-if="mod" class="game-root" />
    <p v-else class="missing">This game isn't available right now.</p>
    <GameResultPanel v-if="session.result.value" :session="session" @new-day="emit('newDay')" />
  </div>
</template>

<style scoped>
/* On mobile the game fills the screen below the page header (GameView
   measures the space into --stage-min), so its dock rests at the bottom. */
.stage {
  display: flex;
  flex-direction: column;
}
.game-root {
  flex: 1;
}
@media (max-width: 700px) {
  .stage {
    min-height: var(--stage-min, auto);
  }
}

.missing {
  padding: 3rem 1rem;
  text-align: center;
  color: var(--text-muted);
}
</style>
