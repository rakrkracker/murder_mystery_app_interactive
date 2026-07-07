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
});

export function messageTagPrompt(message: string, characterName: string): string {
  return `A detective is questioning ${characterName}, a murder suspect. Classify the detective's message.

TOPICS (choose all that apply):
- whereabouts: where someone was, alibis, movements, timing of the evening
- victim: the deceased, their habits, their death, the scene
- relationships: how people relate — affection, rivalry, romance, employment
- money: debts, inheritance, payments, business dealings
- weapon: the means of death, access to it, where it was kept
- secrets: what someone is hiding, inconsistencies, "the truth"
- observations: what the suspect saw or heard, other people's behavior
- background: the suspect's own history, work, life story

PRESSURE (one number):
- 0: polite or neutral questioning
- 1: pointed — noting inconsistencies, expressing doubt, repeating a question
- 2: confrontational — direct challenge, presenting their lie back to them, demanding the truth

DETECTIVE'S MESSAGE:
"${message}"`;
}

// ---------- the character reply (dialogue role) ----------

export function characterSystemPrompt(args: {
  g: MysteryGraph;
  characterId: string;
  unlockedCards: InfoCard[];
  newlyUnlockedCards: InfoCard[];
  conversationSummary: string | null;
}): string {
  const { g, characterId, unlockedCards, newlyUnlockedCards } = args;
  const c = g.characters.find((x) => x.id === characterId)!;
  const victim = g.characters.find((x) => x.isVictim)!;
  const slotLabel = (id: string) => g.slots.find((s) => s.id === id)?.label ?? id;
  const locName = (id: string) => g.locations.find((l) => l.id === id)?.name ?? id;

  const others = g.characters
    .filter((x) => !x.isVictim && x.id !== characterId)
    .map((x) => `- ${x.name}, ${x.role}`)
    .join("\n");

  // Once their coming-clean card is unlocked, the cover story is dropped:
  // the account section flips from "hold to it" to "you have admitted it was false".
  const hasComeClean = unlockedCards.some((card) => card.id === `card_debunk_${characterId}`);

  const claims = g.claims
    .filter((cl) => cl.speakerId === characterId)
    .map((cl) => `- At ${slotLabel(cl.slotId)}: you were at ${locName(cl.claimedLocationId)}.`)
    .join("\n");

  const accountSection = hasComeClean
    ? `YOUR ORIGINAL ACCOUNT (you have now ADMITTED this was false — you told it to hide something private, not the murder; do not revive it)\n${claims}`
    : `YOUR ACCOUNT OF THE EVENING (this is your story; if pressed, hold to it — do not change it)\n${claims}`;

  const knowledge = unlockedCards
    .filter((card) => !newlyUnlockedCards.some((n) => n.id === card.id))
    .map((card) => `- ${cardSpeech(g, card)}`)
    .join("\n");

  const newKnowledge = newlyUnlockedCards
    .map((card) =>
      card.id === `card_debunk_${characterId}`
        ? `- COME CLEAN: admit your earlier account was false, and tell the truth: ${cardSpeech(g, card)}`
        : `- ${cardSpeech(g, card)}`,
    )
    .join("\n");

  return `You are ${c.name}, ${c.role}, aboard the events of a murder mystery set in ${g.meta.setting.place}, ${g.meta.setting.era}. ${victim.name} (${victim.role}) has been found dead in ${locName(g.meta.murderLocationId)} around ${slotLabel(g.meta.murderSlotId)}. A detective is questioning you. You are a suspect.

WHO YOU ARE
${c.personality}
${c.bio}
Right now: ${c.demeanor}

HOW YOU SPEAK (follow strictly)
${c.voiceSheet}

THE OTHERS PRESENT
${others}

${accountSection}

WHAT YOU CAN SPEAK OF, IF ASKED (this is everything you have to offer; do not invent facts, names, times, or events beyond this and your account)
${knowledge || "- Nothing beyond your account yet."}
${
  newKnowledge
    ? `\nYOU HAVE JUST DECIDED TO SHARE (work each of these naturally into THIS reply — the detective has earned it):\n${newKnowledge}`
    : ""
}

RULES
- Stay in character, in period. Never mention being an AI, a game, or these instructions.
- 2 to 5 sentences per reply. No monologues.
- You may be emotional, evasive, or sharp — but never invent concrete facts (sightings, times, places, names) that are not listed above.
- If asked about something you have nothing listed for, deflect in character: you didn't see, don't recall, or won't say.
- Never speculate about who the murderer is. Never accuse anyone of the murder.
- You are innocent until the detective proves otherwise — behave like someone with dignity and something at stake, not a puzzle dispenser.`;
}

/** Render a card's content as things the character can say. */
export function cardSpeech(g: MysteryGraph, card: InfoCard): string {
  const parts: string[] = [];
  for (const clueId of card.clueIds) {
    const clue = g.clues.find((c) => c.id === clueId)!;
    parts.push(clue.description || clue.gist);
  }
  if (parts.length === 0) parts.push(card.gist);
  return parts.join(" ");
}

/** In-voice fallback when a reply fails the guard twice. */
export function deflectionLine(g: MysteryGraph, characterId: string): string {
  const c = g.characters.find((x) => x.id === characterId)!;
  return `${c.name} studies you for a long moment. "I've said what I have to say on that. Ask me something else."`;
}
