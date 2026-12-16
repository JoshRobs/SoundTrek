<script setup lang="ts">
import { computed } from "vue";
import { RouterLink } from "vue-router";
import type { Soundtrack } from "@/types/soundtrack";
import { useSoundtrackStore } from "@/stores/soundtracks";
import { useGameSession } from "@/games/session";
import { realComposers } from "@/games/puzzles";
import { toSlug } from "@/utils/slug";
import ConsoleBadge from "./ConsoleBadge.vue";
import YearBadge from "./YearBadge.vue";

const props = defineProps<{
  soundtrack: Soundtrack;
  /** The track that played, shown under the title. */
  detail?: string;
  compact?: boolean;
}>();

const store = useSoundtrackStore();
const session = useGameSession();

const cover = computed(() => props.soundtrack.cover_image_url_hd || props.soundtrack.cover_image_url);
const composers = computed(() => realComposers(props.soundtrack).slice(0, 3));
const link = computed(() => `/soundtrack/${props.soundtrack.slug ?? props.soundtrack.id}`);

// These clicks are how the games feed the rest of the site — tracked so the
// admin can see whether puzzles send people to the music.
function play() {
  store.setNowPlaying(props.soundtrack);
  session.track("answer_play", { soundtrack_id: props.soundtrack.id });
}
function opened() {
  session.track("answer_open", { soundtrack_id: props.soundtrack.id });
}
</script>

<template>
  <div class="answer" :class="{ compact, 'gx-frame': !compact }">
    <div v-if="!compact && cover" class="backdrop" :style="{ backgroundImage: `url(${cover})` }" aria-hidden="true" />
    <img v-if="cover" class="cover" :src="cover" :alt="`${soundtrack.game_title} cover art`" loading="lazy" />

    <div class="body">
      <RouterLink :to="link" class="title" @click="opened">{{ soundtrack.game_title }}</RouterLink>

      <template v-if="compact">
        <p class="meta">
          {{ soundtrack.release_year }} · {{ soundtrack.console }}
          <template v-if="composers.length">
            ·
            <template v-for="(c, i) in composers" :key="c">
              <RouterLink :to="`/composer/${toSlug(c)}`" class="composer">{{ c }}</RouterLink
              ><span v-if="i < composers.length - 1">, </span>
            </template>
          </template>
        </p>
      </template>

      <template v-else>
        <p v-if="detail" class="detail">
          <span class="detail-label gx-pixel">Track</span>
          <span class="detail-text">{{ detail }}</span>
        </p>
        <div class="badges">
          <ConsoleBadge :console="soundtrack.console" />
          <YearBadge :year="soundtrack.release_year" />
        </div>
        <p v-if="composers.length" class="composers">
          <span class="detail-label gx-pixel">Music</span>
          <span>
            <template v-for="(c, i) in composers" :key="c">
              <RouterLink :to="`/composer/${toSlug(c)}`" class="composer">{{ c }}</RouterLink
              ><span v-if="i < composers.length - 1">, </span>
            </template>
          </span>
        </p>
        <div class="actions">
          <button class="gx-btn" @click="play">
            <svg width="10" height="12" viewBox="0 0 5 6" aria-hidden="true">
              <path d="M0 0h1v6H0zM1 1h1v4H1zM2 1h1v4H2zM3 2h1v2H3zM4 2.5h1v1H4z" fill="currentColor" />
            </svg>
            Play soundtrack
          </button>
          <RouterLink :to="link" class="gx-btn gx-btn--ghost" @click="opened">View</RouterLink>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.answer {
  --gx-frame: color-mix(in srgb, var(--game-accent, var(--accent)) 70%, #000);
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  gap: 1.25rem;
  align-items: center;
  padding: 1.25rem;
  background: #0d0d15;
}

.backdrop {
  position: absolute;
  inset: -30px;
  z-index: -2;
  background-size: cover;
  background-position: center 30%;
  filter: blur(14px) saturate(1.6);
  opacity: 0.95;
}
.backdrop::after {
  content: "";
  position: absolute;
  inset: 0;
  background:
    repeating-linear-gradient(0deg, rgba(0, 0, 0, 0.18) 0 1px, transparent 1px 3px),
    linear-gradient(90deg, rgba(11, 11, 18, 0.35), rgba(11, 11, 18, 0.78) 50%, rgba(11, 11, 18, 0.6));
}

.cover {
  width: 120px;
  aspect-ratio: 3 / 4;
  object-fit: cover;
  flex-shrink: 0;
  box-shadow:
    0 0 0 3px #000,
    6px 6px 0 0 #000;
}

.body {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.55rem;
}

.title {
  font-family: "Bebas Neue", sans-serif;
  font-size: 2.1rem;
  letter-spacing: 0.03em;
  line-height: 1;
  color: var(--text-primary);
  text-decoration: none;
  text-shadow: 3px 3px 0 #000;
}
.title:hover {
  color: var(--game-accent, var(--accent-light));
}

.detail,
.composers {
  display: flex;
  align-items: baseline;
  gap: 0.6rem;
  font-size: 0.9rem;
  color: var(--text-primary);
}

.detail-label {
  flex-shrink: 0;
  font-size: 0.45rem;
  color: var(--game-accent, var(--accent-light));
  text-transform: uppercase;
}

.detail-text {
  min-width: 0;
}

.badges {
  display: flex;
  flex-wrap: wrap;
  gap: 0.45rem;
}

.composers {
  font-size: 0.85rem;
}

.composer {
  color: var(--text-secondary);
  text-decoration: none;
}
.composer:hover {
  color: var(--text-primary);
  text-decoration: underline;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.9rem;
  margin-top: 0.4rem;
  padding: 3px;
}

/* ── Compact: a summary row (Credits Roll, Chronology) ─────────────────────── */
.compact {
  gap: 0.85rem;
  padding: 0.6rem 0.75rem;
  border: 1px solid var(--border);
  background: var(--surface);
}
.compact .cover {
  width: 44px;
  box-shadow:
    0 0 0 2px #000,
    3px 3px 0 0 #000;
}
.compact .body {
  gap: 0.2rem;
}
.compact .title {
  font-family: inherit;
  font-size: 0.95rem;
  font-weight: 700;
  letter-spacing: 0;
  text-shadow: none;
}
.meta {
  font-size: 0.8rem;
  color: var(--text-muted);
}

@media (max-width: 520px) {
  .answer:not(.compact) {
    flex-direction: column;
    align-items: flex-start;
  }
  .cover {
    width: 96px;
  }
  .title {
    font-size: 1.8rem;
  }
}
</style>
