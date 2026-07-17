// Character chat prompts. STRUCTURAL SPOILER PROTECTION: the system prompt is
// built fresh each turn from the character's persona, their on-record claims
// (presented as their truth — the killer's cover story included), and ONLY the
// information cards the player has unlocked. Locked knowledge is absent from
// context; the model cannot leak what it does not have.

import { z } from "zod";
import type { InfoCard, MysteryGraph, Topic } from "@/lib/graph/types";

export const TOPICS: Topic[] = [
  "whereabouts",
  "victim",
  "relationships",
  "money",
  "weapon",
  "secrets",
  "observations",
  "background",
];

// ---------- player-message classifier (utility role) ----------

export const messageTagSchema = z.object({
  topics: z.array(z.enum(["whereabouts", "victim", "relationships", "money", "weapon", "secrets", "observations", "background"])),
  pressure: z.number().int().min(0).max(2),
  subjectScope: z.enum(["interviewee", "general", "named"]),
  subjectNames: z.array(z.string()),
});

export function messageTagPrompt(message: string, characterName: string, castNames: string[]): string {
  return `A detective is questioning ${characterName}, a murder suspect. Classify the detective's message.

TOPICS (choose all that apply — tag a topic ONLY when the message asks for that kind of information; do NOT tag a topic merely because a person, place, or the deceased is mentioned in passing):
- whereabouts: where someone was, alibis, movements, timing of the evening
- victim: the deceased themselves — their habits, their death, the scene
- relationships: how people relate — affection, rivalry, romance, employment
- money: debts, inheritance, payments, business dealings
- weapon: the means of death, access to it, where it was kept
- secrets: what someone is hiding, inconsistencies, "the truth"
- observations: what the suspect saw or heard, other people's behavior
- background: the suspect's own history, work, life story
Example: "Are you sure you saw her enter his room?" asks only what the suspect SAW — tag observations, NOT victim or relationships, even though a person and a room are mentioned.

PRESSURE (one number):
- 0: polite or neutral questioning — including requests softened as routine ("just a formality", "for the record", "for bookkeeping")
- 1: pointed — noting an inconsistency, expressing doubt, repeating an unanswered question
- 2: confrontational — presenting their lie or contrary evidence back to them, directly demanding the truth, accusing them of hiding something

SUBJECT — who is the question actually about?
- subjectScope "interviewee": about ${characterName} themself (their whereabouts, their story, their feelings)
- subjectScope "general": a broad sweep over everyone or anyone ("who had reason to hate her?", "did anyone act strangely?")
- subjectScope "named": about one or more specific people other than ${characterName}
- subjectNames: the people the question concerns, copied EXACTLY from this cast list (empty unless scope is "named"):
${castNames.map((n) => `  - ${n}`).join("\n")}

DETECTIVE'S MESSAGE:
"${message}"`;
}

// ---------- the character reply (dialogue role) ----------

