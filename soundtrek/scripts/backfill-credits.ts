/**
 * SoundTrek: record every IGDB company credit on existing soundtracks
 *
 * ingest.ts now writes all of a game's companies with their roles
 * (developer, publisher, porting, supporting). Soundtracks ingested before
 * that only have their primary developer. This matches each one to its IGDB
 * game and writes the rest through set_soundtrack_credits (migration 020),
 * which also stores soundtracks.igdb_id so later runs fetch by id.
 *
 * Matching: soundtracks.igdb_id when set; else IGDB's exact game name, then a
 * case-insensitive name match, accepting only a game released within a year
 * of our release_year (remakes and reboots share titles). Unmatched and
 * ambiguous soundtracks are listed and left alone.
 *
 * The primary developer (soundtracks.studio) is never changed, except that a
 * soundtrack with no studio ("Unknown") gets IGDB's. Cases where IGDB's first
 * developer isn't our primary studio are listed in scripts/.credits-review.txt.
 *
 * Usage:
 *   npx tsx scripts/backfill-credits.ts --dry-run     # match and report only
 *   npx tsx scripts/backfill-credits.ts               # soundtracks without igdb_id
 *   npx tsx scripts/backfill-credits.ts --force       # every soundtrack again
 *   npx tsx scripts/backfill-credits.ts --only=<slug> --limit=50
 */

import { createClient } from '@supabase/supabase-js'
import { writeFileSync } from 'fs'
import 'dotenv/config'
import { toSlug } from '../src/utils/slug'
import {
  IGDB_COMPANY_FIELDS,
  type IGDBInvolvedCompany,
  type CompanyCredit,
  toCompanyCredits,
  primaryCompany,
  setSoundtrackCredits,
} from './igdb-companies'

const TWITCH_CLIENT_ID     = requireEnv('TWITCH_CLIENT_ID')
const TWITCH_CLIENT_SECRET = requireEnv('TWITCH_CLIENT_SECRET')
const SUPABASE_URL         = requireEnv('VITE_SUPABASE_URL')
const SUPABASE_SERVICE_KEY = requireEnv('SUPABASE_SERVICE_KEY')

const DRY_RUN = process.argv.includes('--dry-run')
const FORCE   = process.argv.includes('--force')
const ONLY    = process.argv.find(a => a.startsWith('--only='))?.split('=')[1]
const LIMIT   = parseInt(process.argv.find(a => a.startsWith('--limit='))?.split('=')[1] ?? '100000')

const REVIEW_FILE = 'scripts/.credits-review.txt'
const YEAR_TOLERANCE = 1

function requireEnv(name: string): string {
  const val = process.env[name]
  if (!val) throw new Error(`Missing env var: ${name}`)
  return val
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_KEY)

// ── Data ──────────────────────────────────────────────────────────────────────

interface SoundtrackRow {
  id: string
  slug: string | null
  game_title: string
  release_year: number
  studio: string
  igdb_id: number | null
}

interface StudioRow { id: string; slug: string; name: string; igdb_id: number | null }
interface AliasRow { slug: string; studio_id: string; igdb_id: number | null }

interface IGDBGame {
  id: number
  name: string
  first_release_date?: number
  version_parent?: number
  rating_count?: number
  involved_companies?: IGDBInvolvedCompany[]
}

async function loadAll<T>(table: string, columns: string): Promise<T[]> {
  const PAGE_SIZE = 1000
  const rows: T[] = []
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await supabase.from(table).select(columns).order(columns.split(',')[0].trim()).range(from, from + PAGE_SIZE - 1)
    if (error) throw error
    rows.push(...((data ?? []) as unknown as T[]))
    if (!data || data.length < PAGE_SIZE) break
  }
  return rows
}

// ── IGDB ──────────────────────────────────────────────────────────────────────

let igdbToken = ''

