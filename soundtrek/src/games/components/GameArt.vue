<script setup lang="ts">
// A flat, two-tone preview of how each game plays, drawn in "ink" on the
// card's tint. Art is decorative (aria-hidden); the card text says it all.
// Hover animations live with each drawing and switch off for reduced motion.

import { useId } from "vue";

defineProps<{ id: string }>();
// Unique per instance: the same art can appear twice on a page.
const uid = useId();

// ── Earshot: a waveform with only the first second unlocked ─────────────────
const BAR_COUNT = 38;
const bars = Array.from({ length: BAR_COUNT }, (_, i) => {
  const h = 18 + Math.abs(Math.sin(i * 0.9) * 34 + Math.sin(i * 0.37) * 22 + Math.cos(i * 1.7) * 10);
  return { x: 24 + i * 7.3, h: Math.min(h, 84), on: i < 7 };
});
// Clip lengths 1, 2, 4, 7, 11 of 16 seconds — the segment breaks on the bar.
const TRACK_X = 74;
const TRACK_W = 222;
const ticks = [1, 2, 4, 7, 11].map((s) => TRACK_X + (s / 16) * TRACK_W);

// ── Low Res: the same cover, sharpening guess by guess ──────────────────────
// One little scene (title band, sky, sun, hills), pixelated the way the game
// does it — each pixel is the average of the scene beneath it — at three
// resolutions, each larger and sharper than the last.

/** Ink opacity of the scene at (u, v), both 0–1 across the cover. */
function scene(u: number, v: number): number {
  if (v < 0.17) {
    // Title band, with "lettering" knocked out of it.
    const letters = v > 0.06 && v < 0.12 && u > 0.12 && u < 0.88 && Math.floor(u * 16) % 3 !== 2;
    return letters ? 0.3 : 1;
  }
  if (v > 0.88) return 1;
  // Two mountain peaks.
  const ridge = Math.min(0.48 + Math.abs(u - 0.3) * 1.15, 0.6 + Math.abs(u - 0.8) * 1.15);
  if (v > ridge) return 0.82;
  const dx = u - 0.7;
  const dy = (v - 0.32) * 0.75;
  if (dx * dx + dy * dy < 0.016) return 0.7;
  return 0.08;
}

function pixelate(cols: number, rows: number) {
  const SUB = 5;
  const cells: { c: number; r: number; o: number }[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let sum = 0;
      for (let i = 0; i < SUB; i++)
        for (let j = 0; j < SUB; j++) sum += scene((c + (i + 0.5) / SUB) / cols, (r + (j + 0.5) / SUB) / rows);
      cells.push({ c, r, o: sum / (SUB * SUB) });
    }
  }
  return cells;
}

const FLOOR = 160; // covers stand on this line
const covers = [
  { x: 13, w: 72, cols: 3, used: 1 },
  { x: 103, w: 84, cols: 6, used: 3 },
  { x: 205, w: 102, cols: 12, used: 5 },
].map((f) => {
  const h = (f.w * 4) / 3;
  const rows = (f.cols * 4) / 3;
  const cw = f.w / f.cols;
  return {
    ...f,
    h,
    y: FLOOR - h,
    // +0.4 overlap so no hairline seams show between pixels.
    cells: pixelate(f.cols, rows).map((p) => ({ x: f.x + p.c * cw, y: FLOOR - h + p.r * cw, s: cw + 0.4, o: p.o })),
    pips: Array.from({ length: 6 }, (_, i) => ({ x: f.x + f.w / 2 - 25.5 + i * 9, on: i < f.used })),
  };
});
const chevrons = [94, 196];

// ── Credits Roll: a credits crawl, one name highlighted ─────────────────────
const creditRows = [
  { y: 22, role: 46, name: 92, o: 0.18 },
  { y: 44, role: 64, name: 70, o: 0.32 },
  { y: 66, role: 38, name: 104, o: 0.5 },
  { y: 134, role: 58, name: 84, o: 0.5 },
  { y: 156, role: 42, name: 110, o: 0.32 },
  { y: 178, role: 70, name: 64, o: 0.18 },
];

// ── Chronology: covers pinned to a timeline ─────────────────────────────────
const timeline = [
  { x: 52, top: 46, year: "'91" },
  { x: 106, top: 22, year: "'98" },
  { x: 160, top: 58, year: "'04" },
  { x: 214, top: 30, year: "'13" },
  { x: 268, top: 50, year: "'22" },
];
</script>

