<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted } from "vue";
import { useRoute, useRouter } from "vue-router";
import { useHead } from "@unhead/vue";
import { supabase, SOUNDTRACK_LIST_COLUMNS } from "@/lib/supabase";
import {
  getBuildCatalog,
  findBuildSoundtrack,
  toListRow,
  byTotalLikesDesc,
} from "@/lib/buildCatalog";
import { useSoundtrackStore } from "@/stores/soundtracks";
import StreamingLinks from "@/components/StreamingLinks.vue";
import type { Soundtrack, StreamingLink } from "@/types/soundtrack";
import type { TracklistEntry } from "@/types/track";
import { cleanTracklistTitles } from "@/utils/trackTitle";
import { isBlockedVideo } from "@/utils/blockedVideos";
import { toSlug } from "@/utils/slug";
import { useLikes } from "@/composables/useLikes";
import ReviewSection from "@/components/ReviewSection.vue";
import { displayLikes } from "@/utils/likes";
import AddToCollectionModal from "@/components/AddToCollectionModal.vue";
import TracklistPanel from "@/components/TracklistPanel.vue";
import { useAuth } from "@/composables/useAuth";
import { useQueueActions } from "@/composables/useQueueActions";
import { useCollectionStore } from "@/stores/collections";
import { itemSummary } from "@/utils/collectionSummary";
import type { Collection } from "@/types/collection";
import AppIcon from "@/components/AppIcon.vue";
import { usePrerenderedState } from "@/composables/usePrerenderedState";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const route = useRoute();
const router = useRouter();
const store = useSoundtrackStore();

const param = route.params.slug as string;
const notFound = ref(false);
const coverColor = ref("");
// The cover loads with crossorigin so we can sample its colour for the glow.
// If that fails (host sends no CORS headers), retry once without it so the image
// still shows — we just forgo the glow. Working covers never hit this path.
const coverCrossorigin = ref<"anonymous" | undefined>("anonymous");
function onCoverError() {
  if (coverCrossorigin.value) coverCrossorigin.value = undefined;
}
const copied = ref(false);
const { isLiked, toggleLike: rawToggle } = useLikes();
const { user } = useAuth();
const showAddToPlaylist = ref(false);
// When set, the collection modal opens in track mode for this track; null → the
// whole-OST "Collection" button.
const trackToAdd = ref<TracklistEntry | null>(null);

function openAlbumCollect() {
  trackToAdd.value = null;
  showAddToPlaylist.value = true;
}

function onAddTrack(item: TracklistEntry) {
  trackToAdd.value = item;
  showAddToPlaylist.value = true;
}

function closeAddToPlaylist() {
  showAddToPlaylist.value = false;
  trackToAdd.value = null;
}

// Support both slug-based URLs (new) and UUID-based URLs (legacy bookmarks)
const track = ref<Soundtrack | null>(null);
const moreFromStudio = ref<Soundtrack[]>([]);
const moreFromComposer = ref<Soundtrack[]>([]);
const similarSoundtracks = ref<Soundtrack[]>([]);

// Public collections that include this soundtrack — lateral discovery in the rail.
const collectionStore = useCollectionStore();
const relevantCollections = ref<Collection[]>([]);

async function loadRelevantCollections() {
  const t = track.value;
  if (!t) return;
  relevantCollections.value =
    await collectionStore.getPublicCollectionsContaining(t.id);
}

// Up to 4 distinct covers from a collection's items, for the mosaic thumbnail.
function collectionCovers(c: Collection): string[] {
  const items = (c.collection_items ?? []) as {
    soundtrack?: { cover_image_url?: string | null };
  }[];
  return items
    .map((i) => i.soundtrack?.cover_image_url)
    .filter((s): s is string => !!s)
    .slice(0, 4);
}

interface RelatedRows {
  studio: Soundtrack[];
  composer: Soundtrack[];
  genre: Soundtrack[];
  theme: Soundtrack[];
}

async function fetchTrackRow(): Promise<Soundtrack | null> {
  const { data } = await supabase
    .from("soundtracks")
    .select("*")
    .eq("slug", param)
    .maybeSingle();
  if (data) return data;
  if (!UUID_RE.test(param)) return null;
  const { data: byId } = await supabase
    .from("soundtracks")
    .select("*")
    .eq("id", param)
    .maybeSingle();
  return byId ?? null;
}

// Prerender: the same four lists as fetchRelated, filtered from the shared
// build catalog instead of queried for each of the ~3,000 pages.
async function relatedFromBuildCatalog(t: Soundtrack): Promise<RelatedRows> {
  const others = (await getBuildCatalog()).filter((s) => s.id !== t.id);
  const overlaps = (a: string[] | null, b: string[] | null) =>
    (a ?? []).some((x) => (b ?? []).includes(x));
  const top = (rows: Soundtrack[], n: number) =>
    rows.slice(0, n).map(toListRow);
  const otherStudios = others.filter((s) => s.studio !== t.studio);
  return {
    studio: top(
      others.filter((s) => s.studio === t.studio).sort(byTotalLikesDesc),
      12,
    ),
    composer: top(
      others
        .filter((s) => overlaps(s.composers, t.composers))
        .sort(byTotalLikesDesc),
      12,
    ),
    genre: top(
      otherStudios.filter((s) => overlaps(s.genre_tags, t.genre_tags)),
      30,
    ),
    theme: top(
      otherStudios.filter((s) => overlaps(s.theme_tags, t.theme_tags)),
      30,
    ),
  };
}