async function getIGDBToken(): Promise<string> {
  const res = await fetch(
    `https://id.twitch.tv/oauth2/token?client_id=${TWITCH_CLIENT_ID}&client_secret=${TWITCH_CLIENT_SECRET}&grant_type=client_credentials`,
    { method: 'POST' },
  )
  const data = (await res.json()) as { access_token?: string }
  if (!data.access_token) throw new Error('Failed to get IGDB token')
  return data.access_token
}

// IGDB allows 4 requests/second; spacing every call keeps us under it.
async function igdb<T>(body: string): Promise<T[]> {
  await sleep(260)
  const res = await fetch('https://api.igdb.com/v4/games', {
    method: 'POST',
    headers: { Authorization: `Bearer ${igdbToken}`, 'Client-ID': TWITCH_CLIENT_ID, 'Content-Type': 'text/plain' },
    body,
  })
  if (!res.ok) throw new Error(`IGDB games failed: ${res.status} ${await res.text()}`)
  return res.json() as Promise<T[]>
}

const quote = (s: string) => `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
const GAME_FIELDS = `fields id, name, first_release_date, version_parent, rating_count, ${IGDB_COMPANY_FIELDS};`

async function gamesWhere(clause: string): Promise<IGDBGame[]> {
  return igdb<IGDBGame>(`${GAME_FIELDS} where ${clause}; limit 500;`)
}

const yearOf = (g: IGDBGame) => (g.first_release_date ? new Date(g.first_release_date * 1000).getUTCFullYear() : null)

// The candidate released closest to our year (within the tolerance), main
// games before editions/ports, then the most rated.
function pickGame(s: SoundtrackRow, candidates: IGDBGame[]): { game: IGDBGame | null; note?: string } {
  if (!candidates.length) return { game: null }
  const scored = candidates
    .map(g => ({ g, diff: s.release_year && yearOf(g) != null ? Math.abs(yearOf(g)! - s.release_year) : 0 }))
    .filter(x => x.diff <= YEAR_TOLERANCE)
    .sort((a, b) =>
      a.diff - b.diff ||
      Number(a.g.version_parent != null) - Number(b.g.version_parent != null) ||
      (b.g.rating_count ?? 0) - (a.g.rating_count ?? 0))
  if (!scored.length) {
    const years = candidates.map(g => yearOf(g) ?? '?').join(', ')
    // One game with exactly this name is almost always ours, just dated
    // differently (IGDB dates early-access games by their 1.0 release).
    if (candidates.length === 1 && candidates[0].name === s.game_title) {
      return { game: candidates[0], note: `matched although IGDB dates it ${years}` }
    }
    return { game: null, note: `IGDB has "${s.game_title}" only from ${years}` }
  }
  return { game: scored[0].g }
}

// ── Main ──────────────────────────────────────────────────────────────────────

async function main() {
  const [soundtracks, studios, aliases] = await Promise.all([
    loadAll<SoundtrackRow>('soundtracks', 'id, slug, game_title, release_year, studio, igdb_id'),
    loadAll<StudioRow>('studios', 'id, slug, name, igdb_id'),
    loadAll<AliasRow>('studio_aliases', 'slug, studio_id, igdb_id'),
  ])

  let targets = soundtracks.filter(s => (ONLY ? s.slug === ONLY : FORCE || s.igdb_id == null))
  targets = targets.slice(0, LIMIT)
  if (!targets.length) {
    console.log(ONLY ? `No soundtrack with slug "${ONLY}".` : 'Every soundtrack has its credits (use --force to redo).')
    return
  }
  console.log(`Backfilling credits for ${targets.length} soundtrack(s)${DRY_RUN ? ' (dry run)' : ''}…`)
  igdbToken = await getIGDBToken()

  // 1. Match soundtracks to IGDB games.
  const matched = new Map<string, IGDBGame>()
  const notes: string[] = []

  const byId = targets.filter(s => s.igdb_id != null)
  for (let i = 0; i < byId.length; i += 200) {
    const chunk = byId.slice(i, i + 200)
    const games = await gamesWhere(`id = (${chunk.map(s => s.igdb_id).join(',')})`)
    const gameById = new Map(games.map(g => [g.id, g]))
    for (const s of chunk) {
      const g = gameById.get(s.igdb_id!)
      if (g) matched.set(s.id, g)
    }
  }

  const byName = targets.filter(s => !matched.has(s.id))
  const titles = [...new Set(byName.map(s => s.game_title))]
  const gamesByTitle = new Map<string, IGDBGame[]>()
  for (let i = 0; i < titles.length; i += 40) {
    const chunk = titles.slice(i, i + 40)
    for (const g of await gamesWhere(`name = (${chunk.map(quote).join(',')})`)) {
      if (!gamesByTitle.has(g.name)) gamesByTitle.set(g.name, [])
      gamesByTitle.get(g.name)!.push(g)
    }
    process.stdout.write(`\r  exact names: ${Math.min(i + 40, titles.length)}/${titles.length}`)
  }
  console.log('')

  const looseMatches: string[] = []
  const retry: SoundtrackRow[] = []
  for (const s of byName) {
    const { game, note } = pickGame(s, gamesByTitle.get(s.game_title) ?? [])
    if (game) {
      matched.set(s.id, game)
      if (note) looseMatches.push(`- ${s.game_title} (${s.release_year}): ${note}`)
    } else if (note) notes.push(`- ${s.game_title} (${s.release_year}): ${note}`)
    else retry.push(s)
  }

  // Case-insensitive (`~`) for titles IGDB spells with different casing.
  let done = 0
  for (const s of retry) {
    const { game, note } = pickGame(s, await gamesWhere(`name ~ ${quote(s.game_title)}`))
    if (game) {
      matched.set(s.id, game)
      if (note) looseMatches.push(`- ${s.game_title} (${s.release_year}): ${note}`)
    } else notes.push(`- ${s.game_title} (${s.release_year}): ${note ?? 'no IGDB game with this name'}`)
    process.stdout.write(`\r  case-insensitive: ${++done}/${retry.length}`)
  }
  if (retry.length) console.log('')

  // 2. Preview with the same matching rules as match_studio().
  const studioByIgdb = new Map(studios.filter(s => s.igdb_id != null).map(s => [s.igdb_id!, s]))
  const studioBySlug = new Map(studios.map(s => [s.slug, s]))
  const studioById = new Map(studios.map(s => [s.id, s]))
  const aliasByIgdb = new Map(aliases.filter(a => a.igdb_id != null).map(a => [a.igdb_id!, a]))
  const aliasBySlug = new Map(aliases.map(a => [a.slug, a]))
  const known = (c: CompanyCredit) =>
    studioByIgdb.get(c.igdb_id) ??
    studioById.get(aliasByIgdb.get(c.igdb_id)?.studio_id ?? '') ??
    studioBySlug.get(toSlug(c.name)) ??
    studioById.get(aliasBySlug.get(toSlug(c.name))?.studio_id ?? '')

  const newStudios = new Map<string, string>() // slug → name
  const newDevelopers = new Set<string>() // new studios that get a developer credit
  const roleCounts = { developer: 0, publisher: 0, porting: 0, supporting: 0 }
  const plans: { s: SoundtrackRow; game: IGDBGame; credits: CompanyCredit[]; fixStudio: string | null }[] = []
  for (const s of targets) {
    const game = matched.get(s.id)
    if (!game) continue
    const credits = toCompanyCredits(game.involved_companies)
    for (const c of credits) {
      if (!known(c) && toSlug(c.name)) {
        newStudios.set(toSlug(c.name), c.name)
        if (c.developer) newDevelopers.add(toSlug(c.name))
      }
      for (const role of Object.keys(roleCounts) as (keyof typeof roleCounts)[]) if (c[role]) roleCounts[role]++
    }
    const unknownStudio = !s.studio.trim() || s.studio.trim().toLowerCase() === 'unknown'
    const primary = primaryCompany(credits)
    const fixStudio = unknownStudio && primary ? (known(primary)?.name ?? primary.name) : null
    plans.push({ s, game, credits, fixStudio })
  }

  console.log(`\nMatched ${matched.size}/${targets.length} soundtracks to IGDB games.`)
  console.log(`Company credits from IGDB: ${roleCounts.developer} developer, ${roleCounts.publisher} publisher, ` +
    `${roleCounts.porting} porting, ${roleCounts.supporting} supporting (primary developers are already recorded).`)
  console.log(`New studios to create: ${newStudios.size} (${newDevelopers.size} as co-developers, which get public pages; ` +
    `the rest only publish, port or support)`)
  const fixes = plans.filter(p => p.fixStudio)
  if (fixes.length) console.log(`"Unknown" studios to fill from IGDB: ${fixes.length}`)
  if (looseMatches.length) {
    console.log(`\nMatched by unique name despite the year (${looseMatches.length}):`)
    for (const n of looseMatches) console.log(`  ${n}`)
  }
  if (notes.length) {
    console.log(`\nNot matched (${notes.length}), left alone:`)
    for (const n of notes.slice(0, 40)) console.log(`  ${n}`)
    if (notes.length > 40) console.log(`  … and ${notes.length - 40} more (see ${REVIEW_FILE})`)
  }

  if (DRY_RUN) {
    writeFileSync(REVIEW_FILE,
      `New studios (${newStudios.size}; * = co-developer, gets a public page):\n` +
      `${[...newStudios].sort((a, b) => a[1].localeCompare(b[1])).map(([slug, n]) => `  ${newDevelopers.has(slug) ? '*' : ' '} ${n}`).join('\n')}\n\n` +
      `Matched by unique name despite the year (${looseMatches.length}):\n${looseMatches.join('\n')}\n\n` +
      `Not matched (${notes.length}):\n${notes.join('\n')}\n`)
    console.log(`\n--dry-run: nothing written. New studio names and unmatched soundtracks are in ${REVIEW_FILE}.`)
    return
  }

  // 3. Write.
  const disagreements: string[] = []
  let credits = 0
  let created = 0
  let failed = 0
  let n = 0
  for (const { s, game, credits: list, fixStudio } of plans) {
    try {
      if (fixStudio) {
        const { error } = await supabase.from('soundtracks').update({ studio: fixStudio }).eq('id', s.id)
        if (error) throw new Error(error.message)
      }
      const r = await setSoundtrackCredits(supabase, s.id, list, game.id)
      credits += r.credits
      created += r.studios_created
      if (!r.primary_agrees) {
        const igdbDev = list.find(c => c.developer)?.name
        disagreements.push(`- ${s.game_title} (${s.release_year}): ours "${fixStudio ?? s.studio}", IGDB's first developer "${igdbDev}"`)
      }
    } catch (e) {
      failed++
      console.log(`\n  ✗ ${s.game_title}: ${(e as Error).message}`)
    }
    process.stdout.write(`\r  written: ${++n}/${plans.length}`)
  }
  console.log('')

  writeFileSync(REVIEW_FILE,
    `IGDB's first developer isn't our primary studio (${disagreements.length}). ` +
    `Usually a studio set by hand or a renamed company; fix in Edit Soundtrack if wrong:\n${disagreements.join('\n')}\n\n` +
    `Matched by unique name despite the year (${looseMatches.length}):\n${looseMatches.join('\n')}\n\n` +
    `Not matched (${notes.length}):\n${notes.join('\n')}\n`)

  console.log(`
────────────────────────────────
Soundtracks   : ${plans.length - failed} written, ${failed} failed
Credits added : ${credits}
New studios   : ${created}  (run enrich-studios.ts to fill their details)
Review        : ${disagreements.length} primary disagreements, ${notes.length} unmatched → ${REVIEW_FILE}
────────────────────────────────`)
}

main().catch(e => {
  console.error(e)
  process.exit(1)
})
