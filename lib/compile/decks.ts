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

export type StructureHand = {
  murderStructure: string;
  twist: string;
  relationshipWeb: string;
  motiveArchetypes: string[]; // one per suspect
  secretArchetypes: string[]; // one per suspect
  methodClass: MethodClass;
};

export type DifficultyConfig = {
  /** Minimum cards in the conviction chain (no-shortcut floor). */
  chainMin: number;
  redHerrings: number;
  /** How many characters (incl. killer) had access to the means item. */
  meansHolders: number;
  /** How many essential cards sit behind underPressure. */
  pressureEssentials: number;
  methodClasses: MethodClass[];
};

export const DIFFICULTY: Record<Difficulty, DifficultyConfig> = {
  easy: {
    chainMin: 3,
    redHerrings: 1,
    meansHolders: 2,
    pressureEssentials: 0,
    methodClasses: ["immediate-contact", "staged-accident"],
  },
  standard: {
    chainMin: 4,
    redHerrings: 2,
    meansHolders: 3,
    pressureEssentials: 1,
    methodClasses: ["immediate-contact", "staged-accident", "delayed-action"],
  },
  hard: {
    chainMin: 5,
    redHerrings: 2,
    meansHolders: 3,
    pressureEssentials: 2,
    methodClasses: ["delayed-action", "trap-remote", "staged-accident"],
  },
};

export function dealHand(rng: Rng, difficulty: Difficulty, suspectCount: number): StructureHand {
  const cfg = DIFFICULTY[difficulty];
  return {
    murderStructure: rng.pick(MURDER_STRUCTURES),
    twist: rng.pick(TWISTS),
    relationshipWeb: rng.pick(RELATIONSHIP_WEBS),
    motiveArchetypes: rng.shuffle(MOTIVE_ARCHETYPES).slice(0, suspectCount),
    secretArchetypes: rng.shuffle(SECRET_ARCHETYPES).slice(0, suspectCount),
    methodClass: rng.pick(cfg.methodClasses),
  };
}