async function loadTrack() {
  track.value = import.meta.env.SSR
    ? await findBuildSoundtrack(param)
    : await fetchTrackRow();

  if (!track.value) {
    notFound.value = true;
    return;
  }

  const t = track.value;
  const related = import.meta.env.SSR
    ? await relatedFromBuildCatalog(t)
    : await fetchRelated(t);

  moreFromStudio.value = related.studio;
  moreFromComposer.value = related.composer;

  const genres = new Set(t.genre_tags ?? []);
  const themes = new Set(t.theme_tags ?? []);
  const candidates = new Map<string, Soundtrack>();
  for (const s of [...related.genre, ...related.theme]) {
    candidates.set(s.id, s);
  }
  similarSoundtracks.value = [...candidates.values()]
    .map((s) => ({
      s,
      score:
        (s.genre_tags ?? []).filter((g) => genres.has(g)).length * 2 +
        (s.theme_tags ?? []).filter((th) => themes.has(th)).length,
    }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 12)
    .map(({ s }) => s);
}

async function fetchRelated(t: Soundtrack): Promise<RelatedRows> {
  const composers = t.composers ?? [];
  const [studioResult, composerResult, genreResult, themeResult] =
    await Promise.all([
      supabase
        .from("soundtracks")
        .select(SOUNDTRACK_LIST_COLUMNS)
        .eq("studio", t.studio)
        .neq("id", t.id)
        .order("total_likes", { ascending: false })
        .limit(12),
      composers.length
        ? supabase
            .from("soundtracks")
            .select(SOUNDTRACK_LIST_COLUMNS)
            .overlaps("composers", composers)
            .neq("id", t.id)
            .order("total_likes", { ascending: false })
            .limit(12)
        : Promise.resolve({ data: [] as Soundtrack[] }),
      (t.genre_tags ?? []).length
        ? supabase
            .from("soundtracks")
            .select(SOUNDTRACK_LIST_COLUMNS)
            .overlaps("genre_tags", t.genre_tags ?? [])
            .neq("id", t.id)
            .neq("studio", t.studio)
            .limit(30)
        : Promise.resolve({ data: [] as Soundtrack[] }),
      (t.theme_tags ?? []).length
        ? supabase
            .from("soundtracks")
            .select(SOUNDTRACK_LIST_COLUMNS)
            .overlaps("theme_tags", t.theme_tags ?? [])
            .neq("id", t.id)
            .neq("studio", t.studio)
            .limit(30)
        : Promise.resolve({ data: [] as Soundtrack[] }),
    ]);

  return {
    studio: (studioResult.data ?? []) as Soundtrack[],
    composer: (composerResult.data ?? []) as Soundtrack[],
    genre: (genreResult.data ?? []) as Soundtrack[],
    theme: (themeResult.data ?? []) as Soundtrack[],
  };
}

// Use the track's actual ID for likes/saves/API calls
const id = computed(() => track.value?.id ?? param);

// ── Tracklist ─────────────────────────────────────────────────────────────────
const tracklist = ref<TracklistEntry[]>([]);
// Long playlists (especially the live proxy fallback) can take seconds, so the
// panel shows a loading state meanwhile instead of popping in late.
const tracklistLoading = ref(false);

async function loadTracklist() {
  if (!track.value?.youtube_playlist_id) return;
  tracklistLoading.value = true;
  try {
    await fetchTracklist();
  } finally {
    tracklistLoading.value = false;
  }
}

async function fetchTracklist() {
  const t = track.value;
  if (!t?.youtube_playlist_id) return;

  const { data } = await supabase
    .from("tracks")
    .select("position, video_id, title, unavailable")
    .eq("soundtrack_id", t.id)
    .order("position");
  if (data?.length) {
    // Rows synced before a spam video was blocklisted still contain it.
    tracklist.value = data.filter((d) => !isBlockedVideo(d.video_id));
    return;
  }

  // Not synced yet — fall back to a live fetch from the youtube-proxy worker
  // (same shape the sync script snapshots from).
  const proxyUrl = import.meta.env.VITE_YOUTUBE_PROXY_URL;
  if (!proxyUrl) return;
  try {
    const res = await fetch(`${proxyUrl}/playlist/${t.youtube_playlist_id}`);
    if (!res.ok) return;
    const items: { videoId: string; title: string; unavailable: boolean }[] =
      await res.json();
    const titles = cleanTracklistTitles(
      items.map((it) => ({ title: it.title, unavailable: it.unavailable })),
      { gameTitle: t.game_title, composers: t.composers, studio: t.studio },
    );
    tracklist.value = items.map((item, i) => ({
      position: i,
      video_id: item.videoId,
      title: titles[i],
      unavailable: item.unavailable,
    }));
  } catch {}
}

// Soundtrack, related rows and tracklist load at prerender time so the static
// page carries real content and link previews; the first view in the browser
// reuses them instead of refetching. Collections stay client-side — they're
// user-made and change far more often than the site is rebuilt.
const prerendered = usePrerenderedState("soundtrack", {
  load: async () => {
    await loadTrack();
    await loadTracklist();
  },
  capture: () => ({
    track: track.value,
    notFound: notFound.value,
    moreFromStudio: moreFromStudio.value,
    moreFromComposer: moreFromComposer.value,
    similarSoundtracks: similarSoundtracks.value,
    tracklist: tracklist.value,
  }),
  restore: (d) => {
    track.value = d.track;
    notFound.value = d.notFound;
    moreFromStudio.value = d.moreFromStudio;
    moreFromComposer.value = d.moreFromComposer ?? [];
    similarSoundtracks.value = d.similarSoundtracks;
    tracklist.value = d.tracklist;
  },
});

useHead(
  computed(() => {
    const t = track.value;
    const title = t ? `${t.game_title} OST | SoundTrek` : "SoundTrek";
    const by = (t?.composers ?? []).join(", ") || t?.studio;
    const description = t
      ? `Listen to the ${t.game_title} soundtrack (${t.release_year}${t.console ? `, ${t.console}` : ""}) by ${by}. Full tracklist, streaming links and similar game music on SoundTrek.`
      : "";
    const pageUrl = `https://soundtrek.app/soundtrack/${t?.slug ?? param}`;
    const image = t?.cover_image_url || "https://soundtrek.app/og-image.png";
    return {
      title,
      meta: [
        { name: "description", content: description },
        { property: "og:type", content: "music.album" },
        { property: "og:title", content: title },
        { property: "og:description", content: description },
        { property: "og:url", content: pageUrl },
        { property: "og:image", content: image },
        { name: "twitter:title", content: title },
        { name: "twitter:description", content: description },
        { name: "twitter:image", content: image },
      ],
      link: [{ rel: "canonical", href: pageUrl }],
      script: t
        ? [
            {
              type: "application/ld+json",
              innerHTML: JSON.stringify({
                "@context": "https://schema.org",
                "@type": "MusicAlbum",
                name: `${t.game_title} OST`,
                byArtist:
                  (t.composers ?? []).length > 1
                    ? (t.composers ?? []).map((c) => ({
                        "@type": "Person",
                        name: c,
                      }))
                    : {
                        "@type": "Person",
                        name: (t.composers ?? [])[0] ?? t.studio,
                      },
                datePublished: String(t.release_year),
                image: t.cover_image_url,
                url: pageUrl,
              }),
            },
          ]
        : [],
    };
  }),
);

const listenOnLinks = computed((): StreamingLink[] => {
  const t = track.value;
  if (!t) return [];

  const links: StreamingLink[] = [];

  if (t.spotify_id && t.spotify_type) {
    links.push({
      platform: "spotify",
      url: `https://open.spotify.com/${t.spotify_type}/${t.spotify_id}`,
    });
  }

  if (t.youtube_playlist_id || t.youtube_video_id) {
    const ytUrl = t.youtube_playlist_id
      ? `https://www.youtube.com/playlist?list=${t.youtube_playlist_id}`
      : `https://www.youtube.com/watch?v=${t.youtube_video_id}`;
    links.push({ platform: "youtube", url: ytUrl });
  }

  for (const link of t.streaming_links ?? []) {
    if (link.platform !== "spotify" && link.platform !== "youtube") {
      links.push(link);
    }
  }

  return links;
});

// ── Scroll nav ────────────────────────────────────────────────────────────────
function useScrollRow() {
  const el = ref<HTMLElement | null>(null);
  const canLeft = ref(false);
  const canRight = ref(true);

  function update() {
    if (!el.value) return;
    canLeft.value = el.value.scrollLeft > 0;
    canRight.value =
      el.value.scrollLeft + el.value.clientWidth < el.value.scrollWidth - 1;
  }

  function scroll(dir: number) {
    el.value?.scrollBy({ left: dir * 540, behavior: "smooth" });
  }

  function attach() {
    el.value?.addEventListener("scroll", update, { passive: true });
    update();
  }
  function detach() {
    el.value?.removeEventListener("scroll", update);
  }

  return { el, canLeft, canRight, scroll, attach, detach };
}

const studioRow = useScrollRow();
const composerRow = useScrollRow();
const similarRow = useScrollRow();

// "More by Koji Kondo", "More by A & B", or a generic label for 3+ composers.
const composerHeading = computed(() => {
  const names = track.value?.composers ?? [];
  if (names.length <= 2) return `More by ${names.join(" & ")}`;
  return "More by these composers";
});

function extractCoverColor(img: HTMLImageElement) {
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 50;
    canvas.height = 50;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, 50, 50);
    const { data } = ctx.getImageData(0, 0, 50, 50);
    let r = 0,
      g = 0,
      b = 0,
      count = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      r += data[i];
      g += data[i + 1];
      b += data[i + 2];
      count++;
    }
    if (!count) return;
    const nr = r / count / 255,
      ng = g / count / 255,
      nb = b / count / 255;
    const max = Math.max(nr, ng, nb),
      min = Math.min(nr, ng, nb),
      d = max - min;
    let h = 0;
    if (d > 0) {
      if (max === nr) h = ((ng - nb) / d + 6) % 6;
      else if (max === ng) h = (nb - nr) / d + 2;
      else h = (nr - ng) / d + 4;
      h = h / 6;
    }
    const l = (max + min) / 2;
    const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
    coverColor.value = `hsl(${Math.round(h * 360)}, ${Math.round(Math.min(1, s * 2.5) * 100)}%, 60%)`;
  } catch {
    // cross-origin — leave coverColor empty, CSS falls back to accent
  }
}

