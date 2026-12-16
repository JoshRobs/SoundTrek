// Short labels and families for the catalog's console names (IGDB platform
// names), for the games' console badges. Anything unlisted falls back to an
// abbreviation of its name.

export type ConsoleFamily = "nintendo" | "playstation" | "xbox" | "sega" | "pc" | "arcade" | "mobile" | "other";

const CONSOLES: Record<string, [label: string, family: ConsoleFamily]> = {
  "PC (Microsoft Windows)": ["PC", "pc"],
  PC: ["PC", "pc"],
  DOS: ["DOS", "pc"],
  "PC-9800 Series": ["PC-98", "pc"],
  "Acorn Archimedes": ["ARCHIE", "pc"],
  "Amiga CD32": ["CD32", "pc"],
  "Atari ST/STE": ["ATARI ST", "pc"],
  "Commodore C64/128/MAX": ["C64", "pc"],
  "Commodore VIC-20": ["VIC-20", "pc"],
  "Apple IIGS": ["IIGS", "pc"],

  PlayStation: ["PS1", "playstation"],
  "PlayStation 2": ["PS2", "playstation"],
  "PlayStation 3": ["PS3", "playstation"],
  "PlayStation 4": ["PS4", "playstation"],
  "PlayStation 5": ["PS5", "playstation"],
  "PlayStation Portable": ["PSP", "playstation"],
  "PlayStation Vita": ["VITA", "playstation"],
  "PlayStation VR2": ["PSVR2", "playstation"],

  Xbox: ["XBOX", "xbox"],
  "Xbox 360": ["X360", "xbox"],
  "Xbox One": ["XB ONE", "xbox"],
  "Xbox Series X|S": ["XSX|S", "xbox"],

  "Nintendo Entertainment System": ["NES", "nintendo"],
  "Family Computer": ["FAMICOM", "nintendo"],
  "Family Computer Disk System": ["FDS", "nintendo"],
  "Super Nintendo Entertainment System": ["SNES", "nintendo"],
  Satellaview: ["BS-X", "nintendo"],
  "Nintendo 64": ["N64", "nintendo"],
  "Nintendo GameCube": ["GCN", "nintendo"],
  Wii: ["WII", "nintendo"],
  "Wii U": ["WII U", "nintendo"],
  "Nintendo Switch": ["SWITCH", "nintendo"],
  "Nintendo Switch 2": ["SWITCH 2", "nintendo"],
  "Game Boy": ["GB", "nintendo"],
  "Game Boy Color": ["GBC", "nintendo"],
  "Game Boy Advance": ["GBA", "nintendo"],
  "Nintendo DS": ["DS", "nintendo"],
  "Nintendo 3DS": ["3DS", "nintendo"],

  "Sega Mega Drive/Genesis": ["GENESIS", "sega"],
  "Sega Saturn": ["SATURN", "sega"],
  Dreamcast: ["DC", "sega"],

  Arcade: ["ARCADE", "arcade"],

  Android: ["ANDROID", "mobile"],
  iOS: ["iOS", "mobile"],
  "BlackBerry OS": ["BB", "mobile"],
  "Windows Mobile": ["WIN MO", "mobile"],
  "Windows Phone": ["WP", "mobile"],
  "N-Gage": ["N-GAGE", "mobile"],
  "Legacy Mobile Device": ["MOBILE", "mobile"],

  "Google Stadia": ["STADIA", "other"],
  "Web browser": ["WEB", "other"],
  "OnLive Game System": ["ONLIVE", "other"],
  "Meta Quest 2": ["QUEST 2", "other"],
  "Amazon Fire TV": ["FIRE TV", "other"],
};

export const FAMILY_COLORS: Record<ConsoleFamily, string> = {
  nintendo: "#ef4444",
  playstation: "#3b82f6",
  xbox: "#22c55e",
  sega: "#6366f1",
  pc: "#94a3b8",
  arcade: "#f59e0b",
  mobile: "#a3e635",
  other: "#a78bfa",
};

export function consoleInfo(name: string | null | undefined): { label: string; family: ConsoleFamily; color: string } {
  const known = name ? CONSOLES[name] : undefined;
  const [label, family] = known ?? [abbreviate(name ?? "?"), "other" as ConsoleFamily];
  return { label, family, color: FAMILY_COLORS[family] };
}

function abbreviate(name: string): string {
  const words = name.replace(/[()]/g, "").split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 7).toUpperCase();
  return words.map((w) => (/\d/.test(w) ? w : w[0])).join("").slice(0, 7).toUpperCase();
}
