/**
 * Earshot clip-start analysis
 *
 * Earshot plays the first 1–16 seconds of a track, and many soundtrack tracks
 * open with silence or a slow fade — a clip from 0:00 can be silent all the
 * way through. This script finds where each track's music becomes audible and
 * stores it in tracks.clip_start (migration 022), which Earshot starts its
 * clips from.
 *
 * Tracks are measured by playing them through the YouTube embed in Chrome
 * (playwright-core drives the installed browser; nothing is downloaded) at 2×
 * speed, with a level meter on the player's <video>. So the result is what
 * players actually hear, and a track that won't play in an embed shows up
 * too. Output is silent: the audio is routed into the meter, not speakers.
 *
 * Per track it records one of:
 *   clip_start = s     the music starts at s seconds (less a short lead-in)
 *   clip_start = NULL  no audible start in the first 40s, or the video won't
 *                      embed (errors 100/101/150): Earshot skips the track
 * and stamps audio_checked_at. Timeouts and transient errors write nothing.
 *
 * By default it covers the tracks upcoming puzzles will use: for each day it
 * works through the day's candidate tracks, in the order Earshot tries them,
 * until --per-day of them have a usable start. Answers and track order come
 * from src/games/earshot/schedule.ts, the code the game itself runs.
 *
 * Usage:
 *   npx tsx scripts/analyse-clip-starts.ts                 # yesterday + next 14 days
 *   npx tsx scripts/analyse-clip-starts.ts --days=60 --per-day=3
 *   npx tsx scripts/analyse-clip-starts.ts --from=2027-01-01 --days=7
 *   npx tsx scripts/analyse-clip-starts.ts --pool          # every pool game's next tracks
 *   npx tsx scripts/analyse-clip-starts.ts --video=hoZPkyqnpW4,abc123
 *   ... --dry-run   measure, but don't write
 *   ... --force     re-measure tracks already checked
 *   ... --workers=3 parallel browser tabs
 *   ... --headful   show the browser
 *   ... --browser=msedge   Chrome channel to use (default chrome)
 */

import "dotenv/config";
import { createClient } from "@supabase/supabase-js";
import { chromium, type Browser, type Frame, type Page } from "playwright-core";
import { addDays, localDateKey } from "../src/games/daily";
import {
  dayTracks,
  GAME_ID,
  inPool,
  pickAnswer,
  priorAppearances,
  type EarshotOverride,
  type EarshotTrack,
  type PoolSoundtrack,
} from "../src/games/earshot/schedule";

const SUPABASE_URL = requireEnv("VITE_SUPABASE_URL");
const SUPABASE_SERVICE_KEY = requireEnv("SUPABASE_SERVICE_KEY");
const PROXY_URL = process.env.VITE_YOUTUBE_PROXY_URL?.replace(/\/$/, "");

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const flag = (name: string) => process.argv.includes(`--${name}`);

const DRY_RUN = flag("dry-run");
const FORCE = flag("force");
const POOL = flag("pool");
const HEADFUL = flag("headful");
const VIDEOS = arg("video")?.split(",").filter(Boolean) ?? [];
// Yesterday by default: players behind this machine's time zone are still on it.
const FROM = arg("from") ?? addDays(localDateKey(), -1);
const DAYS = parseInt(arg("days") ?? "15");
const PER_DAY = parseInt(arg("per-day") ?? "3");
const WORKERS = parseInt(arg("workers") ?? "3");
const CHANNEL = arg("browser") ?? "chrome";

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing env var: ${name}`);
  return val;
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

// ── Onset detection ──────────────────────────────────────────────────────────

/** A level reading: track time (s) and RMS amplitude (0–1) of the output. */
interface Sample {
  t: number;
  rms: number;
}

/** Music counts as started at this RMS (about −36 dBFS)… */
const ON_LEVEL = 0.015;
/** …if the next SUSTAIN seconds mostly stay above half of it. */
const SUSTAIN = 0.6;
/** Start the clip this far before the detected onset. */
const LEAD_IN = 0.3;
/** No onset by this point in the track → treat it as silent. */
const SCAN_LIMIT = 40;

type Verdict = { kind: "start"; at: number } | { kind: "silent" } | { kind: "pending" };

export function detectOnset(samples: Sample[], ended: boolean): Verdict {
  const s = [...samples].sort((a, b) => a.t - b.t);
  const last = s.at(-1)?.t ?? 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i].rms < ON_LEVEL) continue;
    const t0 = s[i].t;
    if (last < t0 + SUSTAIN && !ended) return { kind: "pending" };
    const window = s.filter((x) => x.t >= t0 && x.t <= t0 + SUSTAIN);
    const held = window.filter((x) => x.rms >= ON_LEVEL / 2).length;
    if (held >= window.length * 0.6) {
      return { kind: "start", at: Math.max(0, Math.round((t0 - LEAD_IN) * 10) / 10) };
    }
  }
  return ended || last >= SCAN_LIMIT ? { kind: "silent" } : { kind: "pending" };
}

// ── Measuring a video in the browser ─────────────────────────────────────────

type Measurement =
  | { kind: "start"; at: number }
  | { kind: "silent"; reason: string }
  | { kind: "failed"; reason: string };

/** Embed errors that mean the video will never play for Earshot either. */
const PERMANENT_ERRORS = new Set([100, 101, 150]);

// The analyser page is served as if from soundtrek.app, so YouTube sees the
// same embedding origin as the real game.
const HOST_URL = "https://soundtrek.app/__clip-analyser";
const HOST_HTML = `<!doctype html><html><body style="margin:0">
<div id="p"></div>
<script>
  window.__ytReady = new Promise((r) => (window.onYouTubeIframeAPIReady = r));
