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
      "It was a hands-on killing that the killer dressed up to look like an accident or natural death. methodFlavor describes the TRUE method ONLY (how death actually occurred) — it must not mention the staging or what the scene was made to look like; the innocent appearance belongs in apparentSceneFlavor — for this method class ALWAYS write apparentSceneFlavor, even if no apparent-scene pattern is listed below.",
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
- Method class: ${req.hand.methodClass} — ${methodGuide[req.hand.methodClass]}${
    req.hand.presentation
      ? `\n- Apparent scene (the hook): ${req.hand.presentation}. At discovery the death must LOOK like this — write apparentSceneFlavor as one concrete, era-true sentence describing the tableau exactly as found: objects, positions, marks. Pure observation — no interpretation (never "appearing to", "seemed", "perhaps", "as if"), no cause of death stated as fact, no mention of the true method, no hint of murder. The reader must be able to draw the intended wrong impression themselves.`
      : "\n- No apparent-scene pattern for this mystery: set apparentSceneFlavor to null."
  }
- Motive archetypes, one per suspect, in order: ${req.hand.motiveArchetypes.map((m, i) => `#${i + 1} ${m}`).join("; ")}
- Secret archetypes, one per suspect, in order: ${req.hand.secretArchetypes.map((s, i) => `#${i + 1} ${s}`).join("; ")}

REQUIREMENTS
- Victim: someone whose death touches every suspect. Explain in "why" what made them dangerous to know — name the CONCRETE instruments of power this victim holds in THIS role and setting (whose contract they own, what ledger they keep, which door they control), never generic menace ("threatened to expose secrets", "held power over everyone").
- Suspects: distinct ages/stations/temperaments implied by role. motiveSeed = a SPECIFIC grievance implementing that suspect's motive archetype (name sums, dates, promises broken). Every motiveSeed must be an action THIS victim, in THIS role, could credibly have taken — leverage the victim actually holds (a lead actor cannot publish reviews; a butler cannot disinherit anyone). secretSeed = a specific implementation of their secret archetype, unrelated to the murder. Every suspect's motive must feel equally serious — no throwaway motives.
- Locations: exactly 5, in this order and role: [0] the social hub where the group gathers; [1] where the body will be found; [2] where the means item was kept (access-controlled); [3] a quiet spot someone could plausibly be alone in; [4] an out-of-the-way spot someone might sneak off to. Names must fit the setting; hints say what the place is LIKE — never who may enter it, who holds its keys, or any person's name (access is the puzzle engine's business, not the hint's).
- occasion: the named event of this evening that everyone attended (the play performed, the dinner, the auction) — a proper name people would say aloud in conversation.
- alibiRecordName: the written record this venue actually keeps that fixes people's comings and goings (sign-in ledger, rehearsal log, order book) — bare noun phrase, no leading article.
- eveningLabels: 5 clock times covering one evening, chronological and era-plausible (e.g. "7:30 PM"). Times ONLY — no names, no descriptions, no dashes. All evidence anchors to these times.
- meansItemName: the specific means item (per the method class above), as a bare noun phrase with no leading article ("length of camel-hair rope", not "a length of camel-hair rope").
- methodFlavor: one sentence, concrete and era-true, describing how death actually occurred — the mechanism only, never the staging or appearance.
- apparentDocumentText: if apparentSceneFlavor mentions any written thing (a note, a letter, a telegram), give its verbatim text — one or two short sentences in the victim's apparent hand; the player must be able to read what the scene shows them. Null when the scene has no written matter.
- Names: era- and place-appropriate, no two alike, no famous people.
- Title: evocative, no spoilers.`;
}

export const conceptSelectionSchema = z.object({
  chosenIndex: z.number().int().min(0).max(2),
  reason: z.string().max(2000),
});

// ---------- motive ↔ victim coherence (judge role) ----------

export const motiveCoherenceSchema = z.object({
  incoherent: z.array(
    z.object({
      suspectIndex: z.number().int().min(0),
      problem: z.string().max(500),
    }),
  ),
});

export function motiveCoherencePrompt(c: {
  victim: { name: string; role: string; why: string };
  suspects: { name: string; role: string; motiveSeed: string }[];
}): string {
  return `You are checking a murder mystery's motives for INTERNAL COHERENCE with the victim.

THE VICTIM: ${c.victim.name}, ${c.victim.role}. What made them dangerous to know: ${c.victim.why}

Each suspect's motive describes something the victim did or was about to do to them. A motive is INCOHERENT when the victim, in their stated role, could not credibly do that thing (a lead actor does not publish reviews; a gardener does not disinherit heirs), or when it contradicts the victim description above.

SUSPECT MOTIVES:
${c.suspects.map((s, i) => `${i}. ${s.name} (${s.role}): ${s.motiveSeed}`).join("\n")}

List the indices of incoherent motives with a one-sentence problem each. Judge ONLY victim-capability and contradiction — do not flag motives for being weak, melodramatic, or clichéd. If all are coherent, return an empty list.`;
}

export function conceptSelectionPrompt(candidates: unknown[]): string {
  return `Three murder mystery concepts follow as JSON. Pick the strongest by these criteria, in order:
1. Internal coherence — do the suspects, motives, and setting belong to one believable world?
2. Specificity — concrete grievances and details, not generic ones.
3. Hook — would a player want to spend an hour in this world?
4. Distinctiveness — penalize clichés (butler did it energy, generic manor filler).

${candidates.map((c, i) => `CONCEPT ${i}:\n${JSON.stringify(c)}`).join("\n\n")}`;
}
