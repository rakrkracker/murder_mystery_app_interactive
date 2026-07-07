// Naturalization prompts: tiny, per-node creative calls. Each receives only
// the node's graph neighborhood plus the shared style capsule, and returns
// structured prose that code validates against the graph.

import { z } from "zod";
import type { MysteryGraph } from "@/lib/graph/types";

// ---------- style capsule ----------

export const styleCapsuleSchema = z.object({ capsule: z.string().min(80).max(3000) });

export function styleCapsulePrompt(g: MysteryGraph): string {
  return `Write a STYLE CAPSULE for a murder mystery: a compact writer's guide that many separate writing passes will follow so the whole work reads as one author.

Setting: ${g.meta.setting.place}, ${g.meta.setting.era}. Atmosphere: ${g.meta.setting.atmosphere}. Tone: ${g.meta.tone}.

The capsule must cover, in under 150 words total:
- Diction and sentence rhythm (e.g., clipped and dry / lush and gothic)
- 5-8 era-true vocabulary words or turns of phrase to sprinkle in
- 3 words or clichés to BAN (e.g., "suddenly", "little did they know")
- One sensory motif to recur (a sound, a smell, a quality of light)`;
}

// ---------- character voice ----------

export const characterProseSchema = z.object({
  personality: z.string().min(20).max(1200),
  voiceSheet: z.string().min(40).max(2000),
  bio: z.string().min(40).max(1800),
  demeanor: z.string().min(5).max(300),
});

export function characterProsePrompt(
  g: MysteryGraph,
  characterId: string,
  capsule: string,
): string {
  const c = g.characters.find((x) => x.id === characterId)!;
  const victim = g.characters.find((x) => x.isVictim)!;
  const motive = g.motives.find((m) => m.characterId === characterId);
  const secret = g.secrets.find((s) => s.characterId === characterId);
  return `STYLE CAPSULE (follow it):\n${capsule}

Create the character sheet for a murder mystery suspect. You do NOT know who the killer is; write this person as a full human being, not as guilty or innocent.

- Name: ${c.name}
- Role: ${c.role}
- Relationship to the victim (${victim.name}, ${victim.role}): ${c.relationshipToVictim}
- Their grievance with the victim: ${motive?.summary ?? "an old grievance"}
- Their private secret (unrelated to the murder): ${secret?.summary ?? "a private shame"}
- Setting: ${g.meta.setting.place}, ${g.meta.setting.era}

Write:
- personality: temperament, how they handle pressure, what they want socially (2-3 sentences)
- voiceSheet: how they SPEAK — rhythm, register, 2-3 specific verbal tics or pet phrases, what they do when evasive (this will drive live dialogue, be concrete)
- bio: their history and how their life became entangled with ${victim.name} (3-4 sentences)
- demeanor: one short line describing how they present right now, the night of the death`;
}

// ---------- world (locations + items) ----------

export const worldProseSchema = z.object({
  locations: z.array(z.object({ id: z.string(), description: z.string().min(20).max(900) })),
  items: z.array(z.object({ id: z.string(), description: z.string().min(15).max(900) })),
});

export function worldProsePrompt(g: MysteryGraph, capsule: string): string {
  return `STYLE CAPSULE (follow it):\n${capsule}

Setting: ${g.meta.setting.place}, ${g.meta.setting.era}. Atmosphere: ${g.meta.setting.atmosphere}.

Write a 1-2 sentence atmospheric description for each location and item below. Descriptions are scenery only — do not mention any people, events, or the murder.

LOCATIONS:
${g.locations.map((l) => `- id "${l.id}": ${l.name} (${l.hint})`).join("\n")}

ITEMS:
${g.items.map((i) => `- id "${i.id}": ${i.name} (${i.kind === "weapon" ? "kept under lock and key" : i.kind})`).join("\n")}

Return every id exactly as given.`;
}

// ---------- clue descriptions ----------

export const clueProseSchema = z.object({
  clues: z.array(z.object({ id: z.string(), description: z.string().min(20).max(1200) })),
});