</script>
<script src="https://www.youtube.com/iframe_api"></script>
</body></html>`;

async function openTab(browser: Browser): Promise<Page> {
  const page = await browser.newPage();
  // tsx (esbuild) wraps named functions in a __name() helper, which then
  // turns up inside the callbacks sent to the page: define it in every frame.
  await page.addInitScript({ content: "globalThis.__name = (f) => f;" });
  await page.route(HOST_URL, (route) => route.fulfill({ contentType: "text/html", body: HOST_HTML }));
  await page.goto(HOST_URL);
  await page.evaluate(() => (window as any).__ytReady);
  return page;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function measure(page: Page, videoId: string): Promise<Measurement> {
  // A fresh player per video: fresh <video> element, no state carried over.
  await page.evaluate((id) => {
    const w = window as any;
    try {
      w.__player?.destroy();
    } catch {
      /* gone */
    }
    document.body.innerHTML = '<div id="p"></div>';
    w.__events = [];
    w.__player = new w.YT.Player("p", {
      width: 320,
      height: 240,
      videoId: id,
      playerVars: { autoplay: 0, controls: 0, playsinline: 1, rel: 0, iv_load_policy: 3 },
      events: {
        onReady: () => w.__events.push({ type: "ready" }),
        onStateChange: (e: any) => w.__events.push({ type: "state", data: e.data }),
        onError: (e: any) => w.__events.push({ type: "error", data: e.data }),
      },
    });
  }, videoId);

  const events = () => page.evaluate(() => (window as any).__events as { type: string; data?: number }[]);
  const errorOf = async () => (await events()).find((e) => e.type === "error")?.data;

  // Wait for the player.
  for (let i = 0; ; i++) {
    const ev = await events();
    const err = ev.find((e) => e.type === "error");
    if (err) return embedError(err.data!);
    if (ev.some((e) => e.type === "ready")) break;
    if (i > 60) return { kind: "failed", reason: "player never got ready" };
    await sleep(250);
  }

  const frame = await (await page.$("iframe"))?.contentFrame();
  if (!frame) return { kind: "failed", reason: "no player frame" };
  await attachMeter(frame);

  await page.evaluate(() => {
    const p = (window as any).__player;
    p.setPlaybackRate(2);
    p.playVideo();
  });

  const started = Date.now();
  let playingSince = 0;
  for (;;) {
    await sleep(400);
    const code = await errorOf();
    if (code != null) return embedError(code);

    const m = await frame.evaluate(() => {
      const w = window as any;
      const v = w.__meterVideo as HTMLVideoElement | undefined;
      return {
        samples: (w.__samples ?? []) as { t: number; rms: number }[],
        playing: !!v && !v.paused,
        ended: !!v?.ended,
        ad: !!document.querySelector(".html5-video-player.ad-showing"),
        rate: v?.playbackRate ?? 0,
      };
    });
    if (m.playing && !playingSince) {
      playingSince = Date.now();
      // Some players only take the rate once playback has begun.
      if (m.rate < 2) await page.evaluate(() => (window as any).__player.setPlaybackRate(2));
    }
    if (!playingSince && Date.now() - started > 25_000) return { kind: "failed", reason: "never started playing" };
    if (m.ad) continue;

    const verdict = detectOnset(m.samples, m.ended);
    if (verdict.kind === "start") return verdict;
    if (verdict.kind === "silent") return { kind: "silent", reason: m.ended ? "silent to the end" : `silent for ${SCAN_LIMIT}s` };
    // Stalled (buffering forever): give up without a verdict.
    if (Date.now() - started > 90_000) return { kind: "failed", reason: "timed out" };
  }
}

function embedError(code: number): Measurement {
  return PERMANENT_ERRORS.has(code)
    ? { kind: "silent", reason: `won't embed (error ${code})` }
    : { kind: "failed", reason: `player error ${code}` };
}