const amazonUrl = computed(() => {
  if (!track.value) return null;
  if (track.value.amazon_url) return track.value.amazon_url;
  const tag = import.meta.env.VITE_AMAZON_TAG;
  if (!tag) return null;
  const q = encodeURIComponent(`${track.value.game_title} soundtrack`);
  return `https://www.amazon.com/s?k=${q}&tag=${tag}`;
});

// Loaded price, written daily from the Impact catalog by scripts/sync-loaded.ts.
// Hidden once it's over 48h old, so a stalled sync shows a plain link rather
// than a stale price.
const LOADED_PRICE_MAX_AGE_MS = 48 * 60 * 60 * 1000;
const loadedPrice = computed(() => {
  // Never bake a price into the static HTML — it would be as old as the build.
  if (import.meta.env.SSR) return null;
  const t = track.value;
  if (
    !t?.loaded_url ||
    t.loaded_price == null ||
    !t.loaded_currency ||
    !t.loaded_price_updated_at
  )
    return null;
  const updatedAt = new Date(t.loaded_price_updated_at);
  if (!(Date.now() - updatedAt.getTime() <= LOADED_PRICE_MAX_AGE_MS))
    return null;

  const fmt = new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: t.loaded_currency,
  });
  const current = Number(t.loaded_price);
  const original = Number(t.loaded_original_price);
  const discount =
    original > current ? Math.round((1 - current / original) * 100) : 0;
  return {
    current: fmt.format(current),
    original: discount > 0 ? fmt.format(original) : null,
    discount,
    currency: t.loaded_currency,
    asOf: `Price on Loaded as of ${updatedAt.toLocaleDateString()}; may have changed`,
  };
});

// Loaded affiliate link. Impact deep-links through ?u=<destination>, so the
// stored plain loaded.com product page is wrapped in the tracking link here.
// When a price is shown, the page is pinned to that price's currency so the
// visitor lands on the same number. An already-tracked go.loaded.com link is
// passed through untouched.
const LOADED_TRACKING_URL = "https://go.loaded.com/c/7526814/1566025/18216";
const loadedUrl = computed(() => {
  const raw = track.value?.loaded_url?.trim();
  if (!raw) return null;
  if (raw.startsWith("https://go.loaded.com/")) return raw;
  let dest = raw;
  if (loadedPrice.value) {
    try {
      const u = new URL(raw);
      u.searchParams.set(
        "__currency",
        loadedPrice.value.currency.toLowerCase(),
      );
      dest = u.toString();
    } catch {}
  }
  return `${LOADED_TRACKING_URL}?u=${encodeURIComponent(dest)}`;
});

// Rail card shows the cover only when it can sit level with a pictured Amazon
// card (or stands alone); otherwise it matches Amazon's compact footer.
const showLoadedArt = computed(
  () =>
    !!track.value?.cover_image_url &&
    (!amazonUrl.value || !!track.value.amazon_image_url),
);

function play() {
  if (track.value) store.setNowPlaying(track.value);
}

// ── Add to queue ──────────────────────────────────────────────────────────────
const { addSoundtrack } = useQueueActions();
const queued = ref(false);
function addToQueue() {
  if (!track.value) return;
  addSoundtrack(track.value);
  queued.value = true;
  setTimeout(() => (queued.value = false), 1600);
}

async function toggleLike() {
  if (!track.value) return;
  const delta = rawToggle(id.value);
  // SoundtrackView renders its own fetched row, not the store's copy, so bump it
  // optimistically here, then reconcile with the server's authoritative count.
  track.value.likes = Math.max(0, track.value.likes + delta);
  const serverLikes = await store.likeSoundtrack(id.value, delta);
  if (typeof serverLikes === "number" && track.value) {
    track.value.likes = serverLikes;
  }
}

function share() {
  const url = window.location.href;
  const isMobileDevice = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

  if (isMobileDevice && typeof navigator.share === "function") {
    try {
      navigator
        .share({
          title: track.value ? `${track.value.game_title} OST` : "SoundTrek",
          url,
        })
        .catch((err: Error) => {
          if (err?.name !== "AbortError") copyUrl(url);
        });
    } catch {
      copyUrl(url);
    }
    return;
  }

  copyUrl(url);
}

function copyUrl(url: string) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(url)
      .then(() => {
        copied.value = true;
        setTimeout(() => (copied.value = false), 2000);
      })
      .catch(() => execCommandCopy(url));
    return;
  }
  execCommandCopy(url);
}

function execCommandCopy(url: string) {
  try {
    const el = document.createElement("input");
    el.value = url;
    el.style.cssText =
      "position:fixed;top:0;left:0;opacity:0;pointer-events:none";
    document.body.appendChild(el);
    el.select();
    document.execCommand("copy");
    document.body.removeChild(el);
    copied.value = true;
    setTimeout(() => (copied.value = false), 2000);
  } catch {}
}

onMounted(async () => {
  if (!prerendered) {
    await loadTrack();
    loadTracklist();
  }
  loadRelevantCollections();
  studioRow.attach();
  composerRow.attach();
  similarRow.attach();
});

onUnmounted(() => {
  studioRow.detach();
  composerRow.detach();
  similarRow.detach();
});
</script>

