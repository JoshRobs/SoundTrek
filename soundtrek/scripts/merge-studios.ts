/**
 * SoundTrek: merge duplicate studios
 *
 * Folds each studio in MERGES into its counterpart with the merge_studio()
 * database function (migration 018), one transaction per pair. The merged
 * studio's slug becomes an alias: its old URL redirects (client-side, and a
 * 301 from the _redirects file the build generates), and the sync trigger
 * credits the survivor when a soundtrack is saved under the old name.
 *
 * What counts as a duplicate: the same studio written differently (legal
 * suffix, capitalisation, plural, or Sony's SCE/SIE prefix). Company renames
 * and mergers (Namco Bandai Games → Bandai Namco Games, Sega Enterprises →
 * Sega) are separate studios linked through parent_id, not merged here.
 *
 * Already-merged pairs are skipped, so it is safe to rerun after adding to
 * the list. To undo a merge, the alias row keeps the old name and igdb_id.
 *
 * Usage:
 *   npx tsx scripts/merge-studios.ts --dry-run
 *   npx tsx scripts/merge-studios.ts
 */

import { createClient } from "@supabase/supabase-js";
import "dotenv/config";

const SUPABASE_URL = requireEnv("VITE_SUPABASE_URL");
const SUPABASE_SERVICE_KEY = requireEnv("SUPABASE_SERVICE_KEY");
const DRY_RUN = process.argv.includes("--dry-run");

function requireEnv(name: string): string {
  const val = process.env[name];
  if (!val) throw new Error(`Missing env var: ${name}`);
  return val;
}

// [duplicate slug, surviving slug], reviewed 2026-12-15.
const MERGES: [from: string, into: string][] = [
  ["ryu-ga-gotoku-studios", "ryu-ga-gotoku-studio"], // plural; IGDB has one company
  ["sie-santa-monica-studio", "santa-monica-studio"], // Sony prefix
  ["sce-santa-monica-studio", "santa-monica-studio"], // Sony prefix
  ["sce-bend-studio", "bend-studio"], // Sony prefix
  ["sie-japan-studio", "sce-japan-studio"], // Sony prefix; no unprefixed row
  ["namco-bandai-games-inc", "namco-bandai-games"], // legal suffix, capitals
  ["namco-limited", "namco"], // legal suffix
];

const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY);

async function main() {
  const slugs = [...new Set(MERGES.flat())];
  const [{ data: studios, error: e1 }, { data: aliases, error: e2 }] = await Promise.all([
    supabase.from("studios").select("id, slug, name").in("slug", slugs),
    supabase.from("studio_aliases").select("slug, studio_id").in("slug", slugs),
  ]);
  if (e1 || e2) throw e1 ?? e2;
  const bySlug = new Map((studios ?? []).map((s) => [s.slug, s]));
  const aliased = new Map((aliases ?? []).map((a) => [a.slug, a.studio_id]));

  let done = 0;
  for (const [from, into] of MERGES) {
    const target = bySlug.get(into);
    if (aliased.has(from)) {
      const ok = target && aliased.get(from) === target.id;
      console.log(`${ok ? "·" : "!"} ${from} already merged${ok ? "" : " into a different studio"}`);
      continue;
    }
    const source = bySlug.get(from);
    if (!source || !target) {
      console.log(`! skip ${from} → ${into}: ${!source ? from : into} not found`);
      continue;
    }

    if (DRY_RUN) {
      const { count } = await supabase
        .from("soundtrack_studios")
        .select("*", { count: "exact", head: true })
        .eq("studio_id", source.id);
      console.log(`would merge ${source.name} → ${target.name} (${count ?? 0} credits)`);
      continue;
    }

    const { data, error } = await supabase.rpc("merge_studio", { p_from: from, p_into: into });
    if (error) throw new Error(`${from} → ${into}: ${error.message}`);
    const r = data as {
      soundtracks_renamed: number;
      other_credits_moved: number;
      divisions_moved: number;
    };
    console.log(
      `✓ ${source.name} → ${target.name}: ${r.soundtracks_renamed} soundtracks, ` +
        `${r.other_credits_moved} other credits, ${r.divisions_moved} divisions`,
    );
    done++;
  }
  if (DRY_RUN) console.log("\n--dry-run: nothing written.");
  else console.log(`\n${done} merged.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
