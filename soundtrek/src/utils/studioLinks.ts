// Link types stored in studios.websites (see scripts/enrich-studios.ts),
// with the label the studio page shows. The order is the display order.
export const STUDIO_LINK_LABELS: Record<string, string> = {
  official: "Official site",
  wikipedia: "Wikipedia",
  archive: "Archived site",
  wiki: "Fan wiki",
  twitter: "X / Twitter",
  bluesky: "Bluesky",
  facebook: "Facebook",
  instagram: "Instagram",
  youtube: "YouTube",
  twitch: "Twitch",
  discord: "Discord",
  reddit: "Reddit",
  linkedin: "LinkedIn",
  steam: "Steam",
  itch: "itch.io",
  gog: "GOG",
  epic: "Epic Games Store",
};

export const STUDIO_LINK_ORDER = Object.keys(STUDIO_LINK_LABELS);

// Only non-default statuses are stored (IGDB marks everything "active").
export const STUDIO_STATUS_LABELS: Record<string, string> = {
  defunct: "Defunct",
  merged: "Merged",
  renamed: "Renamed",
};