<template>
  <div v-if="notFound" class="not-found">
    <p>Soundtrack not found.</p>
    <button @click="router.push('/')">Go home</button>
  </div>

  <div v-else-if="track" class="soundtrack-page">
    <!-- Back button — anchored to page top-left, outside the centered hero -->
    <button class="back-btn" @click="router.back()">
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      >
        <path d="M19 12H5M12 5l-7 7 7 7" />
      </svg>
      Back
    </button>

    <!-- Blurred backdrop -->
    <div
      class="backdrop"
      :style="
        track.cover_image_url
          ? `background-image: url('${track.cover_image_url}')`
          : ''
      "
    />

    <!-- Two-column layout: main content + right rail. The rail is a real
         flex column, so content can never run beneath it. -->
    <div class="page-columns">
      <div class="page-main">
        <!-- Hero -->
        <div class="hero">
          <div class="hero-body">
            <div
              class="cover-wrap"
              @click="play"
              :style="coverColor ? { '--cover-color': coverColor } : {}"
            >
              <img
                v-if="track.cover_image_url"
                :key="coverCrossorigin ?? 'plain'"
                :src="track.cover_image_url"
                :alt="track.game_title"
                class="cover-img"
                :crossorigin="coverCrossorigin"
                @load="extractCoverColor($event.target as HTMLImageElement)"
                @error="onCoverError"
              />
              <div v-else class="cover-fallback">🎮</div>
              <div class="cover-play-overlay">
                <AppIcon name="play-icon" :size="56" />
              </div>
            </div>

            <div class="info">
              <div class="meta-line">
                <span class="source-badge">{{
                  track.source_type === "playlist" ? "Full OST" : "Video"
                }}</span>
                <span class="console">{{ track.console }}</span>
                <span class="year">{{ track.release_year }}</span>
              </div>

              <h1 class="game-title">{{ track.game_title }}</h1>
              <div class="composers">
                <RouterLink
                  v-for="c in track.composers"
                  :key="c"
                  :to="`/composer/${toSlug(c)}`"
                  class="composer-link"
                  >{{ c }}</RouterLink
                >
                <RouterLink
                  :to="`/studio/${toSlug(track.studio)}`"
                  class="studio-link"
                >
                  {{ track.studio }}
                </RouterLink>
              </div>

              <div class="actions">
                <button class="play-btn" @click="play">
                  <AppIcon name="play-icon" :size="20" />
                  Play
                </button>

                <button
                  class="queue-btn"
                  :class="{ queued }"
                  @click="addToQueue"
                >
                  <AppIcon v-if="queued" name="check-icon" :size="16" />
                  <AppIcon v-else name="add-to-queue-icon" :size="16" />
                  {{ queued ? "Added!" : "Add to queue" }}
                </button>

                <button
                  class="like-btn"
                  :class="{ liked: isLiked(id) }"
                  @click="toggleLike"
                >
                  <AppIcon
                    :name="
                      isLiked(id) ? 'heart-filled-icon' : 'heart-outline-icon'
                    "
                    :size="18"
                  />
                  {{ displayLikes(track) }}
                </button>

                <button
                  v-if="user"
                  class="save-btn"
                  aria-label="Add to collection"
                  @click="openAlbumCollect"
                >
                  <AppIcon name="plus-icon" :size="16" />
                  Collection
                </button>

                <button class="share-btn" @click="share">
                  <AppIcon v-if="!copied" name="share-icon" :size="16" />
                  <AppIcon v-else name="check-icon" :size="16" />
                  {{ copied ? "Copied!" : "Share" }}
                </button>
              </div>
              <div
                v-if="track.genre_tags?.length || track.theme_tags?.length"
                class="tags"
              >
                <span
                  v-for="tag in track.genre_tags"
                  :key="tag"
                  class="tag genre"
                  >{{ tag }}</span
                >
                <span
                  v-for="tag in track.theme_tags"
                  :key="tag"
                  class="tag mood"
                  >{{ tag }}</span
                >
              </div>
              <div v-if="amazonUrl || loadedUrl" class="buy-inline">
                <a
                  v-if="amazonUrl"
                  :href="amazonUrl"
                  target="_blank"
                  rel="noopener sponsored"
                  class="amazon-inline"
                >
                  <img
                    src="/amazonLogo.png"
                    alt="Amazon"
                    class="amazon-inline-logo"
                  />
                  <span class="amazon-inline-cta">{{ "Buy the OST" }}</span>
                </a>
                <a
                  v-if="loadedUrl"
                  :href="loadedUrl"
                  target="_blank"
                  rel="noopener sponsored"
                  class="loaded-inline"
                  :title="loadedPrice?.asOf"
                >
                  <AppIcon name="gamepad-icon" :size="20" class="loaded-icon" />
                  <span class="loaded-wordmark">Loaded</span>
                  <span v-if="loadedPrice" class="loaded-inline-cta">
                    <span class="loaded-price">{{ loadedPrice.current }}</span>
                    <s v-if="loadedPrice.original" class="loaded-was">{{
                      loadedPrice.original
                    }}</s>
                    <span v-if="loadedPrice.discount" class="loaded-discount"
                      >−{{ loadedPrice.discount }}%</span
                    >
                  </span>
                  <span v-else class="loaded-inline-cta">Buy the game</span>
                </a>
              </div>
            </div>
          </div>
        </div>

        <!-- Tracklist for narrow viewports (the right rail is hidden there) —
         collapsed by default so it doesn't push the page down -->
        <div
          v-if="(tracklist.length || tracklistLoading) && track"
          class="tracklist-mobile"
        >
          <TracklistPanel
            :tracks="tracklist"
            :soundtrack="track"
            :loading="tracklistLoading"
            :can-collect="!!user"
            collapsible
            @add-to-collection="onAddTrack"
          />
        </div>

        <!-- Relevant collections for narrow viewports (the right rail is
         hidden there) -->
        <section
          v-if="relevantCollections.length"
          class="rail-collections rail-collections-mobile"
        >
          <h3 class="rail-heading">Relevant Collections</h3>
          <RouterLink
            v-for="c in relevantCollections"
            :key="c.id"
            :to="`/collection/${c.id}`"
            class="rc-card"
          >
            <div class="rc-cover">
              <div v-if="collectionCovers(c).length >= 4" class="rc-mosaic">
                <img
                  v-for="(src, i) in collectionCovers(c)"
                  :key="i"
                  :src="src"
                  :alt="c.name"
                />
              </div>
              <img
                v-else-if="collectionCovers(c).length"
                :src="collectionCovers(c)[0]"
                :alt="c.name"
                class="rc-single"
              />
              <div v-else class="rc-empty">♫</div>
            </div>
            <div class="rc-info">
              <span class="rc-name">{{ c.name }}</span>
              <span class="rc-meta">{{ itemSummary(c.collection_items) }}</span>
            </div>
          </RouterLink>
        </section>

        <!-- Affiliate disclosure -->
        <p v-if="amazonUrl || loadedUrl" class="amazon-disclosure">
          <template v-if="amazonUrl">
            As an Amazon Associate, SoundTrek earns from qualifying purchases.
          </template>
          <template v-if="loadedUrl">
            SoundTrek may earn a commission on purchases made through Loaded
            links.
          </template>
          <template v-if="loadedPrice">
            Loaded prices are in {{ loadedPrice.currency }}, updated daily, and
            may change.
          </template>
        </p>

        <!-- Streaming links -->
        <div v-if="listenOnLinks.length" class="links-section">
          <h2 class="links-heading">Listen On</h2>
          <StreamingLinks :links="listenOnLinks" />
        </div>

        <!-- More from studio -->
        <div v-if="moreFromStudio.length" class="related-section">
          <h2 class="related-heading">More from {{ track.studio }}</h2>
          <div class="row-wrap">
            <div
              :ref="
                (el) => {
                  studioRow.el.value = el as HTMLElement | null;
                }
              "
              class="scroll-row"
            >
              <RouterLink
                v-for="s in moreFromStudio"
                :key="s.id"
                :to="`/soundtrack/${s.slug ?? s.id}`"
                class="related-card"
              >
                <div class="related-cover">
                  <img
                    v-if="s.cover_image_url"
                    :src="s.cover_image_url"
                    :alt="s.game_title"
                  />
                  <span v-else class="related-fallback">🎮</span>
                </div>
                <p class="related-title">{{ s.game_title }}</p>
                <p class="related-meta">{{ s.release_year }}</p>
              </RouterLink>
            </div>
            <Transition name="fade">
              <button
                v-if="studioRow.canLeft.value"
                class="nav-edge nav-edge--left"
                @click="studioRow.scroll(-1)"
              >
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
            </Transition>
            <Transition name="fade">
              <button
                v-if="studioRow.canRight.value"
                class="nav-edge nav-edge--right"
                @click="studioRow.scroll(1)"
              >
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
            </Transition>
          </div>
        </div>

        <!-- More by composer -->
        <div v-if="moreFromComposer.length" class="related-section">
          <h2 class="related-heading">{{ composerHeading }}</h2>
          <div class="row-wrap">
            <div
              :ref="
                (el) => {
                  composerRow.el.value = el as HTMLElement | null;
                }
              "
              class="scroll-row"
            >
              <RouterLink
                v-for="s in moreFromComposer"
                :key="s.id"
                :to="`/soundtrack/${s.slug ?? s.id}`"
                class="related-card"
              >
                <div class="related-cover">
                  <img
                    v-if="s.cover_image_url"
                    :src="s.cover_image_url"
                    :alt="s.game_title"
                  />
                  <span v-else class="related-fallback">🎮</span>
                </div>
                <p class="related-title">{{ s.game_title }}</p>
                <p class="related-meta">
                  {{ s.studio }} · {{ s.release_year }}
                </p>
              </RouterLink>
            </div>
            <Transition name="fade">
              <button
                v-if="composerRow.canLeft.value"
                class="nav-edge nav-edge--left"
                @click="composerRow.scroll(-1)"
              >
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
            </Transition>
            <Transition name="fade">
              <button
                v-if="composerRow.canRight.value"
                class="nav-edge nav-edge--right"
                @click="composerRow.scroll(1)"
              >
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
            </Transition>
          </div>
        </div>

        <!-- Similar soundtracks -->
        <div v-if="similarSoundtracks.length" class="related-section">
          <h2 class="related-heading">You Might Also Like</h2>
          <div class="row-wrap">
            <div
              :ref="
                (el) => {
                  similarRow.el.value = el as HTMLElement | null;
                }
              "
              class="scroll-row"
            >
              <RouterLink
                v-for="s in similarSoundtracks"
                :key="s.id"
                :to="`/soundtrack/${s.slug ?? s.id}`"
                class="related-card"
              >
                <div class="related-cover">
                  <img
                    v-if="s.cover_image_url"
                    :src="s.cover_image_url"
                    :alt="s.game_title"
                  />
                  <span v-else class="related-fallback">🎮</span>
                </div>
                <p class="related-title">{{ s.game_title }}</p>
                <p class="related-meta">
                  {{ s.studio }} · {{ s.release_year }}
                </p>
              </RouterLink>
            </div>
            <Transition name="fade">
              <button
                v-if="similarRow.canLeft.value"
                class="nav-edge nav-edge--left"
                @click="similarRow.scroll(-1)"
              >
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M15 18l-6-6 6-6" />
                </svg>
              </button>
            </Transition>
            <Transition name="fade">
              <button
                v-if="similarRow.canRight.value"
                class="nav-edge nav-edge--right"
                @click="similarRow.scroll(1)"
              >
                <svg
                  width="32"
                  height="32"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  stroke-width="2"
                  stroke-linecap="round"
                  stroke-linejoin="round"
                >
                  <path d="M9 18l6-6-6-6" />
                </svg>
              </button>
            </Transition>
          </div>
        </div>

        <!-- Reviews -->
        <div class="reviews-section">
          <ReviewSection :soundtrack-id="track?.id ?? null" />
        </div>
      </div>

      <!-- Right rail — buy cards, tracklist, and relevant collections -->
      <div
        v-if="
          amazonUrl ||
          loadedUrl ||
          tracklist.length ||
          tracklistLoading ||
          relevantCollections.length
        "
        class="side-rail"
      >
        <div v-if="amazonUrl || loadedUrl" class="buy-cards">
          <a
            v-if="amazonUrl"
            :href="amazonUrl"
            target="_blank"
            rel="noopener sponsored"
            class="amazon-card"
          >
            <img
              v-if="track.amazon_image_url"
              :src="track.amazon_image_url"
              :alt="`${track.game_title} on Amazon`"
              class="amazon-product-img"
            />
            <div class="amazon-footer">
              <img src="/amazonLogo.png" alt="Amazon" class="amazon-logo" />
              <span class="amazon-cta">{{ "Buy the OST" }}</span>
            </div>
          </a>

          <a
            v-if="loadedUrl"
            :href="loadedUrl"
            target="_blank"
            rel="noopener sponsored"
            class="loaded-card"
            :title="loadedPrice?.asOf"
          >
            <div v-if="showLoadedArt" class="loaded-art">
              <img :src="track.cover_image_url!" :alt="track.game_title" />
              <span class="loaded-art-badge">
                <AppIcon name="gamepad-icon" :size="14" />
                Game
              </span>
              <span v-if="loadedPrice?.discount" class="loaded-sticker"
                >−{{ loadedPrice.discount }}%</span
              >
            </div>
            <div class="loaded-footer">
              <span class="loaded-wordmark">Loaded</span>
              <span v-if="loadedPrice" class="loaded-price-row">
                <span class="loaded-price">{{ loadedPrice.current }}</span>
                <s v-if="loadedPrice.original" class="loaded-was">{{
                  loadedPrice.original
                }}</s>
                <span
                  v-if="loadedPrice.discount && !showLoadedArt"
                  class="loaded-discount"
                  >−{{ loadedPrice.discount }}%</span
                >
              </span>
              <span v-else class="loaded-cta">Buy the game</span>
            </div>
          </a>
        </div>

        <TracklistPanel
          v-if="(tracklist.length || tracklistLoading) && track"
          :tracks="tracklist"
          :soundtrack="track"
          :loading="tracklistLoading"
          :can-collect="!!user"
          @add-to-collection="onAddTrack"
        />

        <section v-if="relevantCollections.length" class="rail-collections">
          <h3 class="rail-heading">Relevant Collections</h3>
          <RouterLink
            v-for="c in relevantCollections"
            :key="c.id"
            :to="`/collection/${c.id}`"
            class="rc-card"
          >
            <div class="rc-cover">
              <div v-if="collectionCovers(c).length >= 4" class="rc-mosaic">
                <img
                  v-for="(src, i) in collectionCovers(c)"
                  :key="i"
                  :src="src"
                  :alt="c.name"
                />
              </div>
              <img
                v-else-if="collectionCovers(c).length"
                :src="collectionCovers(c)[0]"
                :alt="c.name"
                class="rc-single"
              />
              <div v-else class="rc-empty">♫</div>
            </div>
            <div class="rc-info">
              <span class="rc-name">{{ c.name }}</span>
              <span class="rc-meta">{{ itemSummary(c.collection_items) }}</span>
            </div>
          </RouterLink>
        </section>
      </div>
    </div>
  </div>

  <!-- Loading skeleton -->
  <div v-else class="loading">
    <div class="skeleton cover-skeleton" />
    <div class="skeleton-lines">
      <div class="skeleton line-lg" />
      <div class="skeleton line-md" />
      <div class="skeleton line-sm" />
    </div>
  </div>

  <AddToCollectionModal
    :open="showAddToPlaylist"
    :soundtrack-id="id"
    :soundtrack-title="track?.game_title ?? ''"
    :cover-image="track?.cover_image_url ?? null"
    :video-id="trackToAdd?.video_id ?? null"
    :track-title="trackToAdd?.title ?? null"
    @close="closeAddToPlaylist"
  />
