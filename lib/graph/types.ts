// ──────────────────────────────────────────────────────────────────────────
// The Information Graph — the single source of truth for a mystery.
//
// Everything player-facing (briefing, bible, chat contexts, reveal) is a
// derived view of this graph. The compiler (lib/compile) constructs it so the
// solver (lib/solve) can PROVE unique solvability before any prose exists.
//
// Truth model:
//   - Facts are propositions with an explicit `isTrue` flag. False facts exist
//     only as the content of lies (a claimed-but-false placement).
//   - Clues assert facts. Physical/document clues only assert true facts.
//     Testimony may assert false facts (the speaker is lying).
//   - The solver only "establishes" facts through fair-play trust rules; the
//     compiler guarantees no false fact can ever become established.
// ──────────────────────────────────────────────────────────────────────────

export type Difficulty = "easy" | "standard" | "hard";

export type MethodClass =
  | "immediate-contact"
  | "delayed-action"
  | "trap-remote"
  | "staged-accident";

export type Topic =
  | "whereabouts"
  | "victim"
  | "relationships"
  | "money"
  | "weapon"
  | "secrets"
  | "observations"
  | "background";

// ---------- entities ----------

export type CharacterNode = {
  id: string; // char_*
  name: string;
  role: string;
  relationshipToVictim: string;
  motiveSeed: string;
  secretSeed: string;
  isVictim: boolean;
  isKiller: boolean;
  // Naturalized (filled during generation step 5; empty until then)
  personality: string;
  voiceSheet: string;
  bio: string;
  demeanor: string; // one line shown on the suspect card
};

export type LocationNode = {
  id: string; // loc_*
  name: string;
  hint: string; // compiler-facing note of what happens here
  description: string; // naturalized
};

export type TimeSlotNode = {
  id: string; // t1..t8
  index: number;
  label: string; // e.g. "8:00–8:30 PM"
};

export type ItemNode = {
  id: string; // item_*
  name: string;
  kind: "weapon" | "vector" | "mechanism" | "evidence" | "flavor";
  locationId: string | null;
  description: string; // naturalized
};

export type MotiveNode = {
  id: string; // motive_*
  characterId: string;
  archetype: string;
  summary: string; // seeded by concept, polished later
  strength: 1 | 2 | 3; // all suspects kept comparable (anti-obviousness)
};

export type SecretNode = {
  id: string; // secret_*
  characterId: string;
  archetype: string;
  summary: string;
  // If this secret makes its holder lie about a slot, which one:
  liesAboutSlotId: string | null;
};

// ---------- ground truth ----------

export type Placement = {
  characterId: string;
  slotId: string;
  locationId: string;
};

export type MethodSpec = {
  class: MethodClass;
  flavor: string; // "poisoned sherry", "loosened stair rod"…
  meansItemId: string; // the weapon / poison / mechanism component
  // Where and when the killer had to act:
  opportunityLocationId: string;
  opportunityWindow: string[]; // slot ids
  // Who had access to the means item (must include killer + ≥1 innocent):
  meansAccessIds: string[];
  // staged-accident only: the false narrative the scene suggests
  stagedNarrative: string | null;
  /**
   * What the discovery LOOKS like before the examiner contradicts it (the
   * mystery's opening hook). Standard/hard only; null on easy and on graphs
   * generated before this field existed.
   */
  apparentScene?: string | null;
  /**
   * When the apparent scene features a written document (a note, a letter),
   * its verbatim text — the player must be able to read what the briefing
   * mentions. Null when the scene has no document; absent on older graphs.
   */
  apparentDocumentText?: string | null;
};

// ---------- propositions ----------

export type Fact =
  | {
      id: string;
      kind: "placement";
      isTrue: boolean;
      characterId: string;
      slotId: string;
      locationId: string;
    }
  | {
      id: string;
      kind: "sighting"; // witness saw subject at location during slot
      isTrue: boolean;
      witnessId: string;
      subjectId: string;
      slotId: string;
      locationId: string;
    }
  | {
      id: string;
      kind: "means-access"; // character had (or provably lacked) access
      isTrue: boolean;
      characterId: string;
      itemId: string;
      has: boolean;
    }
  | {
      id: string;
      kind: "motive";
      isTrue: boolean;
      characterId: string;
      motiveId: string;
    }
  | {
      id: string;
      kind: "secret";
      isTrue: boolean;
      characterId: string;
      secretId: string;
    }
  | {
      id: string;
      kind: "staging"; // the scene was staged to look like an accident
      isTrue: boolean;
      detail: string;
    };

