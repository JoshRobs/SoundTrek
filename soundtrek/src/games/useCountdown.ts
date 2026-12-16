import { computed, onMounted, onUnmounted, ref } from "vue";
import { msUntilNextPuzzle } from "./daily";

/** Live countdown to the next local midnight ("04:12:09"). */
export function useNextPuzzleCountdown() {
  const remaining = ref<number | null>(null);
  let timer: ReturnType<typeof setInterval> | null = null;

  const tick = () => (remaining.value = msUntilNextPuzzle());
  onMounted(() => {
    tick();
    timer = setInterval(tick, 1000);
  });
  onUnmounted(() => {
    if (timer) clearInterval(timer);
  });

  const label = computed(() => {
    if (remaining.value === null) return "";
    const s = Math.floor(remaining.value / 1000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${pad(Math.floor(s / 3600))}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}`;
  });

  return { remaining, label };
}