/**
 * Inside the YouTube frame: route the <video> through an analyser (and on to
 * a muted output) and record its level against track time every 30ms.
 */
async function attachMeter(frame: Frame) {
  await frame.waitForSelector("video", { state: "attached", timeout: 15_000 });
  await frame.evaluate(() => {
    const w = window as any;
    const video = document.querySelector("video") as HTMLVideoElement;
    const ctx = new AudioContext();
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 1024;
    const mute = ctx.createGain();
    mute.gain.value = 0;
    ctx.createMediaElementSource(video).connect(analyser);
    analyser.connect(mute).connect(ctx.destination);
    w.__meterVideo = video;
    w.__samples = [];
    const buf = new Float32Array(analyser.fftSize);
    setInterval(() => {
      if (ctx.state !== "running") ctx.resume();
      if (video.paused || video.readyState < 3) return;
      if (document.querySelector(".html5-video-player.ad-showing")) return;
      analyser.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const x of buf) sum += x * x;
      w.__samples.push({ t: video.currentTime, rms: Math.sqrt(sum / buf.length) });
    }, 30);
  });
}

// ── Results ──────────────────────────────────────────────────────────────────

/** One measurement per video, however many days or tabs ask for it. */
const measured = new Map<string, Promise<Measurement>>();

async function writeResult(videoId: string, m: Measurement) {
  if (DRY_RUN || m.kind === "failed") return;
  const { error } = await supabase
    .from("tracks")
    .update({ clip_start: m.kind === "start" ? m.at : null, audio_checked_at: new Date().toISOString() })
    .eq("video_id", videoId);
  if (error) throw new Error(`write failed for ${videoId}: ${error.message}`);
}

function describe(m: Measurement): string {
  if (m.kind === "start") return m.at === 0 ? "starts at 0s" : `starts at ${m.at}s`;
  return `${m.kind === "silent" ? "∅ skip" : "✗ not measured"}: ${m.reason}`;
}

/** A pool of browser tabs; each job gets a tab to itself while it runs. */
class Tabs {
  private free: Page[] = [];
  private waiting: ((p: Page) => void)[] = [];
  constructor(private browser: Browser) {}
  async init(n: number) {
    this.free = await Promise.all(Array.from({ length: n }, () => openTab(this.browser)));
  }
  async measure(videoId: string): Promise<Measurement> {
    const existing = measured.get(videoId);
    if (existing) return existing;
    const job = (async () => {
      const page = this.free.pop() ?? (await new Promise<Page>((r) => this.waiting.push(r)));
      try {
        const m = await measure(page, videoId).catch((e): Measurement => ({ kind: "failed", reason: (e as Error).message.split("\n")[0] }));
        await writeResult(videoId, m);
        return m;
      } finally {
        const next = this.waiting.shift();
        if (next) next(page);
        else this.free.push(page);
      }
    })();
    measured.set(videoId, job);
    return job;
  }
}

// ── What to measure ──────────────────────────────────────────────────────────

type CatalogEntry = PoolSoundtrack & { game_title: string };

/** The catalog players get (the worker's cached copy), so picks match theirs. */
async function loadCatalog(): Promise<CatalogEntry[]> {
  if (PROXY_URL) {
    try {
      const res = await fetch(`${PROXY_URL}/catalog`);
      if (res.ok) return (await res.json()) as CatalogEntry[];
    } catch {
      /* fall back to Supabase */
    }
  }
  const all: CatalogEntry[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("soundtracks")
      .select("id, game_title, created_at, youtube_playlist_id, rating_count")
      .order("created_at", { ascending: true })
      .range(from, from + 999);
    if (error) throw new Error(`catalog read failed: ${error.message}`);
    all.push(...((data ?? []) as CatalogEntry[]));
    if ((data ?? []).length < 1000) break;
  }
  return all;
}

async function loadOverrides(): Promise<Map<string, EarshotOverride>> {
  const { data, error } = await supabase.from("daily_puzzles").select("puzzle_date, payload").eq("game_id", GAME_ID);
  if (error) {
    console.log(`(no overrides: ${error.message})`);
    return new Map();
  }
  return new Map((data ?? []).map((r) => [r.puzzle_date as string, r.payload as EarshotOverride]));
}

const trackCache = new Map<string, EarshotTrack[]>();
/** A soundtrack's tracks as Earshot reads them (same order and limit). */
async function tracksOf(soundtrackId: string): Promise<EarshotTrack[]> {
  const cached = trackCache.get(soundtrackId);
  if (cached) return cached;
  const { data, error } = await supabase
    .from("tracks")
    .select("video_id, title, unavailable, clip_start, audio_checked_at")
    .eq("soundtrack_id", soundtrackId)
    .order("position")
    .limit(80);
  if (error) throw new Error(`tracks read failed: ${error.message}`);
  const tracks = (data ?? []) as EarshotTrack[];
  trackCache.set(soundtrackId, tracks);
  return tracks;
}