/** A suspect's on-record account of their own whereabouts for one slot. */
export type Claim = {
  id: string; // claim_*
  speakerId: string;
  slotId: string;
  claimedLocationId: string;
  truthful: boolean;
  // For lies: why they lie (secret cover or being the killer) — never shown
  lieReasonSecretId: string | null;
};

// ---------- discoverables ----------

export type Clue = {
  id: string; // clue_*
  kind: "physical" | "document" | "testimony";
  speakerId: string | null; // testimony only
  assertsFactIds: string[];
  /** Compiler-written technical gist; naturalization rewrites `description`. */
  gist: string;
  description: string; // naturalized, spoiler-checked
};

export type RevealPolicy =
  | { type: "freely" }
  | { type: "ifAskedAbout"; topics: Topic[] }
  | {
      type: "underPressure";
      topics: Topic[];
      threshold: number;
      /**
       * Personal admissions (coming clean about a lie, a secret, one's own
       * grievance) additionally require one genuinely confrontational
       * (pressure-2) question on a relevant topic — accumulated mild doubt
       * alone never cracks anyone open. Absent on older graphs.
       */
      challenge?: boolean;
    }
  | { type: "never" };

export type InfoCard = {
  id: string; // card_*
  holder: { type: "dossier" } | { type: "character"; characterId: string };
  clueIds: string[];
  claimIds: string[]; // claims surfaced by this card (suspect accounts)
  topics: Topic[];
  policy: RevealPolicy;
  gist: string; // one-line notebook summary (naturalized)
  /**
   * Who this card is ABOUT. Gossip about a third party (another suspect's
   * motive) unlocks only when the question actually concerns that person —
   * never as a non-sequitur to a question about the holder themself.
   * Server-side only; absent on older graphs and on subject-less cards.
   */
  aboutCharacterId?: string | null;
};

export type RedHerring = {
  id: string;
  suspectId: string; // the innocent who looks guilty
  summary: string;
  supportCardIds: string[]; // what makes them look guilty
  debunkCardIds: string[]; // what clears them
};

export type SolutionStep = {
  id: string;
  kind: "means" | "opportunity" | "expose-lie" | "exonerate" | "debunk" | "conviction";
  subjectId: string; // character the step is about
  text: string; // human-readable inference
  requiredCardIds: string[];
};

// ---------- the graph ----------

export type MysteryMeta = {
  title: string;
  /**
   * `occasion` is the named event of the evening (the play performed, the
   * dinner, the auction) — canonical world texture so chat and reveal never
   * invent colliding names for it. Absent on older graphs.
   */
  setting: { place: string; era: string; atmosphere: string; occasion?: string };
  tone: string;
  difficulty: Difficulty;
  suspectCount: number;
  seed: number;
  victimId: string;
  killerId: string; // never serialized into player-facing views
  murderSlotId: string;
  murderLocationId: string;
  discoverySlotId: string; // when the body is found (start of play)
  structureHand: { murderStructure: string; twist: string; relationshipWeb: string };
};

export type MysteryProse = {
  styleCapsule: string;
  briefing: string; // player-facing case briefing (no spoilers)
  victimProfile: string;
  revealNarrative: string; // full-spoiler reveal, shown after accusation
};

export type MysteryGraph = {
  version: 1;
  meta: MysteryMeta;
  method: MethodSpec;
  characters: CharacterNode[];
  locations: LocationNode[];
  slots: TimeSlotNode[];
  items: ItemNode[];
  placements: Placement[];
  motives: MotiveNode[];
  secrets: SecretNode[];
  facts: Fact[];
  claims: Claim[];
  clues: Clue[];
  cards: InfoCard[];
  redHerrings: RedHerring[];
  solution: {
    steps: SolutionStep[];
    /** A minimal card subset sufficient to convict — the no-shortcut witness. */
    minimalCardIds: string[];
  };
  prose: MysteryProse | null;
};
