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
 * The FAMILIES rules are deliberately conservative name-prefix matches.
 * Ownership the name doesn't reveal (Treyarch → Activision) is listed by hand
 * in OWNED, reviewed against the IGDB enrichment's parent suggestions.
 * Existing parent links are left alone unless --force is passed, so manual
 * fixes survive a re-run; an OWNED entry may still refine a link a FAMILIES
 * rule made.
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
  // Not the holding company: it owns Bandai Namco Entertainment, not the reverse.
  { parent: "Bandai Namco Entertainment", match: /^(Bandai Namco|Namco Bandai)\s(?!Holdings)/i },
  { parent: "Namco", match: /^Namco (Tales Studio|Limited)$/ },
];

// Ownership the name doesn't reveal, reviewed by hand from the IGDB parent
// suggestions (scripts/.studio-parent-suggestions.txt). A link is listed only
// when the parent owned the studio, or it was the parent's internal team, for
// most of the games we credit to it. IGDB records today's owner, so it's
// often wrong for our catalogue: Rare → Activision, Obsidian → Bethesda,
// Psyonix → Epic and Taito → Square Enix were all left out on purpose.
// Child name → parent name; both studios must already exist.
const OWNED = new Map<string, string>([
  // Nintendo: development groups under their division
  ...[1, 2, 3, 4, 5].map((n): [string, string] => [
    `Nintendo EAD Software Development Group No.${n}`,
    "Nintendo Entertainment Analysis & Development",
  ]),
  ...[3, 4, 5, 6, 7, 8, 9, 10].map((n): [string, string] => [
    `Nintendo EPD Production Group No. ${n}`,
    "Nintendo Entertainment Planning & Development",
  ]),
  ...[1, 2, 4].map((n): [string, string] => [
    `Nintendo SPD Production Group No. ${n}`,
    "Nintendo SPD",
  ]),
  ["Monolith Soft", "Nintendo"],
  ["NDCube", "Nintendo"],
  // Sega
  ["Ryu Ga Gotoku Studio", "Sega"],
  ["Sonic Team", "Sega"],
  ["Sonic Team USA", "Sonic Team"],
  ["Team Shinobi", "Sega"],
  ["The Creative Assembly", "Sega"],
  ["Sports Interactive", "Sega"],
  ["P Studio", "Atlus"],
  ["Studio Zero", "Atlus"],
  // Activision
  ["Treyarch", "Activision"],
  ["Sledgehammer Games", "Activision"],
  ["Raven Software", "Activision"],
  ["Neversoft Entertainment", "Activision"],
  ["Vicarious Visions", "Activision"],
  ["Toys for Bob", "Activision"],
  ["Beenox", "Activision"],
  ["High Moon Studios", "Activision"],
  ["Bizarre Creations", "Activision"],
  // Electronic Arts
  ["BioWare", "Electronic Arts"],
  ["BioWare Austin", "BioWare"],
  ["BioWare Edmonton", "BioWare"],
  ["BioWare Montréal", "BioWare"],
  ["Maxis", "Electronic Arts"],
  ["Maxis Emeryville", "Maxis"],
  ["The Sims Studio", "Electronic Arts"],
  ["Criterion Games", "Electronic Arts"],
  ["Ghost Games", "Electronic Arts"],
  ["Respawn Entertainment", "Electronic Arts"],
  ["Visceral Games", "Electronic Arts"],
  ["Westwood Studios", "Electronic Arts"],
  ["Danger Close", "Electronic Arts"],
  ["Easy Studios", "Electronic Arts"],
  // Ubisoft
  ["Massive Entertainment", "Ubisoft"],
  ["Blue Byte", "Ubisoft"],
  ["RedLynx", "Ubisoft"],
  ["Nadeo", "Ubisoft"],
  // Rockstar
  ...["North", "Toronto", "Leeds", "London", "New England", "San Diego", "Vancouver"].map(
    (city): [string, string] => [`Rockstar ${city}`, "Rockstar Games"],
  ),
  // Microsoft
  ["Ensemble Studios", "Microsoft"],
  ["Digital Anvil", "Microsoft"],
  // Others
  ["Bethesda Game Studios", "Bethesda Softworks"],
  ["Blizzard North", "Blizzard Entertainment"],
  ["Black Isle Studios", "Interplay Entertainment"],
  ["Clover Studio", "Capcom"],
  ["Luminous Productions", "Square Enix"],
  ["Team Silent", "Konami Computer Entertainment Tokyo"],
  ["Team NINJA", "Koei Tecmo Games"],
  ["Team Ico", "SCE Japan Studio"],
  ["Project Aces", "Bandai Namco Studios"],
  ["Traveller's Tales", "TT Games"],
  ["TT Fusion", "TT Games"],
  ["Codemasters Southam", "Codemasters"],
  ["Crytek Budapest", "Crytek"],
  ["Crytek UK", "Crytek"],
  ["Paradox Development Studio", "Paradox Interactive"],
  ["Paradox Tinto", "Paradox Interactive"],
  ["Overkill Software", "Starbreeze Studios"],
  ["PUBG Corp", "Bluehole Studio"],
  ["Striking Distance Studios", "PUBG Corp"],
  ["ArenaNet", "NCSOFT"],
  ["HoYoverse", "miHoYo"],
  ["Studio Montagne", "Hypergryph"],
  ["Dontnod Eleven", "DON'T NOD"],
  ["Big Bad Wolf", "Cyanide Studio"],
  ["Adeline Software International", "Delphine Software"],
  ["MPS Labs", "MicroProse Software, Inc."],
  ["Midway Studios San Diego", "Midway Games"],
  ["Midway Studios Los Angeles", "Midway Games"],
]);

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

  const byName = new Map(studios.map((s) => [s.name, s]));
  const find = (name: string) => byName.get(name) ?? bySlug.get(toSlug(name));

  // OWNED parents must exist: a typo there shouldn't create a studio.
  const ownedBySlug = new Map<string, string>();
  for (const [child, parent] of OWNED) {
    const c = find(child);
    const p = find(parent);
    if (!c || !p) {
      console.warn(`! OWNED ${child} → ${parent}: ${c ? "parent" : "child"} not found, skipped`);
      continue;
    }
    ownedBySlug.set(c.slug, p.name);
  }

  const plan = new Map<string, StudioRow[]>(); // parent name → children
  let skipped = 0;
  for (const s of studios) {
    const rule = FAMILIES.find((f) => f.match.test(s.name));
    const familyParent = rule && toSlug(rule.parent) !== s.slug ? rule.parent : undefined;
    const owned = ownedBySlug.get(s.slug);
    const parent = owned ?? familyParent;
    if (!parent) continue;
    const parentSlug = find(parent)?.slug ?? toSlug(parent);
    if (s.parent_id) {
      const current = byId.get(s.parent_id)?.slug;
      if (current === parentSlug) continue; // already linked
      // An OWNED link may refine one a family rule made (Nintendo → Nintendo EAD);
      // any other existing link is a manual fix and needs --force.
      const refinesFamily = owned && familyParent && current === toSlug(familyParent);
      if (!FORCE && !refinesFamily) {
        skipped++;
        continue;
      }
    }
    if (!plan.has(parent)) plan.set(parent, []);
    plan.get(parent)!.push(s);
  }

  if (plan.size === 0) {
    console.log("Nothing to link.");
    return;
  }

  for (const [parent, children] of plan) {
    const exists = !!find(parent);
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
    let parentRow = find(parent);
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
