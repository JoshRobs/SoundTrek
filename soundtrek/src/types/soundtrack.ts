export type StreamingPlatform =
  | 'youtube'
  | 'spotify'
  | 'apple_music'
  | 'bandcamp'
  | 'soundcloud'
  | 'amazon_music'
  | 'other'

export interface StreamingLink {
  platform: StreamingPlatform
  url: string
  label?: string
}

export interface Soundtrack {
  id: string
  slug: string | null
  game_title: string
  studio: string
  composers: string[]
  console: string
  release_year: number
  cover_image_url: string | null
  cover_image_url_hd: string | null
  youtube_playlist_id: string | null
  youtube_video_id: string | null
  source_type: 'playlist' | 'video'
  spotify_id: string | null
  spotify_type: 'track' | 'album' | 'playlist' | null
  streaming_links: StreamingLink[]
  genre_tags: string[]
  theme_tags: string[]
  keyword_tags: string[]
  likes: number
  rating_count: number | null
  total_likes: number | null
  created_at: string
  description: string | null
  amazon_url: string | null
  amazon_image_url: string | null
  loaded_url: string | null
  loaded_price: number | null
  loaded_original_price: number | null
  loaded_currency: string | null
  loaded_price_updated_at: string | null
  // The IGDB game it came from (migration 020). Optional: list queries that
  // pick columns (SOUNDTRACK_LIST_COLUMNS) leave it out.
  igdb_id?: number | null
}

export interface Composer {
  slug: string
  name: string
  bio: string | null
  support_url: string | null
  image_url: string | null
  created_at: string
}

export interface StudioWebsite {
  type: string
  url: string
}

// A row of the studios table (migration 016). Content fields are filled by
// enrichment and may all be null for now.
export interface Studio {
  id: string
  slug: string
  name: string
  parent_id: string | null
  igdb_id: number | null
  description: string | null
  logo_url: string | null
  country: string | null
  founded_year: number | null
  status: 'active' | 'defunct' | 'merged' | 'renamed' | null
  websites: StudioWebsite[]
  created_at: string
  enriched_at: string | null
  // Set when edited in the admin; enrichment then only fills empty fields.
  edited_at: string | null
  // 'igdb' when the description is IGDB's own text (credited on the page).
  description_source: 'igdb' | null
}

// A row of the studio_stats view: counts roll up the studio's divisions
// (soundtrack_count); direct_count is the studio's own credits only.
export interface StudioStats {
  id: string
  slug: string
  name: string
  parent_id: string | null
  parent_slug: string | null
  parent_name: string | null
  logo_url: string | null
  soundtrack_count: number
  direct_count: number
  total_likes: number
}

export interface FilterState {
  genres: string[]
  themes: string[]
  consoles: string[]
}

export interface ExploreRow {
  type: string
  label: string
  items: Soundtrack[]
}