export function clueProsePrompt(
  g: MysteryGraph,
  clueIds: string[],
  capsule: string,
): string {
  const rows = clueIds.map((id) => {
    const clue = g.clues.find((c) => c.id === id)!;
    const speaker = clue.speakerId ? g.characters.find((c) => c.id === clue.speakerId) : null;
    return `- id "${id}" (${clue.kind}${speaker ? `, spoken by ${speaker.name} — match their voice` : ""}): ${clue.gist}`;
  });
  const voices = [
    ...new Set(
      clueIds
        .map((id) => g.clues.find((c) => c.id === id)!.speakerId)
        .filter((x): x is string => !!x),
    ),
  ]
    .map((id) => {
      const c = g.characters.find((ch) => ch.id === id)!;
      return `${c.name}: ${c.voiceSheet || c.personality || "plainspoken"}`;
    })
    .join("\n");

  return `STYLE CAPSULE (follow it):\n${capsule}

Rewrite each evidence gist below as the player will encounter it in an investigation. Testimony becomes a short in-voice quotation; physical/document evidence becomes a crisp observation report.

HARD RULES:
- Convey EXACTLY the information in the gist — every name, place, and time it mentions must appear; add NOTHING it doesn't say (no new names, no accusations, no speculation about guilt).
- Never use the words "killer" or "murderer" about a named person.

${voices ? `SPEAKER VOICES:\n${voices}\n` : ""}
EVIDENCE:
${rows.join("\n")}

Return every id exactly as given.`;
}

// ---------- briefing / victim / reveal ----------

export const briefingSchema = z.object({
  briefing: z.string().min(300).max(8000),
  victimProfile: z.string().min(120).max(4000),
});

export function briefingPrompt(g: MysteryGraph, capsule: string): string {
  const victim = g.characters.find((c) => c.isVictim)!;
  const suspectLines = g.characters
    .filter((c) => !c.isVictim)
    .map((c) => `- ${c.name}, ${c.role} — ${c.relationshipToVictim}`)
    .join("\n");
  const dossierGists = g.cards
    .filter((c) => c.holder.type === "dossier")
    .map((c) => `- ${c.gist}`)
    .join("\n");
  const slotLabels = g.slots.map((s) => s.label).join(" → ");
  return `STYLE CAPSULE (follow it):\n${capsule}

Write the opening CASE BRIEFING the player-detective reads before questioning anyone, and a short profile of the victim.

THE FACTS (use all, invent no others):
- Setting: ${g.meta.setting.place}, ${g.meta.setting.era}; ${g.meta.setting.atmosphere}
- The evening ran: ${slotLabels}
- Victim: ${victim.name}, ${victim.role}. ${victim.bio}
- The suspects (present them NEUTRALLY — identical depth, zero loaded language; each is exactly one line):
${suspectLines}
- What the initial examination established:
${dossierGists}

HARD RULES:
- Do not hint, by emphasis, adjective, ordering, or omission, at who is guilty, who is lying, or what anyone's secret is.
- Do not invent evidence, times, or relationships beyond the facts above.
- End with the situation, not questions or instructions.

Return:
- briefing: 250-420 words
- victimProfile: 80-160 words on who ${victim.name} was`;
}

export const revealSchema = z.object({ reveal: z.string().min(400).max(10000) });

export function revealPrompt(g: MysteryGraph, capsule: string): string {
  const killerC = g.characters.find((c) => c.isKiller)!;
  const victim = g.characters.find((c) => c.isVictim)!;
  const motive = g.motives.find((m) => m.characterId === killerC.id);
  const steps = g.solution.steps.map((s, i) => `${i + 1}. ${s.text}`).join("\n");
  return `STYLE CAPSULE (follow it):\n${capsule}

Write the full REVEAL narrative — the detective laying out the solution. The reader has just accused someone; spoilers are required here.

THE TRUTH:
- The killer: ${killerC.name}, ${killerC.role}
- The victim: ${victim.name}
- Why: ${motive?.summary}
- How: ${g.method.flavor}
- The reasoning chain the evidence supports:
${steps}

Write 300-550 words. Walk through the chain in order — each beat should feel inevitable in hindsight. Give the killer one moment of humanity at the end. Do not invent facts beyond what's above.`;
}