</template>

<style scoped>
.soundtrack-page {
  position: relative;
  min-height: 90vh;
  background: var(--bg);
  padding-left: 80px;
}

/* ── Blurred backdrop ─────────────────────────────────────────────────────── */
.backdrop {
  position: absolute;
  inset: 0;
  height: 480px;
  background-size: cover;
  background-position: center;
  filter: blur(80px) brightness(0.25) saturate(1.4);
  transform: scale(1);
  pointer-events: none;
}

.backdrop::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(to bottom, transparent 50%, var(--bg) 100%);
}

/* ── Hero ─────────────────────────────────────────────────────────────────── */
.hero {
  position: relative;
  padding: 2rem 3rem 3rem;
  max-width: 1100px;
  margin: 0 auto;
}

.back-btn {
  position: absolute;
  top: 1.25rem;
  left: 1.5rem;
  z-index: 10;
  display: inline-flex;
  align-items: center;
  gap: 0.4rem;
  padding: 0.4rem 0.75rem 0.4rem 0.5rem;
  border: none;
  border-radius: 7px;
  background: rgba(0, 0, 0, 0.2);
  color: var(--text-muted);
  font-size: 1.1rem;
  cursor: pointer;
  transition:
    color 0.15s,
    background 0.15s;
}

.back-btn:hover {
  background: var(--surface-2);
  color: var(--text-primary);
}

