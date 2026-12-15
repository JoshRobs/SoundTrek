// What GameSearchBox emits when a dropdown result is picked.
export type SearchSelection =
  | { type: "soundtrack"; id: string }
  | { type: "composer"; slug: string }
  | { type: "studio"; slug: string };

// The route a picked search result navigates to.
export function searchSelectionPath(result: SearchSelection): string {
  switch (result.type) {
    case "composer":
      return `/composer/${result.slug}`;
    case "studio":
      return `/studio/${result.slug}`;
    case "soundtrack":
      return `/soundtrack/${result.id}`;
  }
}
