<script setup lang="ts">
import { ref, computed, watch, onMounted, onBeforeUnmount } from "vue";
import { useRoute, useRouter, onBeforeRouteLeave } from "vue-router";
import { supabase } from "@/lib/supabase";
import { toSlug } from "@/utils/slug";
import { STUDIO_LINK_LABELS, STUDIO_STATUS_LABELS } from "@/utils/studioLinks";
import StudioPicker from "@/components/admin/StudioPicker.vue";
import type { Studio, StudioStats, StudioWebsite } from "@/types/soundtrack";

// Studio editor. Every write goes through the admin-only database functions
// from migration 019 (admin_save_studio, admin_delete_studio, merge_studio),
// which re-check everything validated here.

type Row = Studio & Pick<StudioStats, "soundtrack_count" | "direct_count">;

const route = useRoute();
const router = useRouter();

// ── Loading ───────────────────────────────────────────────────────────────────

const studios = ref<Row[]>([]);
const loaded = ref(false);
const loadError = ref<string | null>(null);

// PostgREST caps a select at 1000 rows; there are more studios than that.
async function loadPaged<T>(table: string, columns: string): Promise<T[]> {
  const PAGE_SIZE = 1000;
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .order("id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as unknown as T[]));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows;
}

async function loadStudios() {
  loadError.value = null;
  try {
    const [rows, stats] = await Promise.all([
      loadPaged<Studio>("studios", "*"),
      loadPaged<Pick<StudioStats, "id" | "soundtrack_count" | "direct_count">>(
        "studio_stats",
        "id, soundtrack_count, direct_count",
      ),
    ]);
    const statsById = new Map(stats.map((s) => [s.id, s]));
    studios.value = rows.map((r) => ({
      ...r,
      soundtrack_count: Number(statsById.get(r.id)?.soundtrack_count ?? 0),
      direct_count: Number(statsById.get(r.id)?.direct_count ?? 0),
    }));
    loaded.value = true;
  } catch (e) {
    loadError.value = e instanceof Error ? e.message : String(e);
  }
}

const byId = computed(() => new Map(studios.value.map((s) => [s.id, s])));
const bySlug = computed(() => new Map(studios.value.map((s) => [s.slug, s])));

const childrenOf = computed(() => {
  const map = new Map<string, Row[]>();
  for (const s of studios.value) {
    if (!s.parent_id) continue;
    if (!map.has(s.parent_id)) map.set(s.parent_id, []);
    map.get(s.parent_id)!.push(s);
  }
  for (const list of map.values()) list.sort((a, b) => a.name.localeCompare(b.name));
  return map;
});

// The studio and everything under it: none of these can be its parent.
function selfAndDescendants(id: string): Set<string> {
  const out = new Set([id]);
  const queue = [id];
  while (queue.length) {
    for (const child of childrenOf.value.get(queue.pop()!) ?? []) {
      if (!out.has(child.id)) {
        out.add(child.id);
        queue.push(child.id);
      }
    }
  }
  return out;
}

const parentName = (s: { parent_id: string | null }) =>
  s.parent_id ? (byId.value.get(s.parent_id)?.name ?? null) : null;

// ── List: search and filters ─────────────────────────────────────────────────

const FILTERS = {
  all: "All studios",
  "no-logo": "Missing logo",
  "no-description": "Missing description",
  "no-country": "Missing country",
  "no-igdb": "Not matched to IGDB",
  "top-level": "Top level (no parent)",
  edited: "Edited by hand",
  empty: "No soundtracks",
} as const;
type Filter = keyof typeof FILTERS;

const filter = ref<Filter>("all");
const listQuery = ref("");

const normalize = (s: string) =>
  s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();

function matchesFilter(s: Row, key: Filter): boolean {
  switch (key) {
    case "no-logo": return !s.logo_url;
    case "no-description": return !s.description;
    case "no-country": return !s.country;
    case "no-igdb": return s.igdb_id == null;
    case "top-level": return !s.parent_id;
    case "edited": return !!s.edited_at;
    case "empty": return s.soundtrack_count === 0;
    default: return true;
  }
}

const listed = computed(() => {
  const q = normalize(listQuery.value);
  return studios.value
    .filter((s) => matchesFilter(s, filter.value) && (!q || normalize(s.name).includes(q)))
    .sort((a, b) => b.soundtrack_count - a.soundtrack_count || a.name.localeCompare(b.name));
});

const filterCounts = computed(() => {
  const counts = {} as Record<Filter, number>;
  for (const key of Object.keys(FILTERS) as Filter[])
    counts[key] = studios.value.filter((s) => matchesFilter(s, key)).length;
  return counts;
});

// ── Selection ────────────────────────────────────────────────────────────────

const selectedId = ref<string | null>(null);
const creating = ref(false);
const selected = computed(() =>
  selectedId.value ? (byId.value.get(selectedId.value) ?? null) : null,
);
const editing = computed(() => creating.value || !!selected.value);

const savedNote = ref<string | null>(null);
const actionError = ref<string | null>(null);

function select(id: string | null, opts: { force?: boolean } = {}) {
  if (!opts.force && id === selectedId.value && !creating.value) return;
  if (!opts.force && !confirmDiscard()) return;
  creating.value = false;
  selectedId.value = id;
  savedNote.value = null;
  actionError.value = null;
  mergeTarget.value = null;
  resetForm(selected.value);
  const slug = selected.value?.slug;
  if (route.query.studio !== slug) {
    router.replace({ query: slug ? { studio: slug } : {} });
  }
  if (id) loadDetails(id);
}

function startCreate() {
  if (!confirmDiscard()) return;
  selectedId.value = null;
  creating.value = true;
  savedNote.value = null;
  actionError.value = null;
  resetForm(null);
  credits.value = [];
  aliases.value = [];
  if (route.query.studio) router.replace({ query: {} });
}

// Deep link: /admin/studios?studio=capcom
watch(
  () => [route.query.studio, loaded.value] as const,
  ([slug, ready]) => {
    if (!ready || typeof slug !== "string") return;
    const s = bySlug.value.get(slug);
    if (s && s.id !== selectedId.value) select(s.id);
  },
);

// ── Credits, divisions, old names ────────────────────────────────────────────

interface Credit {
  role: string;
  position: number;
  soundtrack: { id: string; slug: string | null; game_title: string; release_year: number };
}
interface Alias {
  slug: string;
  name: string;
  merged_at: string;
}

const credits = ref<Credit[]>([]);
const aliases = ref<Alias[]>([]);
const detailsLoading = ref(false);
const showAllCredits = ref(false);
let detailsToken = 0;

async function loadDetails(id: string) {
  const token = ++detailsToken;
  detailsLoading.value = true;
  showAllCredits.value = false;
  const [creditRes, aliasRes] = await Promise.all([
    supabase
      .from("soundtrack_studios")
      .select("role, position, soundtracks(id, slug, game_title, release_year)")
      .eq("studio_id", id),
    supabase
      .from("studio_aliases")
      .select("slug, name, merged_at")
      .eq("studio_id", id)
      .order("merged_at"),
  ]);
  if (token !== detailsToken) return;
  // supabase-js types a many-to-one embed as an array; it's a single object.
  type RawCredit = { role: string; position: number; soundtracks: Credit["soundtrack"] | Credit["soundtrack"][] };
  credits.value = ((creditRes.data ?? []) as unknown as RawCredit[])
    .map((c) => ({
      role: c.role,
      position: c.position,
      soundtrack: Array.isArray(c.soundtracks) ? c.soundtracks[0] : c.soundtracks,
    }))
    .filter((c) => !!c.soundtrack)
    .sort((a, b) => a.soundtrack.release_year - b.soundtrack.release_year);
  aliases.value = (aliasRes.data ?? []) as Alias[];
  detailsLoading.value = false;
}

const divisions = computed(() =>
  selected.value ? (childrenOf.value.get(selected.value.id) ?? []) : [],
);

function creditLabel(c: Credit): string | null {
  if (c.role === "developer") return c.position === 0 ? null : "co-developer";
  return c.role;
}

const CREDITS_SHOWN = 12;
const visibleCredits = computed(() =>
  showAllCredits.value ? credits.value : credits.value.slice(0, CREDITS_SHOWN),
);

// ── Form ─────────────────────────────────────────────────────────────────────

interface Form {
  name: string;
  parent_id: string | null;
  igdb_id: string;
  description: string;
  logo_url: string;
  country: string;
  founded_year: string;
  status: string; // "" = active (the default, stored as NULL)
  websites: StudioWebsite[];
}

function formFrom(s: Studio | null): Form {
  return {
    name: s?.name ?? "",
    parent_id: s?.parent_id ?? null,
    igdb_id: s?.igdb_id != null ? String(s.igdb_id) : "",
    description: s?.description ?? "",
    logo_url: s?.logo_url ?? "",
    country: s?.country ?? "",
    founded_year: s?.founded_year != null ? String(s.founded_year) : "",
    status: s?.status && s.status !== "active" ? s.status : "",
    websites: (s?.websites ?? []).map((w) => ({ type: w.type, url: w.url })),
  };
}

const form = ref<Form>(formFrom(null));
const original = ref<Form>(formFrom(null));

function resetForm(s: Studio | null) {
  form.value = formFrom(s);
  original.value = formFrom(s);
  logoBroken.value = false;
}

const dirty = computed(
  () => editing.value && JSON.stringify(form.value) !== JSON.stringify(original.value),
);

const saving = ref(false);
const busy = ref(false); // merge or delete in flight

function confirmDiscard(): boolean {
  if (!dirty.value || saving.value) return true;
  const what = creating.value ? "the new studio" : `"${selected.value?.name}"`;
  return window.confirm(`Discard your unsaved changes to ${what}?`);
}

onBeforeRouteLeave(() => confirmDiscard());

function onBeforeUnload(e: BeforeUnloadEvent) {
  if (!dirty.value) return;
  e.preventDefault();
  e.returnValue = "";
}

onMounted(() => {
  window.addEventListener("beforeunload", onBeforeUnload);
  loadStudios();
});
onBeforeUnmount(() => window.removeEventListener("beforeunload", onBeforeUnload));

// Name → slug. A changed slug moves the page; the old URL redirects.
const newSlug = computed(() => toSlug(form.value.name.trim()));
const slugChanges = computed(
  () => !!selected.value && !!newSlug.value && newSlug.value !== selected.value.slug,
);
const nameClash = computed(() => {
  const other = bySlug.value.get(newSlug.value);
  return other && other.id !== selected.value?.id ? other : null;
});

const parentRow = computed(() =>
  form.value.parent_id ? (byId.value.get(form.value.parent_id) ?? null) : null,
);
const parentExclude = computed(() =>
  selected.value ? selfAndDescendants(selected.value.id) : new Set<string>(),
);

// Countries: every ISO 3166-1 alpha-2 code the browser can name.
const regionNames = new Intl.DisplayNames(["en"], { type: "region" });
function countryName(code: string): string | null {
  try {
    const name = regionNames.of(code);
    return name && name !== code && name !== "Unknown Region" ? name : null;
  } catch {
    return null;
  }
}
const COUNTRIES = (() => {
  const out: { code: string; name: string }[] = [];
  for (let i = 0; i < 26; i++)
    for (let j = 0; j < 26; j++) {
      const code = String.fromCharCode(65 + i, 65 + j);
      const name = countryName(code);
      if (name) out.push({ code, name });
    }
  return out.sort((a, b) => a.name.localeCompare(b.name));
})();
const countryOptions = computed(() => {
  const code = form.value.country;
  return code && !COUNTRIES.some((c) => c.code === code)
    ? [{ code, name: code }, ...COUNTRIES]
    : COUNTRIES;
});

const LINK_TYPES = computed(() => {
  const types = new Set([...Object.keys(STUDIO_LINK_LABELS), "other"]);
  for (const w of form.value.websites) if (w.type) types.add(w.type);
  return [...types];
});
const linkLabel = (type: string) => STUDIO_LINK_LABELS[type] ?? type.replace(/-/g, " ");

function addLink() {
  form.value.websites.push({ type: "official", url: "" });
}
function removeLink(i: number) {
  form.value.websites.splice(i, 1);
}

const logoBroken = ref(false);
watch(() => form.value.logo_url, () => (logoBroken.value = false));

const CURRENT_YEAR = new Date().getFullYear();
const URL_RE = /^https?:\/\/[^\s/]+\.\S+$/i;

// Mirrors admin_save_studio's checks so mistakes show before saving.
const problems = computed(() => {
  const f = form.value;
  const out: string[] = [];
  if (!f.name.trim()) out.push("A studio needs a name.");
  else if (!newSlug.value) out.push("The name needs at least one letter or digit.");
  else if (nameClash.value)
    out.push(`“${nameClash.value.name}” already exists. To combine the two, merge them instead.`);
  const year = f.founded_year.trim();
  if (year && (!/^\d{4}$/.test(year) || +year < 1850 || +year > CURRENT_YEAR + 1))
    out.push("Founded year should be a four-digit year.");
  if (f.igdb_id.trim() && !/^\d+$/.test(f.igdb_id.trim()))
    out.push("IGDB id is a number.");
  const igdbOwner = f.igdb_id.trim()
    ? studios.value.find((s) => s.igdb_id === +f.igdb_id.trim() && s.id !== selected.value?.id)
    : null;
  if (igdbOwner) out.push(`IGDB company ${f.igdb_id.trim()} is already linked to “${igdbOwner.name}”.`);
  if (f.logo_url.trim() && !URL_RE.test(f.logo_url.trim()))
    out.push("Logo URL should be a full http(s) address.");
  f.websites.forEach((w, i) => {
    if (w.url.trim() && !URL_RE.test(w.url.trim()))
      out.push(`Link ${i + 1} should be a full http(s) address.`);
  });
  return out;
});

// Only changed fields are sent, so a field nobody touched is never rewritten
// (an untouched description keeps its IGDB credit).
function changes(): Record<string, unknown> {
  const f = form.value;
  const o = original.value;
  const p: Record<string, unknown> = {};
  const changed = (k: keyof Form) => creating.value || JSON.stringify(f[k]) !== JSON.stringify(o[k]);
  if (changed("name")) p.name = f.name.trim();
  if (changed("parent_id")) p.parent_id = f.parent_id;
  if (changed("igdb_id")) p.igdb_id = f.igdb_id.trim() ? +f.igdb_id.trim() : null;
  if (changed("description")) p.description = f.description;
  if (changed("logo_url")) p.logo_url = f.logo_url;
  if (changed("country")) p.country = f.country || null;
  if (changed("founded_year")) p.founded_year = f.founded_year.trim() ? +f.founded_year.trim() : null;
  if (changed("status")) p.status = f.status || null;
  if (changed("websites"))
    p.websites = f.websites
      .filter((w) => w.url.trim())
      .map((w) => ({ type: w.type, url: w.url.trim() }));
  return p;
}

const PRERENDER_NOTE =
  "Browsing to it in the app shows the change now; a direct visit to the page shows it after the next deploy.";

async function save() {
  if (problems.value.length || saving.value || !dirty.value) return;
  saving.value = true;
  savedNote.value = null;
  actionError.value = null;

  const wasCreating = creating.value;
  const { data, error } = await supabase.rpc("admin_save_studio", {
    p_id: wasCreating ? null : selected.value!.id,
    p: changes(),
  });
  saving.value = false;
  if (error) {
    actionError.value = error.message;
    return;
  }

  const row = data as Studio & { soundtracks_renamed: number; old_slug: string | null };
  const notes = [wasCreating ? `Created ${row.name}.` : `Saved ${row.name}.`];
  if (row.old_slug)
    notes.push(`/studio/${row.old_slug} now redirects to /studio/${row.slug}.`);
  if (row.soundtracks_renamed)
    notes.push(`${row.soundtracks_renamed} soundtrack${row.soundtracks_renamed === 1 ? "" : "s"} renamed.`);
  if (!wasCreating) notes.push(PRERENDER_NOTE);

  await loadStudios();
  creating.value = false;
  select(row.id, { force: true });
  savedNote.value = notes.join(" ");
}

function discard() {
  if (creating.value) {
    if (!confirmDiscard()) return;
    creating.value = false;
    resetForm(null);
    return;
  }
  resetForm(selected.value);
}

// ── Merge and delete ─────────────────────────────────────────────────────────

const mergeTarget = ref<Row | null>(null);
const mergeExclude = computed(() => new Set(selected.value ? [selected.value.id] : []));

function pickMergeTarget(s: { id: string }) {
  mergeTarget.value = byId.value.get(s.id) ?? null;
}

async function merge() {
  const from = selected.value;
  const into = mergeTarget.value;
  if (!from || !into || busy.value) return;
  if (dirty.value && !window.confirm(`Merging discards your unsaved edits to "${from.name}". Continue?`)) return;
  const lines = [
    `Merge "${from.name}" into "${into.name}"?`,
    "",
    `• Its ${credits.value.length} soundtrack credit${credits.value.length === 1 ? "" : "s"} move to ${into.name}.`,
    divisions.value.length
      ? `• Its ${divisions.value.length} division${divisions.value.length === 1 ? "" : "s"} move under ${into.name}.`
      : null,
    `• /studio/${from.slug} redirects to /studio/${into.slug}.`,
    `• ${into.name} keeps its own details and fills any gaps from ${from.name}.`,
    "",
    "Use this for the same studio under two names. There's no undo button.",
  ].filter((l) => l !== null);
  if (!window.confirm(lines.join("\n"))) return;

  busy.value = true;
  actionError.value = null;
  const { data, error } = await supabase.rpc("merge_studio", { p_from: from.slug, p_into: into.slug });
  busy.value = false;
  if (error) {
    actionError.value = error.message;
    return;
  }
  const r = data as { soundtracks_renamed: number; other_credits_moved: number; divisions_moved: number };
  await loadStudios();
  resetForm(null); // the merged studio's form is gone; don't prompt about it
  select(into.id, { force: true });
  savedNote.value =
    `Merged ${from.name} into ${into.name}: ${r.soundtracks_renamed} soundtrack${r.soundtracks_renamed === 1 ? "" : "s"} renamed, ` +
    `${r.other_credits_moved} other credit${r.other_credits_moved === 1 ? "" : "s"} moved, ` +
    `${r.divisions_moved} division${r.divisions_moved === 1 ? "" : "s"} moved. /studio/${from.slug} now redirects here.`;
}

const deleteBlocker = computed(() => {
  if (!selected.value) return null;
  if (detailsLoading.value) return "Checking…";
  if (credits.value.length) return "It has soundtrack credits: merge it into the right studio instead.";
  if (divisions.value.length) return "It has divisions: move them to another parent first.";
  if (aliases.value.length) return "Old URLs redirect to it: merge it instead so they keep working.";
  return null;
});

async function remove() {
  const s = selected.value;
  if (!s || deleteBlocker.value || busy.value) return;
  if (!window.confirm(`Delete "${s.name}"? It has no soundtracks, divisions or old names.`)) return;
  busy.value = true;
  actionError.value = null;
  const { error } = await supabase.rpc("admin_delete_studio", { p_id: s.id });
  busy.value = false;
  if (error) {
    actionError.value = error.message;
    return;
  }
  await loadStudios();
  resetForm(null);
  select(null, { force: true });
  savedNote.value = `Deleted ${s.name}.`;
}

// ── Display helpers ──────────────────────────────────────────────────────────

const formatDate = (iso: string | null) =>
  iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "";

const descriptionLosesCredit = computed(
  () =>
    !!selected.value &&
    selected.value.description_source === "igdb" &&
    form.value.description.trim() !== (selected.value.description ?? "").trim(),
);
</script>

<template>
  <div class="studios-admin">
    <!-- ── List ─────────────────────────────────────────────────────────── -->
    <aside class="list-panel">
      <div class="list-tools">
        <input
          v-model="listQuery"
          type="search"
          class="list-search"
          placeholder="Search studios…"
          spellcheck="false"
          autocomplete="off"
        />
        <div class="list-row">
          <select v-model="filter" class="list-filter" aria-label="Filter studios">
            <option v-for="(label, key) in FILTERS" :key="key" :value="key">
              {{ label }} ({{ filterCounts[key] ?? 0 }})
            </option>
          </select>
          <button type="button" class="btn btn--ghost" @click="startCreate">+ New</button>
        </div>
        <p class="list-count">
          {{ listed.length }} studio{{ listed.length === 1 ? "" : "s" }}
        </p>
      </div>

      <p v-if="loadError" class="msg msg--error">{{ loadError }}</p>
      <ul v-else class="studio-list">
        <li v-for="s in listed" :key="s.id">
          <button
            type="button"
            :class="['studio-row', { 'studio-row--active': s.id === selectedId }]"
            @click="select(s.id)"
          >
            <span class="row-logo">
              <img v-if="s.logo_url" :src="s.logo_url" alt="" loading="lazy" />
            </span>
            <span class="row-text">
              <span class="row-name">{{ s.name }}</span>
              <span v-if="parentName(s)" class="row-parent">in {{ parentName(s) }}</span>
            </span>
            <span class="row-count" :title="`${s.soundtrack_count} soundtracks`">
              {{ s.soundtrack_count }}
            </span>
          </button>
        </li>
      </ul>
    </aside>

    <!-- ── Editor ───────────────────────────────────────────────────────── -->
    <section class="editor">
      <p v-if="savedNote" class="msg msg--ok">{{ savedNote }}</p>
      <p v-if="actionError" class="msg msg--error">{{ actionError }}</p>

      <p v-if="!loaded && !loadError" class="hint">Loading studios…</p>

      <div v-else-if="!editing" class="empty">
        <p>Pick a studio on the left, or create a new one (for example a parent company).</p>
        <p class="hint">
          {{ filterCounts["no-logo"] }} studios have no logo,
          {{ filterCounts["no-description"] }} no description, and
          {{ filterCounts["no-igdb"] }} aren't matched to IGDB. Use the filter to work through them.
        </p>
      </div>

      <template v-else>
        <header class="editor-head">
          <div class="logo-tile">
            <img
              v-if="form.logo_url && !logoBroken"
              :src="form.logo_url"
              :alt="`${form.name} logo`"
              @error="logoBroken = true"
            />
            <span v-else class="logo-empty">{{ logoBroken ? "logo failed to load" : "no logo" }}</span>
          </div>
          <div class="head-text">
            <h2 class="head-title">{{ creating ? "New studio" : selected!.name }}</h2>
            <p v-if="selected" class="head-meta">
              /studio/{{ selected.slug }} ·
              {{ selected.soundtrack_count }} soundtrack{{ selected.soundtrack_count === 1 ? "" : "s" }}
              <template v-if="selected.direct_count !== selected.soundtrack_count">
                ({{ selected.direct_count }} its own)
              </template>
            </p>
            <p v-if="selected" class="head-meta">
              <template v-if="selected.enriched_at">IGDB details from {{ formatDate(selected.enriched_at) }}</template>
              <template v-else>Not enriched from IGDB</template>
              <template v-if="selected.edited_at"> · edited {{ formatDate(selected.edited_at) }}</template>
            </p>
          </div>
          <a
            v-if="selected"
            :href="`/studio/${selected.slug}`"
            target="_blank"
            rel="noopener"
            class="btn btn--ghost"
          >
            View page ↗
          </a>
        </header>

        <form class="card" @submit.prevent="save">
          <label class="field">
            <span>Name</span>
            <input v-model="form.name" type="text" spellcheck="false" />
            <span v-if="slugChanges && !nameClash" class="field-hint field-hint--warn">
              The page moves to /studio/{{ newSlug }}; /studio/{{ selected!.slug }} will redirect
              there, and soundtracks credited to it are renamed to match.
            </span>
            <span v-else-if="creating && newSlug" class="field-hint">/studio/{{ newSlug }}</span>
          </label>

          <div class="field">
            <span>Part of</span>
            <div v-if="parentRow" class="parent-chip">
              <button type="button" class="link-btn" @click="select(parentRow.id)">{{ parentRow.name }}</button>
              <button type="button" class="chip-x" aria-label="Remove parent" @click="form.parent_id = null">×</button>
            </div>
            <StudioPicker
              :studios="studios"
              :exclude="parentExclude"
              :parent-name="parentName"
              :placeholder="parentRow ? 'Change parent…' : 'Search for the parent company…'"
              @pick="(s) => (form.parent_id = s.id)"
            />
            <span class="field-hint">
              Its games roll up into the parent's page. Link a studio to the company that owned it
              when its games were made.
            </span>
          </div>

          <div class="grid">
            <label class="field">
              <span>Country</span>
              <select v-model="form.country">
                <option value="">—</option>
                <option v-for="c in countryOptions" :key="c.code" :value="c.code">
                  {{ c.name }} ({{ c.code }})
                </option>
              </select>
            </label>
            <label class="field">
              <span>Founded</span>
              <input v-model="form.founded_year" type="text" inputmode="numeric" placeholder="e.g. 1983" />
            </label>
            <label class="field">
              <span>Status</span>
              <select v-model="form.status">
                <option value="">Active</option>
                <option v-for="(label, key) in STUDIO_STATUS_LABELS" :key="key" :value="key">{{ label }}</option>
              </select>
            </label>
            <label class="field">
              <span>IGDB company id</span>
              <input v-model="form.igdb_id" type="text" inputmode="numeric" placeholder="none" />
            </label>
          </div>
          <p v-if="form.igdb_id !== original.igdb_id && selected" class="field-hint">
            To refetch details from the new IGDB company, run
            <code>npx tsx scripts/enrich-studios.ts --only={{ selected.slug }} --force</code>
            after saving. Fields you've filled in by hand are kept.
          </p>

          <label class="field">
            <span>Logo URL</span>
            <input v-model="form.logo_url" type="text" spellcheck="false" placeholder="https://…" />
            <span class="field-hint">Shown on a light tile, so dark logos on transparent backgrounds work best.</span>
          </label>

          <label class="field">
            <span>Description</span>
            <textarea v-model="form.description" rows="7" placeholder="What the studio is known for…" />
            <span v-if="descriptionLosesCredit" class="field-hint field-hint--warn">
              This text came from IGDB. Once edited it's shown as yours, without the “Source: IGDB.com” credit.
            </span>
          </label>

          <div class="field">
            <span>Links</span>
            <div v-for="(w, i) in form.websites" :key="i" class="link-row">
              <select v-model="w.type" :aria-label="`Link ${i + 1} type`">
                <option v-for="t in LINK_TYPES" :key="t" :value="t">{{ linkLabel(t) }}</option>
              </select>
              <input v-model="w.url" type="text" spellcheck="false" placeholder="https://…" :aria-label="`Link ${i + 1} URL`" />
              <a
                v-if="URL_RE.test(w.url.trim())"
                :href="w.url.trim()"
                target="_blank"
                rel="noopener"
                class="link-open"
                aria-label="Open link"
              >↗</a>
              <button type="button" class="chip-x" :aria-label="`Remove link ${i + 1}`" @click="removeLink(i)">×</button>
            </div>
            <button type="button" class="btn btn--ghost btn--small" @click="addLink">+ Add link</button>
          </div>

          <ul v-if="problems.length && dirty" class="problems">
            <li v-for="p in problems" :key="p">{{ p }}</li>
          </ul>

          <div class="save-row">
            <button type="submit" class="btn btn--primary" :disabled="!dirty || saving || problems.length > 0">
              {{ saving ? "Saving…" : creating ? "Create studio" : "Save changes" }}
            </button>
            <button type="button" class="btn btn--ghost" :disabled="(!dirty && !creating) || saving" @click="discard">
              {{ creating ? "Cancel" : "Discard changes" }}
            </button>
            <span v-if="dirty && !saving" class="unsaved">Unsaved changes</span>
          </div>
        </form>

        <template v-if="selected">
          <section class="card">
            <h3 class="card-title">Divisions <span class="count">{{ divisions.length }}</span></h3>
            <div v-if="divisions.length" class="chips">
              <button v-for="d in divisions" :key="d.id" type="button" class="chip" @click="select(d.id)">
                {{ d.name }} <span class="chip-meta">{{ d.soundtrack_count }}</span>
              </button>
            </div>
            <p v-else class="hint">None. To add one, open that studio and set “Part of” to {{ selected.name }}.</p>
          </section>

          <section class="card">
            <h3 class="card-title">Soundtrack credits <span class="count">{{ credits.length }}</span></h3>
            <p v-if="detailsLoading" class="hint">Loading…</p>
            <template v-else-if="credits.length">
              <div class="chips">
                <a
                  v-for="c in visibleCredits"
                  :key="`${c.soundtrack.id}-${c.role}`"
                  class="chip"
                  :href="`/soundtrack/${c.soundtrack.slug ?? c.soundtrack.id}`"
                  target="_blank"
                  rel="noopener"
                >
                  {{ c.soundtrack.game_title }}
                  <span class="chip-meta">{{ c.soundtrack.release_year }}</span>
                  <span v-if="creditLabel(c)" class="chip-role">{{ creditLabel(c) }}</span>
                </a>
              </div>
              <button
                v-if="credits.length > CREDITS_SHOWN"
                type="button"
                class="link-btn"
                @click="showAllCredits = !showAllCredits"
              >
                {{ showAllCredits ? "Show fewer" : `Show all ${credits.length}` }}
              </button>
            </template>
            <p v-else class="hint">No soundtracks credit this studio directly.</p>
            <p class="field-hint">
              A game's developer is set on the soundtrack itself (Edit Soundtrack → Studio).
            </p>
          </section>

          <section v-if="aliases.length" class="card">
            <h3 class="card-title">Old names <span class="count">{{ aliases.length }}</span></h3>
            <ul class="aliases">
              <li v-for="a in aliases" :key="a.slug">
                {{ a.name }} <span class="chip-meta">/studio/{{ a.slug }} → here, since {{ formatDate(a.merged_at) }}</span>
              </li>
            </ul>
          </section>

          <section class="card card--danger">
            <h3 class="card-title">Merge or delete</h3>
            <div class="field">
              <span>Merge {{ selected.name }} into another studio</span>
              <span class="field-hint">
                For the same studio under two names. Company renames and acquisitions should stay
                separate and be linked with “Part of” instead.
              </span>
              <div v-if="mergeTarget" class="parent-chip">
                <span>into <strong>{{ mergeTarget.name }}</strong> ({{ mergeTarget.soundtrack_count }})</span>
                <button type="button" class="chip-x" aria-label="Clear merge target" @click="mergeTarget = null">×</button>
              </div>
              <StudioPicker
                v-else
                :studios="studios"
                :exclude="mergeExclude"
                :parent-name="parentName"
                placeholder="Search for the studio to keep…"
                @pick="pickMergeTarget"
              />
              <div>
                <button type="button" class="btn btn--danger" :disabled="!mergeTarget || busy" @click="merge">
                  {{ busy ? "Working…" : "Merge…" }}
                </button>
              </div>
            </div>
            <div class="field">
              <span>Delete {{ selected.name }}</span>
              <span v-if="deleteBlocker" class="field-hint">{{ deleteBlocker }}</span>
              <div>
                <button type="button" class="btn btn--danger" :disabled="!!deleteBlocker || busy" @click="remove">
                  Delete…
                </button>
              </div>
            </div>
          </section>
        </template>
      </template>
    </section>
  </div>
</template>

<style scoped>
.studios-admin {
  display: grid;
  grid-template-columns: 300px minmax(0, 760px);
  gap: 1.5rem;
  align-items: start;
}

/* ── List ── */
.list-panel {
  position: sticky;
  top: 0;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  max-height: calc(100dvh - 7rem);
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  overflow: hidden;
}

.list-tools {
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  padding: 0.75rem 0.75rem 0;
}

.list-row {
  display: flex;
  gap: 0.5rem;
}

.list-search,
.list-filter {
  width: 100%;
  box-sizing: border-box;
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 0.45rem 0.65rem;
  font-size: 0.85rem;
  color: var(--text-primary);
  font-family: inherit;
}

.list-search:focus,
.list-filter:focus {
  outline: none;
  border-color: var(--accent);
}

.list-count {
  margin: 0;
  font-size: 0.72rem;
  color: #ffffff77;
}

.studio-list {
  list-style: none;
  margin: 0;
  padding: 0 0.4rem 0.5rem;
  overflow-y: auto;
}

.studio-row {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0.35rem 0.45rem;
  border: none;
  border-radius: 6px;
  background: none;
  color: var(--text-secondary);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.studio-row:hover {
  background: var(--surface-2);
  color: var(--text-primary);
}

.studio-row--active {
  background: var(--surface-2);
  color: var(--text-primary);
  box-shadow: inset 2px 0 0 var(--accent);
}

.row-logo {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border-radius: 5px;
  background: #f4f4f5;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.row-logo:not(:has(img)) {
  background: var(--surface-2);
}

.row-logo img {
  max-width: 85%;
  max-height: 85%;
  object-fit: contain;
}

.row-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.row-name {
  font-size: 0.83rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-parent {
  font-size: 0.7rem;
  color: #ffffff77;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.row-count {
  flex-shrink: 0;
  font-size: 0.72rem;
  color: #ffffff77;
}

/* ── Editor ── */
.editor {
  display: flex;
  flex-direction: column;
  gap: 1rem;
  min-width: 0;
}

.empty {
  background: var(--surface);
  border: 1px dashed var(--border);
  border-radius: 10px;
  padding: 1.5rem;
  color: var(--text-secondary);
  font-size: 0.9rem;
}

.empty p {
  margin: 0 0 0.5rem;
}

.editor-head {
  display: flex;
  align-items: center;
  gap: 1rem;
}

.logo-tile {
  flex-shrink: 0;
  width: 96px;
  height: 96px;
  border-radius: 12px;
  background: #f4f4f5;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: hidden;
}

.logo-tile img {
  max-width: 80%;
  max-height: 80%;
  object-fit: contain;
}

.logo-empty {
  font-size: 0.72rem;
  color: #71717a;
  text-align: center;
  padding: 0 0.5rem;
}

.head-text {
  flex: 1;
  min-width: 0;
}

.head-title {
  margin: 0 0 0.2rem;
  font-size: 1.2rem;
  font-weight: 700;
  color: var(--text-primary);
}

.head-meta {
  margin: 0;
  font-size: 0.78rem;
  color: #ffffffaa;
}

.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 1.25rem;
  display: flex;
  flex-direction: column;
  gap: 1rem;
}

.card--danger {
  border-color: rgba(248, 113, 113, 0.3);
}

.card-title {
  margin: 0;
  font-size: 0.9rem;
  font-weight: 700;
  color: var(--text-primary);
}

.count {
  font-weight: 400;
  color: #ffffff77;
  margin-left: 0.3rem;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(150px, 1fr));
  gap: 0.75rem;
}

.field {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  font-size: 0.82rem;
  color: var(--text-secondary);
}

.field input,
.field textarea,
.field select {
  background: var(--surface-2);
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 0.45rem 0.65rem;
  font-size: 0.875rem;
  color: var(--text-primary);
  font-family: inherit;
  width: 100%;
  box-sizing: border-box;
  resize: vertical;
}

.field input:focus,
.field textarea:focus,
.field select:focus {
  outline: none;
  border-color: var(--accent);
}

.field-hint {
  margin: 0;
  font-size: 0.75rem;
  color: #ffffff88;
}

.field-hint--warn {
  color: #fbbf24;
}

.field-hint code {
  font-size: 0.72rem;
  background: var(--surface-2);
  padding: 0.05rem 0.3rem;
  border-radius: 4px;
}

.parent-chip {
  display: inline-flex;
  align-items: center;
  align-self: flex-start;
  gap: 0.4rem;
  padding: 0.25rem 0.35rem 0.25rem 0.7rem;
  border-radius: 99px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-primary);
  font-size: 0.82rem;
}

