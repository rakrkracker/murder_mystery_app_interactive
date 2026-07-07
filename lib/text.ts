/**
 * Collapse article glitches produced by templating around proper-noun place
 * names: "the The Grand Vault" → "the Grand Vault", and "at the Elias
 * Thorne's Private Study" → "at Elias Thorne's Private Study".
 */
export function fixArticles(s: string): string {
  return s
    .replace(/\b([Tt]he) The\b/g, "$1")
    .replace(/\b[Tt]he ([A-Z][A-Za-z]+(?: [A-Z][A-Za-z.]+)*'s )/g, "$1");
}
