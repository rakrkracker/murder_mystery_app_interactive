// Structure decks: curated creative constraints dealt (seeded) to the concept
// LLM. Small models execute an unusual combination far better than they invent
// one — variety comes from the sampler, not the model.

import type { Difficulty, MethodClass } from "@/lib/graph/types";
import type { Rng } from "./random";

export const MURDER_STRUCTURES = [
  "a quiet summons — the victim was lured away from the group on a pretext",
  "an opportunist moment — an unplanned killing when a rare chance appeared",
  "a long fuse — the mechanism of death was set in motion well before the death",
  "a staged scene — the killer dressed the death up as something innocent",
  "an interrupted ritual — the victim was killed during a private routine they never varied",
  "a borrowed setting — the killer exploited an event crowded enough to blur alibis",
] as const;

export const TWISTS = [
  "the most obviously hostile suspect is innocent",
  "the killer publicly did the victim a kindness shortly before the murder",
  "two suspects are covering for each other about something unrelated to the murder",
  "the victim knew they were in danger and told the wrong person",
  "a prized object everyone mentions is irrelevant — its location is the real clue",
  "the killer's alibi is technically true for the time everyone assumes matters",
] as const;

export const RELATIONSHIP_WEBS = [
  "a family bound by inheritance and old resentments",
  "colleagues and rivals in the same trade or institution",
  "a patron and the circle of people who depend on their money",
  "old friends reunited after years apart, each changed",
  "a household — employer, staff, and long-kept arrangements",
  "business partners whose venture is quietly failing",
] as const;

export const MOTIVE_ARCHETYPES = [
  "inheritance or a will about to change",
  "blackmail — the victim knew something ruinous",
  "a betrayed partnership or stolen credit",
  "a love affair ended or threatened",
  "protecting a family member from the victim",
  "a debt the victim was about to call in",
  "revenge for an old wrong everyone else forgot",
  "ambition — the victim stood in the way of a position or prize",
] as const;

export const SECRET_ARCHETYPES = [
  "a hidden gambling habit and mounting debts",
  "a forged document or credential",
  "a concealed romance",
  "petty theft from the victim, discovered or nearly so",
  "a hidden family connection to another person present",
  "a professional failure being covered up",
  "an addiction kept from everyone",
  "a secret plan to leave — a ticket already bought",
] as const;

// Apparent-scene presentations: what the discovery LOOKS like before the
// examiner's findings contradict it. The hook of the mystery — the death
// should open seeming innocent, impossible, or misdated. Keyed by the method
// classes that carry a staging/forensic layer (immediate-contact has none and
// is dealt only on easy).
export const PRESENTATIONS: Partial<Record<MethodClass, readonly string[]>> = {
  "staged-accident": [
    "the scene was arranged to read as a tragic accident — everything in its place, nothing to suggest another hand",
    "the scene was dressed as a suicide, complete and convincing at first look",
    "the scene suggests a natural death — as if the victim's health simply gave out",
  ],
  "delayed-action": [
    "at the apparent moment of death, every single suspect was demonstrably somewhere accounted for — no one could have done it",
    "the victim was seen alive and well by everyone long after the poison or tampering must have been at work",
  ],
  "trap-remote": [
    "the room was sealed from the inside — by every appearance, no one entered or left",
    "the fatal failure looks like pure mechanical accident; no one was anywhere near when it happened",
  ],
} as const;

export type StructureHand = {
  murderStructure: string;
  twist: string;
  relationshipWeb: string;
  motiveArchetypes: string[]; // one per suspect
  secretArchetypes: string[]; // one per suspect
  methodClass: MethodClass;
  /** Apparent-scene pattern (standard/hard). Null = plain presentation (easy). */
  presentation: string | null;
};

export type DifficultyConfig = {
  /** Minimum cards in the conviction chain (no-shortcut floor). */
  chainMin: number;
  redHerrings: number;
  /**
   * How many characters (incl. killer) had access to the means item. The
   * compiler additionally caps this at suspectCount - 1 so the means list
   * always excludes someone — a list naming every suspect eliminates no one.
   */
  meansHolders: number;
  /** How many essential cards sit behind underPressure. */
  pressureEssentials: number;
  /**
   * Cumulative pressure a personal admission (coming clean about a lie, a
   * secret, one's own grievance) requires. These cards additionally require
   * one genuinely confrontational (pressure-2) question on a relevant topic —
   * repeated mild doubt never cracks anyone open.
   */
  pressureThreshold: number;
  methodClasses: MethodClass[];
};

export const DIFFICULTY: Record<Difficulty, DifficultyConfig> = {
  easy: {
    chainMin: 3,
    redHerrings: 1,
    meansHolders: 2,
    pressureEssentials: 0,
    pressureThreshold: 2,
    methodClasses: ["immediate-contact", "staged-accident"],
  },
  standard: {
    chainMin: 4,
    redHerrings: 2,
    meansHolders: 3,
    pressureEssentials: 1,
    pressureThreshold: 3,
    // No plain immediate-contact above easy: every standard/hard mystery
    // opens with an apparent-scene hook, which needs a staging layer.
    methodClasses: ["staged-accident", "delayed-action"],
  },
  hard: {
    chainMin: 5,
    redHerrings: 2,
    meansHolders: 3,
    pressureEssentials: 2,
    pressureThreshold: 4,
    methodClasses: ["delayed-action", "trap-remote", "staged-accident"],
  },
};

export function dealHand(rng: Rng, difficulty: Difficulty, suspectCount: number): StructureHand {
  const cfg = DIFFICULTY[difficulty];
  const methodClass = rng.pick(cfg.methodClasses);
  const presentations = PRESENTATIONS[methodClass];
  return {
    murderStructure: rng.pick(MURDER_STRUCTURES),
    twist: rng.pick(TWISTS),
    relationshipWeb: rng.pick(RELATIONSHIP_WEBS),
    motiveArchetypes: rng.shuffle(MOTIVE_ARCHETYPES).slice(0, suspectCount),
    secretArchetypes: rng.shuffle(SECRET_ARCHETYPES).slice(0, suspectCount),
    methodClass,
    presentation: difficulty !== "easy" && presentations ? rng.pick(presentations) : null,
  };
}