.link-row {
  display: flex;
  align-items: center;
  gap: 0.5rem;
}

.link-row select {
  width: 160px;
  flex-shrink: 0;
}

.link-open {
  color: var(--text-secondary);
  text-decoration: none;
  font-size: 0.9rem;
}

.link-open:hover {
  color: var(--text-primary);
}

.chip-x {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border-radius: 50%;
  border: 1px solid var(--border);
  background: none;
  color: var(--text-secondary);
  cursor: pointer;
  line-height: 1;
  font-size: 0.95rem;
}

.chip-x:hover {
  color: #f87171;
  border-color: #f87171;
}

.link-btn {
  background: none;
  border: none;
  padding: 0;
  color: var(--accent);
  font: inherit;
  font-size: 0.82rem;
  cursor: pointer;
  align-self: flex-start;
}

.link-btn:hover {
  text-decoration: underline;
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: 0.35rem;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: 0.3rem;
  padding: 0.2rem 0.6rem;
  border-radius: 99px;
  border: 1px solid var(--border);
  background: var(--surface-2);
  color: var(--text-secondary);
  font: inherit;
  font-size: 0.75rem;
  text-decoration: none;
  cursor: pointer;
}

.chip:hover {
  border-color: var(--accent);
  color: var(--text-primary);
}