.hero-body {
  display: flex;
  gap: 3rem;
  align-items: flex-end;
}

/* ── Cover ────────────────────────────────────────────────────────────────── */
.cover-wrap {
  position: relative;
  flex-shrink: 0;
  width: 260px;
  aspect-ratio: 3 / 4;
  border-radius: 12px;
  overflow: hidden;
  box-shadow: 0 0px 60px rgba(0, 0, 0, 0.6);
  background: var(--surface-2);
  cursor: pointer;
  transition: box-shadow 0.5s ease;
}

.cover-wrap:hover {
  box-shadow:
    0 0 0 2px
      color-mix(in srgb, var(--cover-color, var(--accent)) 75%, transparent),
    0 0px 60px
      color-mix(in srgb, var(--cover-color, #000) 25%, rgba(0, 0, 0, 0.75));
}

.cover-play-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.4);
  color: #fff;
  opacity: 0;
  transition: opacity 0.2s ease;
}

.cover-wrap:hover .cover-play-overlay {
  opacity: 1;
}

.cover-wrap:hover .cover-img {
  transform: scale(1.04);
  transition: transform 0.3s ease;
}

.cover-img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.3s ease;
}

.cover-fallback {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 4rem;
}

/* ── Right rail (Amazon card + tracklist) ─────────────────────────────────── */
/* ── Two-column layout (main + right rail) ────────────────────────────────── */
.page-columns {
  position: relative; /* paints above the absolutely-positioned backdrop */
  display: flex;
  align-items: flex-start;
}

.page-main {
  flex: 1;
  min-width: 0;
}

.side-rail {
  display: none; /* only on wide viewports */
  width: 330px;
  flex-shrink: 0;
  flex-direction: column;
  align-items: flex-end;
  gap: 1rem;
  padding: 1.25rem 1.5rem 1rem 0;
}

@media (min-width: 1150px) {
  .side-rail {
    display: flex;
  }
}

/* ── Relevant Collections (right rail) ────────────────────────────────────── */
.rail-collections {
  align-self: stretch;
  display: flex;
  flex-direction: column;
  gap: 0.6rem;
}

.rail-heading {
  margin: 0 0 0.15rem;
  font-size: 0.72rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-muted);
}

.rc-card {
  display: flex;
  align-items: center;
  gap: 0.7rem;
  padding: 0.5rem;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  text-decoration: none;
  transition:
    border-color 0.15s,
    transform 0.15s;
}

.rc-card:hover {
  border-color: var(--accent);
  transform: translateY(-1px);
}

.rc-cover {
  width: 48px;
  height: 48px;
  flex-shrink: 0;
  border-radius: 6px;
  overflow: hidden;
  background: var(--surface);
}

.rc-mosaic {
  display: grid;
  grid-template-columns: 1fr 1fr;
  grid-template-rows: 1fr 1fr;
  width: 100%;
  height: 100%;
}

.rc-mosaic img,
.rc-single {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.rc-empty {
  width: 100%;
  height: 100%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--text-muted);
  font-size: 1.2rem;
}

.rc-info {
  display: flex;
  flex-direction: column;
  gap: 0.15rem;
  min-width: 0;
}

