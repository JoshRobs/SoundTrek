import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import vueDevTools from "vite-plugin-vue-devtools";
import { resolve } from "path";
import { GAMES } from "./src/games/catalog";

function toSlug(name: string): string {
  return name
    .toLowerCase()
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export default defineConfig({
  plugins: [vue(), vueDevTools()],
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
    },
  },
  server: {
    host: true, // or '0.0.0.0'
  },
  define: {
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().split("T")[0]),
  },
  // @ts-ignore — vite-ssg extends the config type at build time
  ssgOptions: {
    script: "async",
    formatting: "minify",
    async includedRoutes(paths: string[]) {
      const { createClient } = await import("@supabase/supabase-js");
      const { config } = await import("dotenv");
      config();

      const supabase = createClient(
        process.env.VITE_SUPABASE_URL!,
        process.env.VITE_SUPABASE_ANON_KEY!,
      );

      // PostgREST caps a select at 1000 rows, so page through the table —
      // otherwise everything past the first 1000 soundtracks isn't prerendered.
      const rows: any[] = [];
      const PAGE_SIZE = 1000;
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await supabase
          .from("soundtracks")
          .select("id, slug, composers, genre_tags, theme_tags, console")
          .order("id")
          .range(from, from + PAGE_SIZE - 1);
        if (error) throw error;
        rows.push(...(data ?? []));
        if (!data || data.length < PAGE_SIZE) break;
      }

      const soundtrackPaths = rows.map((s: any) => `/soundtrack/${s.slug ?? s.id}`);

      const composerPaths = [
        ...new Set(rows.flatMap((s: any) => (s.composers ?? []).map(toSlug))),
      ].map((slug) => `/composer/${slug}`);

      // Studio slugs come from the studios table (migration 016) rather than
      // being re-derived from soundtracks.studio, so they always match the
      // app's links, and parent studios with no direct credits of their own
      // (e.g. "Ubisoft") are prerendered too.
      const studioPaths: string[] = [];
      for (let from = 0; ; from += PAGE_SIZE) {
        const { data, error } = await supabase
          .from("studio_stats")
          .select("slug")
          .gt("soundtrack_count", 0)
          .order("slug")
          .range(from, from + PAGE_SIZE - 1);
        if (error) throw error;
        studioPaths.push(...(data ?? []).map((s: any) => `/studio/${s.slug}`));
        if (!data || data.length < PAGE_SIZE) break;
      }

      const categoryEntries: string[] = [];
      for (const s of rows) {
        for (const tag of s.genre_tags ?? [])
          categoryEntries.push(`/category/genre/${toSlug(tag)}`);
        for (const tag of s.theme_tags ?? [])
          categoryEntries.push(`/category/theme/${toSlug(tag)}`);
        if (s.console)
          categoryEntries.push(`/category/console/${toSlug(s.console)}`);
      }
      const categoryPaths = [...new Set(categoryEntries)];

      // Each game's page ships its chrome and rules as HTML; the puzzle itself
      // mounts client-side (it depends on the player's date).
      const gamePaths = GAMES.filter((g) => g.status !== "soon").map((g) => `/games/${g.id}`);

      // /discover is only a redirect now (router + _redirects); prerendering
      // it would write a copy of the catalog page under the old URL.
      const staticPaths = paths.filter((p) => !p.includes(":") && p !== "/discover");
      return [
        ...staticPaths,
        ...gamePaths,
        ...soundtrackPaths,
        ...composerPaths,
        ...studioPaths,
        ...categoryPaths,
      ];
    },
  },
});