interface Job {
  label: string;
  soundtrackId: string;
  appearance: number;
  /** Measure this video first (an override's pick). */
  videoId?: string;
}

/**
 * Work down a puzzle's candidate tracks, in the order Earshot tries them,
 * until PER_DAY have a usable start. Returns a line for the log.
 */
async function runJob(tabs: Tabs, job: Job): Promise<string> {
  const tracks = await tracksOf(job.soundtrackId);
  if (!tracks.length) return `${job.label}: no synced tracks (plays the playlist from 0:00)`;
  const lines: string[] = [];
  let usable = 0;

  const consider = async (t: EarshotTrack) => {
    if (t.audio_checked_at && !FORCE) {
      if (t.clip_start != null) usable++;
      lines.push(`    ${t.title ?? t.video_id}: ${t.clip_start != null ? `starts at ${t.clip_start}s` : "skipped"} (already checked)`);
      return;
    }
    const m = await tabs.measure(t.video_id);
    if (m.kind !== "failed") {
      // Mirror the write locally, for later days on the same soundtrack.
      for (const row of tracks.filter((r) => r.video_id === t.video_id)) {
        row.clip_start = m.kind === "start" ? m.at : null;
        row.audio_checked_at = new Date().toISOString();
      }
    }
    if (m.kind === "start") usable++;
    lines.push(`    ${t.title ?? t.video_id}: ${describe(m)}`);
  };

  if (job.videoId) {
    const t = tracks.find((r) => r.video_id === job.videoId) ?? {
      video_id: job.videoId,
      title: null,
      unavailable: false,
      clip_start: null,
      audio_checked_at: null,
    };
    await consider(t);
  }
  // A track found silent doesn't count, so the next one in line steps up —
  // the same order the game falls back in.
  for (const t of dayTracks(job.soundtrackId, tracks, job.appearance)) {
    if (usable >= PER_DAY) break;
    if (t.video_id === job.videoId) continue;
    await consider(t);
  }
  return `${job.label}\n${lines.join("\n")}`;
}

async function main() {
  console.log(`Earshot clip-start analysis${DRY_RUN ? " (dry run)" : ""}${FORCE ? " (force)" : ""}`);
  const browser = await chromium.launch({
    channel: CHANNEL,
    headless: !HEADFUL,
    args: ["--autoplay-policy=no-user-gesture-required", "--mute-audio"],
  });

  try {
    if (VIDEOS.length) {
      const tabs = new Tabs(browser);
      await tabs.init(Math.min(WORKERS, VIDEOS.length));
      await Promise.all(VIDEOS.map(async (id) => console.log(`  ${id}: ${describe(await tabs.measure(id))}`)));
      return;
    }

    const [catalog, overrides] = await Promise.all([loadCatalog(), loadOverrides()]);
    const byId = new Map(catalog.map((s) => [s.id, s]));
    const jobs: Job[] = [];

    if (POOL) {
      // Each pool game's tracks from its next appearance on.
      for (const s of catalog.filter(inPool)) {
        jobs.push({ label: s.game_title, soundtrackId: s.id, appearance: priorAppearances(catalog, s.id, FROM, overrides) });
      }
    } else {
      for (let i = 0; i < DAYS; i++) {
        const day = addDays(FROM, i);
        const override = overrides.get(day) ?? null;
        const answer = pickAnswer(catalog, day, override);
        if (!answer) continue;
        jobs.push({
          label: `${day}  ${byId.get(answer.id)?.game_title ?? answer.id}${override ? "  (override)" : ""}`,
          soundtrackId: answer.id,
          appearance: priorAppearances(catalog, answer.id, day, overrides),
          videoId: override?.video_id,
        });
      }
    }
    console.log(`${jobs.length} puzzles, up to ${PER_DAY} usable tracks each, ${WORKERS} tabs\n`);

    const tabs = new Tabs(browser);
    await tabs.init(WORKERS);
    // Jobs run WORKERS at a time; each job's tracks are measured in order.
    const queue = [...jobs];
    await Promise.all(
      Array.from({ length: WORKERS }, async () => {
        for (let job = queue.shift(); job; job = queue.shift()) console.log(await runJob(tabs, job));
      }),
    );
  } finally {
    await browser.close();
  }

  const results = await Promise.all(measured.values());
  const count = (k: Measurement["kind"]) => results.filter((m) => m.kind === k).length;
  console.log(
    `\nDone. ${results.length} measured: ${count("start")} with a start, ${count("silent")} skipped, ${count("failed")} not measured.` +
      (DRY_RUN ? " (dry run — nothing written)" : ""),
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
