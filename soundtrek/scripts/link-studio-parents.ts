/**
 * SoundTrek studio hierarchy: link division studios to their parent company
 *
 * IGDB credits a game to the internal division that made it ("Nintendo EAD",
 * "Capcom Production Studio 1", "Ubisoft Montreal"), so without a parent link
 * the Nintendo studio page lists only the handful of games credited to plain
 * "Nintendo". This sets studios.parent_id from the curated FAMILIES rules
 * below, creating the parent studio if it doesn't exist yet. studio_stats and
 * studio_soundtracks() roll a parent's divisions up into it.
 *
 * The rules are deliberately conservative name-prefix matches. Corporate
 * ownership that the name doesn't reveal (Naughty Dog → Sony) comes from the
 * IGDB enrichment pass instead. Existing parent links are left alone unless
 * --force is passed, so manual fixes survive a re-run.
 *
 * Usage:
 *   npx tsx scripts/link-studio-parents.ts --dry-run   # print the plan only
 *   npx tsx scripts/link-studio-parents.ts
 *   npx tsx scripts/link-studio-parents.ts --force     # also overwrite existing links
 */

import { createClient } from "@supabase/supabase-js";
import "dotenv/config";
import { toSlug } from "../src/utils/slug";

const SUPABASE_URL = requireEnv("VITE_SUPABASE_URL");
const SUPABASE_SERVICE_KEY = requireEnv("SUPABASE_SERVICE_KEY");

const DRY_RUN = process.argv.includes("--dry-run");
const FORCE = process.argv.includes("--force");

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing env var: ${name}`);
  return val;
}

// First matching rule wins. A studio is never made its own child: the parent
// name itself (e.g. "Nintendo") doesn't match its own rule, which requires a
// suffix after the prefix.
const FAMILIES: { parent: string; match: RegExp }[] = [
  { parent: "Nintendo", match: /^Nintendo\s/ },
  { parent: "Capcom", match: /^Capcom\s/ },
  { parent: "Konami", match: /^Konami\s/ },
  { parent: "Sega", match: /^Sega\s/ },
  { parent: "Square Enix", match: /^Square Enix\s/ },
  // Pre-merger Square divisions stay under Square, not Square Enix.
  { parent: "Square", match: /^Square (Product Development|Osaka|USA)\b/ },
  { parent: "Electronic Arts", match: /^(EA|Electronic Arts)\s/ },
  { parent: "Ubisoft", match: /^Ubisoft\s/ },
  { parent: "Bandai Namco Entertainment", match: /^(Bandai Namco|Namco Bandai)\s/i },
  { parent: "Namco", match: /^Namco (Tales Studio|Limited)$/ },
];

interface StudioRow {
  id: string;
  slug: string;
  name: string;
  parent_id: string | null;
}

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

async function loadStudios(): Promise<StudioRow[]> {
  // PostgREST caps a select at 1000 rows; there are more studios than that.
  const PAGE_SIZE = 1000;
  const rows: StudioRow[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase
      .from("studios")
      .select("id, slug, name, parent_id")
      .order("id")
      .range(from, from + PAGE_SIZE - 1);
    if (error) throw error;
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE_SIZE) break;
  }
  return rows;
}

async function main() {
  const studios = await loadStudios();
  const bySlug = new Map(studios.map((s) => [s.slug, s]));
  const byId = new Map(studios.map((s) => [s.id, s]));

  const plan = new Map<string, StudioRow[]>(); // parent name → children
  let skipped = 0;
  for (const s of studios) {
    const rule = FAMILIES.find((f) => f.match.test(s.name));
    if (!rule || toSlug(rule.parent) === s.slug) continue;
    const parentSlug = toSlug(rule.parent);
    if (s.parent_id) {
      if (byId.get(s.parent_id)?.slug === parentSlug) continue; // already linked
      if (!FORCE) {
        skipped++;
        continue;
      }
    }
    if (!plan.has(rule.parent)) plan.set(rule.parent, []);
    plan.get(rule.parent)!.push(s);
  }

  if (plan.size === 0) {
    console.log("Nothing to link.");
    return;
  }

  for (const [parent, children] of plan) {
    const exists = bySlug.has(toSlug(parent));
    console.log(`\n${parent}${exists ? "" : "  (new studio)"}`);
    for (const c of children.sort((a, b) => a.name.localeCompare(b.name)))
      console.log(`  └ ${c.name}`);
  }
  const total = [...plan.values()].reduce((n, c) => n + c.length, 0);
  console.log(`\n${total} studios → ${plan.size} parents`);
  if (skipped) console.log(`${skipped} already have a different parent (use --force to overwrite)`);

  if (DRY_RUN) {
    console.log("\n--dry-run: nothing written.");
    return;
  }

  for (const [parent, children] of plan) {
    const parentSlug = toSlug(parent);
    let parentRow = bySlug.get(parentSlug);
    if (!parentRow) {
      const { data, error } = await supabase
        .from("studios")
        .insert({ slug: parentSlug, name: parent })
        .select("id, slug, name, parent_id")
        .single();
      if (error) throw error;
      parentRow = data as StudioRow;
      bySlug.set(parentSlug, parentRow);
    }
    const { error } = await supabase
      .from("studios")
      .update({ parent_id: parentRow.id })
      .in("id", children.map((c) => c.id));
    if (error) throw error;
    console.log(`✓ ${parent}: linked ${children.length}`);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
