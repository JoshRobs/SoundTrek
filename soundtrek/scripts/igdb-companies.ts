/**
 * IGDB company credits, shared by ingest.ts and backfill-credits.ts.
 *
 * A game's involved_companies become soundtrack_studios rows through the
 * set_soundtrack_credits() database function (migration 020). The worker's
 * /igdb-search endpoint mirrors this for the admin Add Soundtrack page.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

// Apicalypse fields to add to a /games query.
export const IGDB_COMPANY_FIELDS = `involved_companies.company.id,
           involved_companies.company.name,
           involved_companies.developer,
           involved_companies.publisher,
           involved_companies.porting,
           involved_companies.supporting`

export interface IGDBInvolvedCompany {
  company: { id: number; name: string }
  developer: boolean
  publisher: boolean
  porting?: boolean
  supporting?: boolean
}

// What set_soundtrack_credits expects, in IGDB's order.
export interface CompanyCredit {
  igdb_id: number
  name: string
  developer: boolean
  publisher: boolean
  porting: boolean
  supporting: boolean
}

export function toCompanyCredits(companies: IGDBInvolvedCompany[] | undefined): CompanyCredit[] {
  return (companies ?? [])
    .filter(c => c.company?.name)
    .map(c => ({
      igdb_id:    c.company.id,
      name:       c.company.name,
      developer:  !!c.developer,
      publisher:  !!c.publisher,
      porting:    !!c.porting,
      supporting: !!c.supporting,
    }))
}

// The company that becomes soundtracks.studio: the first developer, else the
// first publisher (the rule ingest has always used).
export function primaryCompany(credits: CompanyCredit[]): CompanyCredit | null {
  return credits.find(c => c.developer) ?? credits.find(c => c.publisher) ?? null
}

// soundtracks.studio for a game: our existing studio's name when we know the
// company (by IGDB id or name, including merged names), else IGDB's name.
// Writing our name keeps the primary credit on the existing studio instead of
// the sync trigger creating a near-duplicate ("Ubisoft Entertainment").
export async function primaryStudioName(
  supabase: SupabaseClient,
  credits: CompanyCredit[],
): Promise<string> {
  const primary = primaryCompany(credits)
  if (!primary) return 'Unknown'
  const { data, error } = await supabase.rpc('match_studio', {
    p_igdb_id: primary.igdb_id,
    p_name: primary.name,
  })
  if (error) throw new Error(`match_studio failed: ${error.message}`)
  return (data as { name: string }[] | null)?.[0]?.name ?? primary.name
}

export interface CreditsResult {
  credits: number
  studios_created: number
  primary_agrees: boolean
}

export async function setSoundtrackCredits(
  supabase: SupabaseClient,
  soundtrackId: string,
  credits: CompanyCredit[],
  igdbGameId: number,
): Promise<CreditsResult> {
  const { data, error } = await supabase.rpc('set_soundtrack_credits', {
    p_soundtrack_id: soundtrackId,
    p_companies: credits,
    p_igdb_game_id: igdbGameId,
  })
  if (error) throw new Error(`set_soundtrack_credits failed: ${error.message}`)
  return data as CreditsResult
}
