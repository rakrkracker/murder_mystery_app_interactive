// Deterministic prose-quality validators. LLM judges are soft checks; these
// are the hard floor — cheap, reliable, and immune to provider weather.

/** Stock period exclamations that read as parody when repeated. */
const STOCK_TICS = [
  "by jove",
  "what-ho",
  "what ho",
  "poppycock",
  "a spot of bother",
  "the devil to pay",
  "old sport",
  "old chap",
  "old bean",
  "by george",
  "good heavens",
  "gadzooks",
  "egad",
  "blimey",
  "crikey",
  "tally-ho",
  "by gum",
  "i do declare",
  "well i never",
];

/**
 * Phrases the style capsule singles out (vocabulary, banned words, motifs are
 * quoted in the capsule text) plus the stock tic list. These are the phrases
 * whose repetition or misplacement marks capsule-driven spam.
 */
export function extractCapsulePhrases(capsule: string): string[] {
  const quoted = [...capsule.matchAll(/['‘’"“”]([^'‘’"“”]{3,40})['‘’"“”]/g)]
    .map((m) => m[1].trim().toLowerCase())
    .filter((p) => p.length >= 3 && /[a-z]/.test(p));
  return [...new Set([...quoted, ...STOCK_TICS])];
}

function occurrences(haystack: string, phrase: string): number {
  const esc = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(?<![a-z])${esc}(?![a-z])`, "gi");
  return (haystack.match(re) ?? []).length;
}

const HONORIFICS = new Set(["dr", "mr", "mrs", "ms", "miss", "lady", "lord", "sir", "professor", "madame", "monsieur", "captain", "colonel", "reverend"]);
const STOPWORDS = new Set(["the", "and", "with", "from", "that", "this", "were", "was", "their", "them", "over", "into"]);

/**
 * Positive coverage: the load-bearing content of a gist must survive its
 * naturalized rewrite. Checks three things against the description —
 * character names (any substantive name token), key words of strict entities
 * (locations, slot labels, item names), and every number.
 * Returns an error string for retry feedback, or null when covered.
 */
export function coverageGaps(opts: {
  gist: string;
  description: string;
  characterNames: string[];
  strictEntities: string[];
}): string | null {
  const desc = opts.description.toLowerCase();
  const gist = opts.gist.toLowerCase();
  const missing: string[] = [];

  const nameTokens = (name: string) =>
    name
      .toLowerCase()
      .split(/[^a-z']+/)
      .filter((t) => t.length >= 3 && !HONORIFICS.has(t.replace(/'/g, "")));

  for (const name of opts.characterNames) {
    if (!gist.includes(name.toLowerCase())) continue;
    if (!nameTokens(name).some((t) => desc.includes(t))) missing.push(`the person "${name}"`);
  }
  for (const entity of opts.strictEntities) {
    if (!gist.includes(entity.toLowerCase())) continue;
    const words = entity
      .toLowerCase()
      .split(/[^a-z0-9:']+/)
      .filter((w) => w.length >= 4 && !STOPWORDS.has(w));
    if (words.length > 0 && !words.some((w) => desc.includes(w))) missing.push(`the place/time "${entity}"`);
  }
  const digits = (s: string) => [...s.matchAll(/\d[\d,.]*/g)].map((m) => m[0].replace(/[^0-9]/g, ""));
  const descDigits = new Set(digits(desc));
  for (const n of new Set(digits(gist))) {
    if (!descDigits.has(n)) missing.push(`the figure "${n}"`);
  }

  if (missing.length === 0) return null;
  return `the rewrite dropped information the gist states — it must still convey ${missing.join(", ")}`;
}

/**
 * Observation discipline for scene/evidence text: the words that interpret a
 * scene rather than describe it. Player-facing evidence must convey what was
 * THERE; drawing conclusions is the player's job.
 * Returns an error string for retry feedback, or null when clean.
 */
export function interpretiveLanguage(text: string): string | null {
  const STEMS = [
    "appear",
    "apparent",
    "seem",
    "perhaps",
    "suggest",
    "evident",
    "likely",
    "presumabl",
    "as if",
    "as though",
    "must have",
  ];
  const lower = text.toLowerCase();
  const found = STEMS.filter((s) => new RegExp(`\\b${s}`, "i").test(lower));
  if (found.length === 0) return null;
  return `describe only what is physically there — remove interpretive language (${found.map((f) => `"${f}"`).join(", ")}); the reader draws their own conclusions`;
}

/**
 * The true-method sentence (methodFlavor) must describe the mechanism only —
 * staging belongs exclusively to the apparent scene. Two contradictory
 * stagings in one graph confuse every downstream text.
 * Returns an error string for retry feedback, or null when clean.
 */
export function stagingLanguage(text: string): string | null {
  const PHRASES = ["to appear", "to look like", "to seem", "made to look", "staged", "dressed", "disguise", "as if", "as though", "passed off"];
  const lower = text.toLowerCase();
  const found = PHRASES.filter((p) => lower.includes(p));
  if (found.length === 0) return null;
  return `describe only how death actually occurred — remove staging/appearance language (${found.map((f) => `"${f}"`).join(", ")}); the staged appearance belongs in apparentSceneFlavor`;
}

/**
 * The reveal narrative is shown after EVERY outcome (right accusation, wrong
 * accusation, half-case), so it must never address the reader's accusation —
 * "your accusation misses its mark" read by a player who was right is a bug.
 * Returns an error string for retry feedback, or null when clean.
 */
export function accusationFraming(text: string): string | null {
  const PATTERNS: [RegExp, string][] = [
    [/\byour accusation\b/i, "your accusation"],
    [/\byou (?:have |now |had )?accuse[ds]?\b/i, "you accused"],
    [/\bthe hand you\b/i, "the hand you (point)"],
    [/\byou point(?:ed)?\b/i, "you point(ed)"],
    [/\byour (?:verdict|suspicion|instinct|choice)s?\b/i, "your verdict/suspicion"],
    [/\byou (?:were|are) (?:right|wrong|correct|mistaken)\b/i, "you were right/wrong"],
    [/\byou (?:have )?(?:named|chosen|picked|fingered)\b/i, "you named/chose"],
  ];
  const found = PATTERNS.filter(([re]) => re.test(text)).map(([, label]) => label);
  if (found.length === 0) return null;
  return `the reveal is shown after every outcome and must not reference the reader's accusation — remove second-person accusation framing (${found.map((f) => `"${f}"`).join(", ")}); begin from the scene and the evidence, not the verdict`;
}

/**
 * Tic/idiom discipline for one generated text.
 * - "plain" register (documents, reports, evidence descriptions, briefing
 *   narration, personality/bio fields): capsule phrases and stock tics must
 *   not appear at all.
 * - "voice" register (testimony quotations, character speech): each phrase at
 *   most once.
 * Returns an error string for retry feedback, or null when clean.
 */
export function ticViolations(
  text: string,
  capsule: string,
  register: "plain" | "voice",
): string | null {
  const lower = text.toLowerCase();
  const bad: string[] = [];
  for (const phrase of extractCapsulePhrases(capsule)) {
    const n = occurrences(lower, phrase);
    if (register === "plain" ? n > 0 : n > 1) bad.push(`"${phrase}" ×${n}`);
  }
  if (bad.length === 0) return null;
  return register === "plain"
    ? `remove idioms/verbal tics — this is written report/narration prose, not speech: ${bad.join(", ")}`
    : `verbal tics repeated (each may appear at most once): ${bad.join(", ")}`;
}
