// The creative concept — the contract between the concept LLM call and the
// compiler. The compiler consumes ONLY this shape; for tests it can be
// produced synthetically (no LLM needed).

import { z } from "zod";
import type { MethodClass } from "@/lib/graph/types";
import type { StructureHand } from "./decks";

// Location roles are positional — the compiler relies on these indices:
//   0: social hub (where the group gathers)
//   1: murder location (where the body is found)
//   2: means location (where the weapon/vector/mechanism lived)
//   3: quiet spot (plausible to be alone in — unverifiable alibis)
//   4: away spot (off the beaten path — where a secret-keeper really was)
export const LOCATION_ROLES = ["hub", "murder", "means", "quiet", "away"] as const;

export const conceptSchema = z.object({
  title: z.string().min(3).max(900),
  setting: z.object({
    place: z.string().min(3).max(400),
    era: z.string().min(2).max(200),
    atmosphere: z.string().min(3).max(700),
  }),
  tone: z.string().min(3).max(300),
  victim: z.object({
    name: z.string().min(2).max(200),
    role: z.string().min(2).max(300),
    why: z.string().min(3).max(900),
  }),
  suspects: z
    .array(
      z.object({
        name: z.string().min(2).max(200),
        role: z.string().min(2).max(300),
        relationshipToVictim: z.string().min(3).max(500),
        motiveSeed: z.string().min(3).max(800),
        secretSeed: z.string().min(3).max(800),
      }),
    )
    .min(3)
    .max(7),
  methodFlavor: z.string().min(3).max(700),
  apparentSceneFlavor: z
    .string()
    .min(10)
    .max(500)
    .nullable()
    .default(null)
    .describe("what the death scene APPEARS to be at discovery, before the examiner contradicts it — null when the request carries no apparent-scene pattern"),
  apparentDocumentText: z
    .string()
    .min(3)
    .max(400)
    .nullable()
    .default(null)
    .describe("verbatim text of any note/letter the apparent scene mentions (one or two short plain sentences, in the victim's apparent hand) — null when the scene features no written document"),
  occasion: z
    .string()
    .max(200)
    .default("")
    .describe("the named event of the evening everyone attended (the play performed, the dinner, the auction) — a proper name people would say aloud"),
  alibiRecordName: z
    .string()
    .max(200)
    .default("")
    .describe("the written record kept at this venue that fixes people's comings and goings (sign-in ledger, rehearsal log, order book) — bare noun phrase, no leading article"),
  meansItemName: z.string().min(2).max(300),
  locations: z
    .array(
      z.object({
        name: z.string().min(2).max(200),
        hint: z.string().min(3).max(500),
      }),
    )
    .length(5),
  eveningLabels: z
    .array(z.string().min(2).max(100))
    .length(5)
    .describe("five chronological clock times for the evening's slots, times only, e.g. '7:30 PM'"),
});

export type Concept = z.infer<typeof conceptSchema> & { methodClass: MethodClass };

/** Synthetic concept for compiler tests — no LLM involved. */
export function syntheticConcept(suspectCount: number, hand: StructureHand): Concept {
  const names = ["Ada", "Bram", "Cora", "Dev", "Elsa", "Felix", "Greer"];
  return {
    title: "Test Mystery",
    setting: { place: "Blackwood House", era: "1930s", atmosphere: "storm-lashed" },
    tone: "classic",
    victim: { name: "Victor Crane", role: "financier", why: "everyone owed him" },
    suspects: Array.from({ length: suspectCount }, (_, i) => ({
      name: names[i],
      role: `guest ${i + 1}`,
      relationshipToVictim: "long association",
      motiveSeed: hand.motiveArchetypes[i] ?? "an old grievance",
      secretSeed: hand.secretArchetypes[i] ?? "a private shame",
    })),
    methodClass: hand.methodClass,
    methodFlavor: "test method",
    apparentSceneFlavor: hand.presentation ? `the scene appears innocent: ${hand.presentation}` : null,
    apparentDocumentText: hand.presentation?.includes("suicide") ? "I can carry it no further. Forgive me." : null,
    occasion: "the Harvest Dinner",
    alibiRecordName: "kitchen duty roster",
    meansItemName: "test means",
    locations: [
      { name: "Drawing Room", hint: "hub" },
      { name: "Study", hint: "murder" },
      { name: "Cellar", hint: "means" },
      { name: "Library", hint: "quiet" },
      { name: "Boathouse", hint: "away" },
    ],
    eveningLabels: ["7:00 PM", "7:45 PM", "8:30 PM", "9:15 PM", "10:00 PM"],
  };
}
