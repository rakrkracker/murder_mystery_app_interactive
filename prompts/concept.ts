// Concept generation prompts. Creativity is constraint-driven: the dealt
// structure hand forces an unusual combination; the model's job is execution.

import { z } from "zod";
import type { StructureHand } from "@/lib/compile/decks";
import { conceptSchema } from "@/lib/compile/concept";

export type ConceptRequest = {
  settingText: string;
  era: string;
  tone: string;
  suspectCount: number;
  hand: StructureHand;
};

export const conceptOutputSchema = conceptSchema;

export function conceptPrompt(req: ConceptRequest): string {
  const methodGuide: Record<string, string> = {
    "immediate-contact":
      "The killer acted in person, at close quarters, at the moment of death. The means item is a specific weapon kept somewhere access-controlled (a locked case, a private room) — NOT a generic object anyone could grab.",
    "delayed-action":
      "Death was set in motion earlier — poison or tampering with something the victim would later consume or use. The means item is the poison/tampering agent, kept somewhere access-controlled. Name the vector in the method flavor (what carried it to the victim).",
    "trap-remote":
      "The killer rigged a mechanism in advance (a loosened fixture, a sabotaged device) and was elsewhere when it did its work. The means item is the tool/component used, kept somewhere access-controlled.",
    "staged-accident":
      "It was a hands-on killing that the killer dressed up to look like an accident or natural death. The method flavor should name what it was staged to look like.",
  };

  return `You are designing the creative concept for a fair-play murder mystery. A logic engine will construct the puzzle mechanics; your job is a vivid, specific, internally coherent WORLD. Do not decide who the killer is — that is not your call.

PLAYER REQUEST
- Setting: ${req.settingText}
- Era: ${req.era}
- Tone: ${req.tone}
- Suspects: exactly ${req.suspectCount}

DEALT STRUCTURE (you must honor all of these — they are what makes this mystery unlike others)
- Murder structure: ${req.hand.murderStructure}
- Hidden twist: ${req.hand.twist}
- Relationship web: ${req.hand.relationshipWeb}
- Method class: ${req.hand.methodClass} — ${methodGuide[req.hand.methodClass]}
- Motive archetypes, one per suspect, in order: ${req.hand.motiveArchetypes.map((m, i) => `#${i + 1} ${m}`).join("; ")}
- Secret archetypes, one per suspect, in order: ${req.hand.secretArchetypes.map((s, i) => `#${i + 1} ${s}`).join("; ")}

REQUIREMENTS
- Victim: someone whose death touches every suspect. Explain in "why" what made them dangerous to know.
- Suspects: distinct ages/stations/temperaments implied by role. motiveSeed = a SPECIFIC grievance implementing that suspect's motive archetype (name sums, dates, promises broken). secretSeed = a specific implementation of their secret archetype, unrelated to the murder. Every suspect's motive must feel equally serious — no throwaway motives.
- Locations: exactly 5, in this order and role: [0] the social hub where the group gathers; [1] where the body will be found; [2] where the means item was kept (access-controlled); [3] a quiet spot someone could plausibly be alone in; [4] an out-of-the-way spot someone might sneak off to. Names must fit the setting; hints say what the place is like.
- eveningLabels: 5 short time labels covering one evening in era-appropriate style, chronological.
- meansItemName: the specific means item (per the method class above).
- methodFlavor: one sentence, concrete and era-true, describing how death occurred.
- Names: era- and place-appropriate, no two alike, no famous people.
- Title: evocative, no spoilers.`;
}

export const conceptSelectionSchema = z.object({
  chosenIndex: z.number().int().min(0).max(2),
  reason: z.string().max(2000),
});

export function conceptSelectionPrompt(candidates: unknown[]): string {
  return `Three murder mystery concepts follow as JSON. Pick the strongest by these criteria, in order:
1. Internal coherence — do the suspects, motives, and setting belong to one believable world?
2. Specificity — concrete grievances and details, not generic ones.
3. Hook — would a player want to spend an hour in this world?
4. Distinctiveness — penalize clichés (butler did it energy, generic manor filler).

${candidates.map((c, i) => `CONCEPT ${i}:\n${JSON.stringify(c)}`).join("\n\n")}`;
}