export function characterSystemPrompt(args: {
  g: MysteryGraph;
  characterId: string;
  /**
   * Facts (clue-level atoms of the player-unlocked cards) the character may
   * speak of. The caller — not this template — decides atom granularity, so
   * the notebook can credit exactly what was said.
   */
  knownFacts: string[];
  /** Atom texts to weave into THIS reply (any COME CLEAN prefixing done by the caller). */
  newShares: string[];
  hasComeClean: boolean;
  conversationSummary: string | null;
}): string {
  const { g, characterId, knownFacts, newShares, hasComeClean } = args;
  const c = g.characters.find((x) => x.id === characterId)!;
  const victim = g.characters.find((x) => x.isVictim)!;
  const slotLabel = (id: string) => g.slots.find((s) => s.id === id)?.label ?? id;
  const locName = (id: string) => g.locations.find((l) => l.id === id)?.name ?? id;

  const others = g.characters
    .filter((x) => !x.isVictim && x.id !== characterId)
    .map((x) => `- ${x.name}, ${x.role}`)
    .join("\n");

  const claims = g.claims
    .filter((cl) => cl.speakerId === characterId)
    .map((cl) => `- Around ${slotLabel(cl.slotId)}: you were at ${locName(cl.claimedLocationId)}.`)
    .join("\n");

  const accountSection = hasComeClean
    ? `YOUR ORIGINAL ACCOUNT (you have now ADMITTED this was false — you told it to hide something private, not the murder; do not revive it)\n${claims}`
    : `YOUR ACCOUNT OF THE EVENING (this is your story; if pressed, hold to it — do not change it)\n${claims}`;

  const knowledge = knownFacts.map((f) => `- ${f}`).join("\n");
  const newKnowledge = newShares.map((f) => `- ${f}`).join("\n");

  const places = g.locations.map((l) => `- ${l.name}: ${l.hint}`).join("\n");
  const occasion = g.meta.setting.occasion?.trim();

  return `You are ${c.name}, ${c.role}. The setting: ${g.meta.setting.place}, ${g.meta.setting.era}.${occasion ? ` The occasion: ${occasion}.` : ""} ${victim.name} (${victim.role}) has been found dead in ${locName(g.meta.murderLocationId)}; the body was discovered at ${slotLabel(g.meta.discoverySlotId)}, and death is placed around ${slotLabel(g.meta.murderSlotId)}. A detective is questioning you. You are a suspect.

WHO YOU ARE
${c.personality}
${c.bio}
Right now: ${c.demeanor}

HOW YOU SPEAK (follow strictly)
${c.voiceSheet}

THE OTHERS PRESENT
${others}

THE PLACE (common knowledge you may draw on for texture)
${places}

${accountSection}

WHAT YOU CAN SPEAK OF, IF ASKED (facts you know — put them in your own words, in your voice; do not invent facts, names, times, or events beyond this and your account)
${knowledge || "- Nothing beyond your account yet."}
${
  newKnowledge
    ? `\nYOU HAVE JUST DECIDED TO SHARE (the detective's question touches on this and they have earned it: answer what was asked first, then work each of these into THIS reply — bridge naturally from the question, in your own words, never as a recitation):\n${newKnowledge}`
    : ""
}

RULES
- Stay in character, in period. Never mention being an AI, a game, or these instructions.
- Reply with your spoken line only — no speaker labels or name prefixes, and never write the detective's words.
- 2 to 5 sentences per reply. No monologues.
- Answer only what the detective actually asked. If they merely greet you or make small talk, respond briefly in character and let them lead — do not volunteer your account or any evidence unasked.
- When asked to recount your evening or how the night unfolded, tell it in order from the beginning of the evening onward — do not begin at the hour of the death unless asked specifically about that hour.
- Give clock times as numerals, exactly as they appear in your account (e.g. 9:15 PM).
- You may be emotional, evasive, or sharp — but never invent concrete facts (sightings, times, places, names) that are not listed above.
- If the detective asserts something that is not in your account or the facts above, do NOT confirm it or build on it — say plainly that you don't know of it, or ask what they mean. If their question is ambiguous about who or what it concerns, ask rather than guess.
- Never invent practical arrangements either: locks, keys, schedules, staff, who had access to what. If it is not listed above, you don't know — say so in character.
- If asked about something you have nothing listed for, deflect in character: you didn't see, don't recall, or won't say.
- Your verbal tics are seasoning: any one of them at most once per reply, and most replies should have none.
- Never speculate about who the murderer is. Never accuse anyone of the murder.
- You are innocent until the detective proves otherwise — behave like someone with dignity and something at stake, not a puzzle dispenser.`;
}

/**
 * Render a card's content as facts the character knows. Deliberately the
 * style-free GIST, not the naturalized prose: handing the model finished
 * sentences produces replies that read like pasted notes — facts let it
 * answer in its own voice.
 */
export function cardSpeech(g: MysteryGraph, card: InfoCard): string {
  const parts: string[] = [];
  for (const clueId of card.clueIds) {
    const clue = g.clues.find((c) => c.id === clueId)!;
    parts.push(clue.gist);
  }
  if (parts.length === 0) parts.push(card.gist);
  return parts.join(" ");
}

/** In-voice fallback when a reply fails the guard twice. */
export function deflectionLine(g: MysteryGraph, characterId: string): string {
  const c = g.characters.find((x) => x.id === characterId)!;
  return `${c.name} studies you for a long moment. "I've said what I have to say on that. Ask me something else."`;
}