<template>
  <svg class="game-art" :class="`art-${id}`" viewBox="0 0 320 200" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
    <!-- Earshot -->
    <g v-if="id === 'earshot'">
      <rect
        v-for="(b, i) in bars"
        :key="i"
        class="bar"
        :style="{ animationDelay: `${(i % 9) * 0.09}s` }"
        :x="b.x"
        :y="88 - b.h / 2"
        width="4.2"
        :height="b.h"
        rx="2.1"
        fill="var(--ink)"
        :opacity="b.on ? 1 : 0.24"
      />
      <circle cx="44" cy="164" r="17" fill="var(--ink)" />
      <path d="M39 155.5v17l13.5-8.5z" fill="var(--tint)" />
      <rect :x="TRACK_X" y="160" :width="TRACK_W" height="8" rx="4" fill="var(--ink)" opacity="0.22" />
      <rect class="progress" :x="TRACK_X" y="160" :width="TRACK_W / 16" height="8" rx="4" fill="var(--ink)" />
      <rect v-for="t in ticks" :key="t" :x="t - 1" y="157" width="2" height="14" fill="var(--tint)" />
    </g>

    <!-- Low Res -->
    <g v-else-if="id === 'low-res'">
      <g v-for="(f, i) in covers" :key="f.cols" class="frame" :style="{ animationDelay: `${i * 0.15}s` }">
        <clipPath :id="`${uid}-clip-${i}`">
          <rect :x="f.x" :y="f.y" :width="f.w" :height="f.h" rx="4" />
        </clipPath>
        <g :clip-path="`url(#${uid}-clip-${i})`">
          <rect
            v-for="(p, j) in f.cells"
            :key="j"
            :x="p.x"
            :y="p.y"
            :width="p.s"
            :height="p.s"
            fill="var(--ink)"
            :opacity="p.o"
          />
        </g>
        <rect
          v-for="pip in f.pips"
          :key="pip.x"
          :x="pip.x"
          y="171"
          width="6"
          height="6"
          rx="1"
          fill="var(--ink)"
          :opacity="pip.on ? 1 : 0.22"
        />
      </g>
      <path
        v-for="x in chevrons"
        :key="x"
        :d="`M${x - 3} 108l6 6-6 6`"
        fill="none"
        stroke="var(--ink)"
        stroke-width="2.5"
        stroke-linecap="round"
        stroke-linejoin="round"
        opacity="0.55"
      />
    </g>

    <!-- Credits Roll -->
    <g v-else-if="id === 'credits-roll'">
      <g class="crawl">
        <g v-for="row in creditRows" :key="row.y" :opacity="row.o">
          <rect :x="150 - row.role" :y="row.y - 4" :width="row.role" height="8" rx="4" fill="var(--ink)" />
          <rect x="170" :y="row.y - 4" :width="row.name" height="8" rx="4" fill="var(--ink)" />
        </g>
      </g>
      <text x="150" y="105" text-anchor="end" class="credit-label" fill="var(--ink)">MUSIC BY</text>
      <rect x="164" y="86" width="132" height="28" rx="14" fill="var(--ink)" />
      <rect x="178" y="96" width="62" height="8" rx="4" fill="var(--tint)" />
      <circle cx="279" cy="100" r="8" fill="var(--tint)" />
      <path d="M275 100.5l3 3 5-6" fill="none" stroke="var(--ink)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
    </g>

    <!-- Chronology -->
    <g v-else-if="id === 'chronology'">
      <line x1="22" y1="150" x2="292" y2="150" stroke="var(--ink)" stroke-width="3" stroke-linecap="round" />
      <path d="M288 143l10 7-10 7" fill="none" stroke="var(--ink)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" />
      <g v-for="(t, i) in timeline" :key="t.x" class="pin" :style="{ animationDelay: `${i * 0.12}s` }">
        <line :x1="t.x" :y1="t.top + 52" :x2="t.x" y2="150" stroke="var(--ink)" stroke-width="2" />
        <rect :x="t.x - 19" :y="t.top" width="38" height="52" rx="4" fill="var(--ink)" />
        <rect :x="t.x - 12" :y="t.top + 34" width="24" height="5" rx="2.5" fill="var(--tint)" opacity="0.8" />
        <rect :x="t.x - 12" :y="t.top + 43" width="15" height="4" rx="2" fill="var(--tint)" opacity="0.5" />
        <circle :cx="t.x" cy="150" r="6" fill="var(--ink)" />
        <text :x="t.x" y="178" text-anchor="middle" class="year" fill="var(--ink)">{{ t.year }}</text>
      </g>
    </g>
  </svg>
</template>

<style scoped>
.game-art {
  display: block;
  width: 100%;
  height: 100%;
  --ink: #0b0b12;
}

.credit-label {
  font: 400 10px "Press Start 2P", monospace;
}

.year {
  font: 400 10px "Press Start 2P", monospace;
}

/* Hover motion — the card sets .is-hovered on the art's parent via :hover. */
.bar,
.frame,
.pin,
.crawl,
.progress {
  transform-box: fill-box;
  transform-origin: center;
}

@media (prefers-reduced-motion: no-preference) {
  :global(.game-card:hover) .bar {
    animation: eq 0.9s ease-in-out infinite alternate;
  }
  :global(.game-card:hover) .progress {
    transform-origin: left center;
    animation: unlock 1.8s ease-in-out infinite alternate;
  }
  :global(.game-card:hover) .frame {
    animation: bob 0.9s ease-in-out infinite alternate;
  }
  :global(.game-card:hover) .crawl {
    animation: crawl 2.4s ease-in-out infinite alternate;
  }
  :global(.game-card:hover) .pin {
    animation: bob 1s ease-in-out infinite alternate;
  }
}

@keyframes eq {
  to {
    transform: scaleY(0.55);
  }
}
@keyframes unlock {
  to {
    transform: scaleX(4);
  }
}
@keyframes crawl {
  to {
    transform: translateY(-10px);
  }
}
@keyframes bob {
  to {
    transform: translateY(-5px);
  }
}
</style>
