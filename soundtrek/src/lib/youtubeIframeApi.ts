// Singleton loader for the YouTube IFrame API. Shared by the persistent player
// (usePlayerControls) and the games' clip player — the API announces itself
// through one global callback, so two loaders would clobber each other.

let ready = false;
const waiting: (() => void)[] = [];

export function loadYTApi(): Promise<void> {
  return new Promise((resolve) => {
    if (ready || (typeof window !== "undefined" && window.YT?.Player)) {
      ready = true;
      resolve();
      return;
    }
    waiting.push(resolve);
    if (document.querySelector('script[src*="youtube.com/iframe_api"]')) return;

    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      ready = true;
      waiting.forEach((cb) => cb());
      waiting.length = 0;
    };
    const tag = document.createElement("script");
    tag.src = "https://www.youtube.com/iframe_api";
    document.head.appendChild(tag);
  });
}