.rc-name {
  font-size: 0.9rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.rc-meta {
  font-size: 0.75rem;
  color: var(--text-muted);
}

.amazon-card {
  display: flex;
  width: 130px;
  flex-direction: column;
  border-radius: 10px;
  overflow: hidden;
  text-decoration: none;
  border: 1px solid rgba(255, 153, 0, 0.2);
  background: var(--surface-2);
  transition:
    border-color 0.2s,
    box-shadow 0.2s;
}

.amazon-card:hover {
  border-color: rgba(255, 153, 0, 0.55);
  box-shadow: 0 4px 20px rgba(255, 153, 0, 0.12);
}

.amazon-product-img {
  width: 100%;
  aspect-ratio: 1 / 1;
  object-fit: cover;
  display: block;
}

/* flex: 1 so the footer fills the card when .buy-cards stretches it to match a
   taller Loaded card — otherwise the card's grey background shows below it. */
.amazon-footer {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.35rem;
  padding: 0.6rem 0.75rem;
  background: #232f3e;
}

.amazon-logo {
  height: 20px;
  width: auto;
  object-fit: contain;
}

.amazon-cta {
  font-size: 0.72rem;
  font-weight: 600;
  color: #ff9900;
  white-space: nowrap;
}

/* ── Buy cards (right rail) ───────────────────────────────────────────────── */
.buy-cards {
  display: flex;
  align-items: stretch;
  justify-content: flex-end;
  gap: 0.75rem;
}

/* ── Loaded (shared) ──────────────────────────────────────────────────────── */
.loaded-card,
.loaded-inline {
  --loaded-a: #a855f7;
  --loaded-b: #ec4899;
}

.loaded-wordmark {
  font-family: "Bebas Neue", sans-serif;
  font-size: 1.4rem;
  font-weight: 400;
  letter-spacing: 0.1em;
  line-height: 1;
  text-transform: uppercase;
  background: linear-gradient(90deg, #c084fc, #f472b6);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

/* ── Loaded card (right rail) ─────────────────────────────────────────────── */
.loaded-card {
  display: flex;
  width: 130px;
  flex-direction: column;
  border-radius: 10px;
  overflow: hidden;
  text-decoration: none;
  border: 1px solid color-mix(in srgb, var(--loaded-a) 30%, transparent);
  background: var(--surface-2);
  transition:
    border-color 0.2s,
    box-shadow 0.2s;
}

.loaded-card:hover {
  border-color: color-mix(in srgb, var(--loaded-b) 65%, transparent);
  box-shadow: 0 4px 20px color-mix(in srgb, var(--loaded-b) 20%, transparent);
}

.loaded-art {
  position: relative;
  aspect-ratio: 1 / 1;
  overflow: hidden;
}

.loaded-art img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
  transition: transform 0.3s ease;
}

.loaded-card:hover .loaded-art img {
  transform: scale(1.06);
}

.loaded-art::after {
  content: "";
  position: absolute;
  inset: 0;
  background: linear-gradient(to top, rgba(18, 12, 32, 0.85), transparent 55%);
  pointer-events: none;
}

.loaded-art-badge {
  position: absolute;
  left: 0.4rem;
  bottom: 0.4rem;
  z-index: 1;
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.15rem 0.45rem;
  border-radius: 99px;
  background: rgba(0, 0, 0, 0.55);
  backdrop-filter: blur(4px);
  color: #fff;
  font-size: 0.6rem;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.loaded-footer {
  position: relative;
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 0.25rem;
  padding: 0.6rem 0.75rem;
  background: linear-gradient(160deg, #1f1238, #130f1e);
}

/* Thin brand-gradient rule between the art and the footer */
.loaded-footer::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 2px;
  background: linear-gradient(90deg, var(--loaded-a), var(--loaded-b));
}

.loaded-cta {
  font-size: 0.72rem;
  font-weight: 600;
  color: #f9a8d4;
  white-space: nowrap;
}

/* Sale sticker pinned to the art's top-right corner */
.loaded-sticker {
  position: absolute;
  top: 0.4rem;
  right: 0.4rem;
  z-index: 1;
  padding: 0.2rem 0.4rem;
  border-radius: 6px;
  background: linear-gradient(135deg, var(--loaded-a), var(--loaded-b));
  box-shadow: 0 2px 10px color-mix(in srgb, var(--loaded-b) 45%, transparent);
  color: #fff;
  font-size: 0.72rem;
  font-weight: 800;
  letter-spacing: 0.02em;
  transform: rotate(4deg);
}

.loaded-price-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: center;
  gap: 0.1rem 0.35rem;
}

/* ── Loaded price (shared) ────────────────────────────────────────────────── */
.loaded-price {
  font-size: 0.85rem;
  font-weight: 800;
  color: #fff;
  white-space: nowrap;
}

.loaded-was {
  font-size: 0.68rem;
  color: rgba(255, 255, 255, 0.45);
  white-space: nowrap;
}

.loaded-discount {
  padding: 0.05rem 0.35rem;
  border-radius: 4px;
  background: linear-gradient(135deg, var(--loaded-a), var(--loaded-b));
  color: #fff;
  font-size: 0.66rem;
  font-weight: 800;
  white-space: nowrap;
}

/* ── Tracklist (narrow viewports) ─────────────────────────────────────────── */
/* Card styles live in TracklistPanel.vue; this wrapper only handles where
   the mobile instance sits and when it shows (the rail covers ≥1150px). */
.tracklist-mobile {
  display: none;
  position: relative;
  max-width: 1100px;
  margin: 0 auto;
  padding: 0 3rem 1.5rem;
}

@media (max-width: 1149.98px) {
  .tracklist-mobile {
    display: block;
  }
}

@media (max-width: 768px) {
  .tracklist-mobile {
    padding: 0 1rem 1.5rem;
  }
}

/* ── Relevant Collections (narrow viewports) ──────────────────────────────── */
/* Card styles are shared with the rail version above; this wrapper only
   handles where the mobile instance sits and when it shows (the rail
   covers ≥1150px). */
.rail-collections-mobile {
  display: none;
  max-width: 1100px;
  margin: 0 auto;
  padding: 0 3rem 1.5rem;
}

@media (max-width: 1149.98px) {
  .rail-collections-mobile {
    display: flex;
  }
}

@media (max-width: 768px) {
  .rail-collections-mobile {
    padding: 0 1rem 1.5rem;
  }
}

/* ── Info ─────────────────────────────────────────────────────────────────── */
.info {
  flex: 1;
  min-width: 0;
  padding-bottom: 0.25rem;
}

.meta-line {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  margin-bottom: 0.75rem;
  font-size: 0.78rem;
  color: var(--text-muted);
}

.source-badge {
  padding: 0.2rem 0.55rem;
  border-radius: 4px;
  background: var(--surface-2);
  border: 1px solid var(--border);
  font-size: 0.68rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
}

.meta-line .console::before,
.meta-line .year::before {
  content: "·";
  margin-right: 0.6rem;
}

.game-title {
  font-family: "Bebas Neue", sans-serif;
  font-size: clamp(2.5rem, 5vw, 4.5rem);
  font-weight: 400;
  letter-spacing: 0.04em;
  line-height: 1;
  color: var(--text-primary);
  margin: 0 0 0.5rem;
}

.composers {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.25rem 0.5rem;
  margin: 0 0 1.75rem;
  font-size: 1.05rem;
}

.composer-link {
  color: var(--text-secondary);
  text-decoration: none;
  transition: color 0.15s;
}

.composer-link:hover {
  color: var(--text-primary);
}

.composer-link + .composer-link::before,
.composer-link + .studio-link::before {
  content: "·";
  margin-right: 0.5rem;
  color: var(--text-muted);
  opacity: 0.4;
}

.studio-link {
  color: var(--text-muted);
  font-size: 0.9rem;
  text-decoration: none;
  transition: color 0.15s;
}

.studio-link:hover {
  color: var(--text-secondary);
}

/* ── Actions ──────────────────────────────────────────────────────────────── */
.actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
  margin-bottom: 1.5rem;
}

.play-btn {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.7rem 1.75rem;
  border-radius: 99px;
  border: none;
  background: var(--accent);
  color: #fff;
  font-size: 0.95rem;
  font-weight: 700;
  cursor: pointer;
  transition:
    background 0.15s,
    transform 0.1s;
}

.play-btn:hover {
  background: var(--accent-hover);
}

.play-btn:active {
  transform: scale(0.97);
}

.queue-btn {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.65rem 1rem;
  border-radius: 99px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-muted);
  font-size: 0.88rem;
  cursor: pointer;
  transition:
    border-color 0.15s,
    color 0.15s,
    background 0.15s;
}

.queue-btn:hover {
  border-color: var(--accent);
  color: var(--accent-light, var(--accent));
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}

.queue-btn.queued {
  color: #1db954;
  border-color: #1db954;
  background: rgba(29, 185, 84, 0.08);
}

.like-btn {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.65rem 1rem;
  border-radius: 99px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-muted);
  font-size: 0.88rem;
  cursor: pointer;
  transition:
    border-color 0.15s,
    color 0.15s,
    background 0.15s;
}

.like-btn:hover {
  border-color: #f5686c;
  color: #f5686c;
}

.like-btn.liked {
  color: #f5686c;
  border-color: #f5686c;
  background: rgba(245, 104, 108, 0.08);
}

.like-btn.liked svg {
  fill: #f5686c;
  stroke: #f5686c;
}

.save-btn {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.65rem 1rem;
  border-radius: 99px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-muted);
  font-size: 0.88rem;
  cursor: pointer;
  transition:
    border-color 0.15s,
    color 0.15s,
    background 0.15s;
}

.save-btn:hover {
  border-color: var(--accent);
  color: var(--accent-light, var(--accent));
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}

.save-btn.saved {
  color: var(--accent-light, var(--accent));
  border-color: var(--accent);
  background: color-mix(in srgb, var(--accent) 10%, transparent);
}

.share-btn {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  padding: 0.65rem 1rem;
  border-radius: 99px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-muted);
  font-size: 0.88rem;
  cursor: pointer;
  transition:
    border-color 0.15s,
    color 0.15s,
    background 0.15s;
}

.share-btn:hover {
  border-color: var(--accent);
  color: var(--accent-light, var(--accent));
  background: color-mix(in srgb, var(--accent) 8%, transparent);
}

/* ── Tags ─────────────────────────────────────────────────────────────────── */
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 0.4rem;
}

.tag {
  padding: 0.25rem 0.65rem;
  border-radius: 99px;
  font-size: 0.72rem;
  font-weight: 500;
  text-transform: capitalize;
}

.tag.genre {
  background: var(--surface-2);
  color: var(--text-secondary);
  border: 1px solid var(--border);
}

.tag.mood {
  background: color-mix(in srgb, var(--accent) 10%, transparent);
  color: var(--accent-light, var(--accent));
  border: 1px solid color-mix(in srgb, var(--accent) 25%, transparent);
}

/* ── Buy links inline (mobile / narrow screens) ──────────────────────────── */
.buy-inline {
  display: flex;
  flex-wrap: wrap;
  gap: 0.6rem;
  margin-top: 1.5rem;
}

.amazon-inline {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  padding: 0.55rem 0.85rem;
  border-radius: 8px;
  border: 1px solid rgba(255, 153, 0, 0.25);
  background: #232f3e;
  text-decoration: none;
  width: fit-content;
  transition: border-color 0.15s;
}

