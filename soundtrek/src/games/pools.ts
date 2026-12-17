// Pool filters shared by the games. Dependency-free, with relative imports
// (Node resolves no "@/" alias), so scripts can import it as well as the app.

import type { Soundtrack } from "../types/soundtrack";

/**
 * IGDB's vote count is the best "would people recognise this game?" signal in
 * the catalog. Pools use a floor on it so daily answers aren't obscure.
 */
export function wellKnown(minVotes: number) {
  return (s: Pick<Soundtrack, "rating_count">) => (s.rating_count ?? 0) >= minVotes;
}
