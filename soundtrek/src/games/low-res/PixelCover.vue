<script setup lang="ts">
import { onMounted, ref, useTemplateRef, watch } from "vue";

// Draws an image as big square pixels: scaled down to `columns` across, then
// back up with smoothing off. The canvas is never read back, so cross-origin
// cover art (IGDB) draws fine without CORS.
const props = defineProps<{
  src: string;
  /** Pixels across; null shows the image at full resolution. */
  columns: number | null;
  alt: string;
}>();

const canvas = useTemplateRef<HTMLCanvasElement>("canvas");
const loaded = ref(false);
const failed = ref(false);
let img: HTMLImageElement | null = null;

const WIDTH = 300;
const HEIGHT = 400; // covers are 3:4

function draw() {
  const el = canvas.value;
  if (!el || !img || !loaded.value) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  el.width = WIDTH * dpr;
  el.height = HEIGHT * dpr;
  const ctx = el.getContext("2d");
  if (!ctx) return;

  if (props.columns === null) {
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(img, 0, 0, el.width, el.height);
    return;
  }
  const cols = Math.max(2, props.columns);
  const rows = Math.max(2, Math.round((cols * HEIGHT) / WIDTH));
  const small = document.createElement("canvas");
  small.width = cols;
  small.height = rows;
  const sctx = small.getContext("2d");
  if (!sctx) return;
  sctx.imageSmoothingEnabled = true;
  sctx.drawImage(img, 0, 0, cols, rows);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, cols, rows, 0, 0, el.width, el.height);
}

function load() {
  loaded.value = false;
  failed.value = false;
  img = new Image();
  img.decoding = "async";
  img.onload = () => {
    loaded.value = true;
    draw();
  };
  img.onerror = () => (failed.value = true);
  img.src = props.src;
}

onMounted(load);
watch(() => props.src, load);
watch(() => props.columns, draw);
</script>

<template>
  <div class="pixel-cover" :class="{ sharp: columns === null }">
    <canvas ref="canvas" role="img" :aria-label="alt" />
    <div v-if="!loaded && !failed" class="overlay gx-pixel"><span class="gx-blink">Loading</span></div>
    <div v-if="failed" class="overlay error">The cover couldn't load.</div>
  </div>
</template>

<style scoped>
.pixel-cover {
  position: relative;
  width: min(260px, 100%);
  aspect-ratio: 3 / 4;
  margin: 0 auto;
  overflow: hidden;
  background: #0d0d15;
  /* Black pixel frame and a hard drop shadow, like a cartridge label. */
  box-shadow:
    0 0 0 4px #000,
    0 0 0 6px color-mix(in srgb, var(--game-accent) 60%, #000),
    10px 10px 0 4px #000;
}

canvas {
  display: block;
  width: 100%;
  height: 100%;
  image-rendering: pixelated;
}
.sharp canvas {
  image-rendering: auto;
}

.overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 0.85rem;
  padding: 1rem;
  text-align: center;
}
.overlay.error {
  color: #f87171;
}
</style>
