declare namespace YT {
  class Player {
    constructor(element: string | HTMLElement, options: PlayerOptions)
    playVideo(): void
    pauseVideo(): void
    setVolume(volume: number): void
    nextVideo(): void
    previousVideo(): void
    playVideoAt(index: number): void
    loadVideoById(videoId: string): void
    loadVideoById(opts: { videoId: string; startSeconds?: number }): void
    cueVideoById(opts: { videoId: string; startSeconds?: number }): void
    cuePlaylist(opts: { list: string; listType?: string; index?: number; startSeconds?: number }): void
    seekTo(seconds: number, allowSeekAhead: boolean): void
    getCurrentTime(): number
    getDuration(): number
    mute(): void
    unMute(): void
    getPlaylistIndex(): number
    getPlayerState(): number
    destroy(): void
  }

  interface PlayerOptions {
    videoId?: string
    width?: number | string
    height?: number | string
    playerVars?: {
      autoplay?: 0 | 1
      list?: string
      listType?: string
      rel?: 0 | 1
      controls?: 0 | 1
      disablekb?: 0 | 1
      fs?: 0 | 1
      playsinline?: 0 | 1
      iv_load_policy?: 1 | 3
    }
    events?: {
      onReady?: (e: { target: Player }) => void
      onStateChange?: (e: { target: Player; data: number }) => void
      onError?: (e: { target: Player; data: number }) => void
    }
  }
}

interface Window {
  YT: typeof YT
  onYouTubeIframeAPIReady?: () => void
}

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string
  readonly VITE_SUPABASE_ANON_KEY: string
  readonly VITE_YOUTUBE_API_KEY?: string
}
