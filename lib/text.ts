/**
 * Collapse article glitches produced by templating around proper-noun place
 * names: "the The Grand Vault" → "the Grand Vault", "at the Elias
 * Thorne's Private Study" → "at Elias Thorne's Private Study", and item names
 * that arrive with their own article: "the a length of rope" → "the length of
 * rope".
 */
export function fixArticles(s: string): string {
  return s
    .replace(/\b([Tt]he) The\b/g, "$1")
    .replace(/\b([Tt]he) an? (?=[a-z])/g, "$1 ")
    .replace(/\b[Tt]he ([A-Z][A-Za-z]+(?: [A-Z][A-Za-z.]+)*'s )/g, "$1");
}

/** Word n-grams of a normalized text — the unit of verbatim-overlap checks. */
export function shingles(s: string, n = 4): string[] {
  const words = s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i + n <= words.length; i++) out.push(words.slice(i, i + n).join(" "));
  return out;
}