.amazon-inline:hover {
  border-color: rgba(255, 153, 0, 0.6);
}

.amazon-inline-logo {
  height: 24px;
  width: auto;
  align-self: center;
  transform: translateY(3px);
}

.amazon-inline-cta {
  font-size: 0.82rem;
  font-weight: 600;
  color: #ff9900;
  white-space: nowrap;
}

.loaded-inline {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.55rem 0.85rem;
  border-radius: 8px;
  border: 1px solid transparent;
  /* Gradient border: solid fill on the padding box, gradient on the border box */
  background:
    linear-gradient(135deg, #1f1238, #130f1e) padding-box,
    linear-gradient(
        135deg,
        color-mix(in srgb, var(--loaded-a) 55%, transparent),
        color-mix(in srgb, var(--loaded-b) 55%, transparent)
      )
      border-box;
  text-decoration: none;
  width: fit-content;
  transition: box-shadow 0.15s;
}

.loaded-inline:hover {
  box-shadow: 0 4px 18px color-mix(in srgb, var(--loaded-b) 25%, transparent);
}

.loaded-icon {
  color: #c084fc;
}

.loaded-inline .loaded-wordmark {
  font-size: 1.3rem;
}

.loaded-inline-cta {
  display: flex;
  align-items: baseline;
  gap: 0.4rem;
  padding-left: 0.5rem;
  border-left: 1px solid rgba(255, 255, 255, 0.15);
  font-size: 0.82rem;
  font-weight: 600;
  color: #f9a8d4;
  white-space: nowrap;
}

.loaded-inline .loaded-price {
  font-size: 0.92rem;
}

.loaded-inline .loaded-discount {
  align-self: center;
}

@media (min-width: 1150px) {
  .buy-inline {
    display: none;
  }
}

/* ── Amazon disclosure ────────────────────────────────────────────────────── */
.amazon-disclosure {
  position: relative;
  max-width: 1100px;
  margin: auto;
  padding: 0 3rem 0.5rem;
  font-size: 0.72rem;
  color: var(--text-muted);
  opacity: 0.6;
}

/* ── Streaming links ──────────────────────────────────────────────────────── */
.links-section {
  position: relative;
  max-width: 1100px;
  margin: 0 auto;
  padding: 0 3rem 4rem;
}

.links-heading {
  font-size: 0.7rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: var(--text-muted);
  margin: 0 0 1rem;
}

/* ── Loading ──────────────────────────────────────────────────────────────── */
.loading {
  display: flex;
  gap: 3rem;
  padding: 4rem 3rem;
  max-width: 1100px;
  margin: 0 auto;
}

.skeleton {
  background: var(--surface-2);
  border-radius: 8px;
  animation: shimmer 1.4s infinite;
}

.cover-skeleton {
  flex-shrink: 0;
  width: 260px;
  aspect-ratio: 3 / 4;
}

.skeleton-lines {
  display: flex;
  flex-direction: column;
  gap: 0.75rem;
  padding-top: 1rem;
  flex: 1;
}

.line-lg {
  height: 3rem;
  width: 70%;
}
.line-md {
  height: 1.2rem;
  width: 40%;
}
.line-sm {
  height: 1rem;
  width: 25%;
}

@keyframes shimmer {
  0%,
  100% {
    opacity: 0.4;
  }
  50% {
    opacity: 0.7;
  }
}

/* ── Related rows ─────────────────────────────────────────────────────────── */
.related-section {
  position: relative;
  max-width: 1100px;
  margin: 0 auto;
  padding: 0 3rem 3rem;
}

.related-heading {
  font-size: 1rem;
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.12em;
  color: white;
  opacity: 0.85;
  margin: 0 0 1rem;
}

.row-wrap {
  position: relative;
}

.scroll-row {
  display: flex;
  gap: 1rem;
  overflow-x: auto;
  scrollbar-width: none;
  padding-bottom: 0.5rem;
}

.scroll-row::-webkit-scrollbar {
  display: none;
}

.nav-edge {
  position: absolute;
  top: 0;
  bottom: 0.5rem;
  width: 56px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: rgba(0, 0, 0, 0.5);
  cursor: pointer;
  color: #fff;
  transition: background 0.15s;
}

.nav-edge--left {
  left: 0;
}
.nav-edge--right {
  right: 0;
}

.nav-edge:hover {
  background: rgba(0, 0, 0, 0.75);
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s ease;
}
.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

.scroll-row::-webkit-scrollbar {
  display: none;
}

.related-card {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  flex-shrink: 0;
  width: 160px;
  text-decoration: none;
  cursor: pointer;
}

.related-cover {
  border-radius: 8px;
  overflow: hidden;
  background: var(--surface-2);
  display: flex;
  align-items: center;
  justify-content: center;
  transition:
    transform 0.15s,
    box-shadow 0.15s;
}

.related-card:hover .related-cover {
  transform: scale(1.03);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
}

.related-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}

.related-fallback {
  font-size: 2rem;
}

.related-title {
  margin: 0;
  font-size: 1rem;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.related-meta {
  margin: 0;
  font-size: 0.82rem;
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* ── Mobile ───────────────────────────────────────────────────────────────── */
@media (max-width: 768px) {
  .soundtrack-page {
    padding-left: 0px;
  }
  .back-btn {
    top: 1rem;
    left: 1rem;
    font-size: 0.9rem;
  }

  .hero {
    padding: 4rem 1rem 1.5rem;
  }

  .hero-body {
    flex-direction: column;
    align-items: flex-start;
    gap: 1.25rem;
  }

  .cover-wrap {
    width: min(220px, 60vw);
    aspect-ratio: 3 / 4;
    align-self: center;
  }

  .cover-play-overlay {
    display: none;
  }

  .info {
    width: 100%;
  }

  .composers {
    font-size: 0.9rem;
    margin-bottom: 1.25rem;
  }

  .actions {
    gap: 0.5rem;
    flex-wrap: wrap;
  }

  .play-btn {
    padding: 0.6rem 1.25rem;
    font-size: 0.88rem;
  }

  .like-btn,
  .queue-btn,
  .share-btn {
    padding: 0.6rem 0.85rem;
    font-size: 0.82rem;
  }

  .amazon-disclosure {
    padding: 0 1rem 0.5rem;
  }

  .links-section {
    padding: 0 1rem 2.5rem;
  }

  .related-section {
    padding: 0 1rem 2rem;
  }

  .related-section:last-of-type {
    padding-bottom: 5rem;
  }

  .related-card {
    width: 120px;
  }

  .related-title {
    font-size: 0.82rem;
  }

  .related-meta {
    font-size: 0.72rem;
  }

  .nav-edge {
    display: none;
  }

  .loading {
    flex-direction: column;
    align-items: center;
    gap: 1.5rem;
    padding: 2rem 1rem;
  }

  .cover-skeleton {
    width: min(220px, 60vw);
    aspect-ratio: 3 / 4;
  }

  .skeleton-lines {
    width: 100%;
  }
}

/* ── Not found ────────────────────────────────────────────────────────────── */
.not-found {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  min-height: 60vh;
  gap: 1rem;
  color: var(--text-muted);
}

.not-found button {
  padding: 0.6rem 1.2rem;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

/* ── Reviews ──────────────────────────────────────────────────────────────── */
.reviews-section {
  position: relative;
  max-width: 1100px;
  margin: 0 auto;
  padding: 0 3rem 4rem;
}

@media (max-width: 768px) {
  .reviews-section {
    padding: 0 1rem 3rem;
  }
}
</style>
