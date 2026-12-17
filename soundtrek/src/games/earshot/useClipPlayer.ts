// Plays fixed-length clips of a YouTube video for Earshot.
//
// The player is mounted at a normal size but invisible (the video would give
// the answer away). Every clip of a source starts from that source's `start`
// (where its music begins) and stops after N seconds. The main SoundTrek
// player is paused first so the two don't overlap.
//
// A puzzle carries several candidate sources: if the first won't play
// (removed, or embedding disabled), the next takes over, so one dead video
// doesn't break the day's puzzle.

import { onUnmounted, ref, type Ref } from "vue";
import { loadYTApi } from "@/lib/youtubeIframeApi";
import { usePlayerStore } from "@/stores/player";

export interface ClipSource {
  videoId?: string;
  /** Fallback when a soundtrack has no synced tracks: a playlist entry. */
  playlistId?: string;
  index?: number;
  /** The track's title, revealed after the puzzle. */
  title?: string | null;
  /** Seconds into the video that clips start from. Default 0. */
  start?: number;
}

type Status = "idle" | "loading" | "ready" | "buffering" | "playing" | "blocked" | "error";

const YT_PLAYING = 1;

export function useClipPlayer(container: Ref<HTMLElement | null>, onSourceFailed?: (index: number, code: number) => void) {
  const status = ref<Status>("idle");
  /** Seconds into the current clip (for the progress bar). */
  const position = ref(0);
  const sourceIndex = ref(0);

  const playerStore = usePlayerStore();
  let player: YT.Player | null = null;
  let sources: ClipSource[] = [];
  let clipLength = 0;
  let pollTimer: ReturnType<typeof setInterval> | null = null;
  let blockedTimer: ReturnType<typeof setTimeout> | null = null;
  // Time actually spent playing this clip (not buffering) — the backstop for
  // stopping when getCurrentTime lags.
  let playedMs = 0;
  let lastTick = 0;
  let awaitingPlay = false;

  function clearTimers() {
    if (pollTimer) clearInterval(pollTimer);
    if (blockedTimer) clearTimeout(blockedTimer);
    pollTimer = blockedTimer = null;
  }

  function destroy() {
    clearTimers();
    try {
      player?.destroy();
    } catch {
      /* already gone */
    }
    player = null;
  }

  /** Where the current source's clips start. */
  const startSeconds = () => Math.max(0, sources[sourceIndex.value]?.start ?? 0);

  async function load(srcs: ClipSource[]) {
    sources = srcs;
    sourceIndex.value = 0;
    if (!sources.length) {
      status.value = "error";
      return;
    }
    status.value = "loading";
    await loadYTApi();
    create();
  }

  function create() {
    const el = container.value;
    const src = sources[sourceIndex.value];
    if (!el || !src) {
      status.value = "error";
      return;
    }
    destroy();
    el.innerHTML = "";
    const div = document.createElement("div");
    el.appendChild(div);
    status.value = "loading";

    player = new window.YT.Player(div, {
      width: 200,
      height: 200,
      ...(src.videoId ? { videoId: src.videoId } : {}),
      playerVars: {
        autoplay: 0,
        controls: 0,
        disablekb: 1,
        fs: 0,
        playsinline: 1,
        rel: 0,
        iv_load_policy: 3,
      },
      events: {
        onReady: () => {
          if (!src.videoId && src.playlistId) {
            player?.cuePlaylist({ list: src.playlistId, listType: "playlist", index: src.index ?? 0, startSeconds: startSeconds() });
          }
          status.value = "ready";
        },
        onStateChange: (e) => {
          if (e.data === YT_PLAYING && awaitingPlay) {
            awaitingPlay = false;
            playedMs = 0;
            lastTick = performance.now();
            if (blockedTimer) clearTimeout(blockedTimer);
            blockedTimer = null;
            status.value = "playing";
          }
        },
        onError: (e) => {
          clearTimers();
          awaitingPlay = false;
          onSourceFailed?.(sourceIndex.value, e.data);
          if (sourceIndex.value + 1 < sources.length) {
            sourceIndex.value++;
            create();
          } else {
            status.value = "error";
          }
        },
      },
    });
  }

  function stop() {
    clearTimers();
    awaitingPlay = false;
    try {
      player?.pauseVideo();
    } catch {
      /* not ready */
    }
    position.value = 0;
    if (status.value === "playing" || status.value === "buffering") status.value = "ready";
  }

  /** Play the first `seconds` of the clip. Call from a click (autoplay rules). */
  function play(seconds: number) {
    if (!player || status.value === "loading" || status.value === "error") return;
    clearTimers();
    playerStore.requestPause();
    clipLength = seconds;
    position.value = 0;
    awaitingPlay = true;
    status.value = "buffering";
    const start = startSeconds();
    player.seekTo(start, true);
    player.playVideo();

    // Some mobile browsers refuse playback the page asks for; say so rather
    // than sitting on a spinner.
    blockedTimer = setTimeout(() => {
      if (awaitingPlay) {
        awaitingPlay = false;
        status.value = "blocked";
      }
    }, 6000);

    pollTimer = setInterval(() => {
      if (!player || awaitingPlay) return;
      const now = performance.now();
      if (player.getPlayerState() === YT_PLAYING) playedMs += now - lastTick;
      lastTick = now;
      const played = playedMs / 1000;
      const t = player.getCurrentTime() - start;
      // getCurrentTime is the truth, once the seek has settled (it can report
      // the previous clip's end for a moment). Play time is the backstop.
      position.value = Math.min(Math.max(t, 0), clipLength);
      if ((t >= clipLength && played > 0.25) || played >= clipLength + 0.5) stop();
    }, 50);
  }

  onUnmounted(destroy);

  return { status, position, sourceIndex, load, play, stop };
}