.chip-meta {
  color: #ffffff77;
  font-size: 0.7rem;
}

.chip-role {
  font-size: 0.65rem;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #fbbf24;
}

.aliases {
  margin: 0;
  padding-left: 1.1rem;
  font-size: 0.82rem;
  color: var(--text-secondary);
}

.problems {
  margin: 0;
  padding: 0.6rem 0.8rem 0.6rem 1.8rem;
  border-radius: 6px;
  background: rgba(251, 191, 36, 0.08);
  border: 1px solid rgba(251, 191, 36, 0.3);
  color: #fbbf24;
  font-size: 0.8rem;
}

.save-row {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  flex-wrap: wrap;
}

.unsaved {
  font-size: 0.78rem;
  color: #fbbf24;
}

/* ── Buttons & messages ── */
.btn {
  padding: 0.4rem 0.9rem;
  border-radius: 6px;
  font-size: 0.82rem;
  font-weight: 600;
  cursor: pointer;
  border: none;
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  white-space: nowrap;
  font-family: inherit;
  transition: opacity 0.15s;
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn--primary {
  background: var(--accent);
  color: #fff;
}

.btn--ghost {
  background: var(--surface-2);
  color: var(--text-secondary);
  border: 1px solid var(--border);
}

.btn--ghost:hover:not(:disabled) {
  color: var(--text-primary);
}

.btn--danger {
  background: rgba(248, 113, 113, 0.12);
  color: #f87171;
  border: 1px solid rgba(248, 113, 113, 0.4);
}

.btn--small {
  align-self: flex-start;
  padding: 0.3rem 0.7rem;
  font-size: 0.78rem;
}

.msg {
  font-size: 0.82rem;
  margin: 0;
  padding: 0.55rem 0.8rem;
  border-radius: 6px;
}

.msg--error {
  background: rgba(248, 113, 113, 0.1);
  color: #f87171;
  border: 1px solid rgba(248, 113, 113, 0.3);
}

.msg--ok {
  background: rgba(74, 222, 128, 0.08);
  color: #4ade80;
  border: 1px solid rgba(74, 222, 128, 0.3);
}

.hint {
  margin: 0;
  font-size: 0.85rem;
  color: #ffffffbb;
}
</style>
