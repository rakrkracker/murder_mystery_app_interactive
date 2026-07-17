// Judge prompts: narrow, temp-0 verification calls. Verdicts must cite
// evidence — an uncited failure is treated as a pass by the caller (the
// deterministic tier is the hard floor; judges only catch what code can't).

import { z } from "zod";

// ---------- briefing neutrality ----------

export const neutralityJudgeSchema = z.object({
  neutral: z.boolean(),
  flaggedSuspect: z.string().nullable(),
  quote: z.string().nullable(),
});

export function neutralityJudgePrompt(briefing: string, suspectNames: string[]): string {
  return `You are checking a murder mystery case briefing for NEUTRALITY. The suspects are: ${suspectNames.join(", ")}.

A briefing fails if any suspect is singled out by loaded language: suspicious adjectives, extra attention, editorializing ("oddly calm", "was quick to point out"), or noticeably more/less detail than the others. Mentioning facts evenly is fine.

If it fails, name the suspect and quote the offending phrase exactly. If all suspects get equal treatment, it passes.

BRIEFING:
${briefing}`;
}

// ---------- chat reply consistency (used by the play runtime) ----------

export const chatJudgeSchema = z.object({
  ok: z.boolean(),
  violation: z.string().nullable(),
  quote: z.string().nullable(),
});

export function chatJudgePrompt(args: {
  characterName: string;
  reply: string;
  playerMessage: string;
  personaSummary: string;
  onRecordClaims: string[];
  allowed: string[];
  forbidden: string[];
}): string {
  return `You are checking one line of dialogue spoken by ${args.characterName}, a murder-mystery character, for consistency violations. Judge ONLY the reply below, not the conversation.

CHARACTER: ${args.personaSummary}

THEIR ON-RECORD CLAIMS:
${args.onRecordClaims.map((c) => `- ${c}`).join("\n")}

CONTENT THEY ARE PERMITTED TO SHARE (anything here — or consistent with it — is allowed, INCLUDING admitting that an on-record claim above was a lie):
${args.allowed.length ? args.allowed.map((a) => `- ${a}`).join("\n") : "- Only their on-record claims."}

FORBIDDEN CONTENT (the reply must not state or imply any of these):
${args.forbidden.map((f) => `- ${f}`).join("\n")}

THE DETECTIVE ASKED (context only — the detective's words may contain claims that are NOT in the character's knowledge):
"${args.playerMessage}"

VIOLATIONS are ONLY these three things:
1. The reply states forbidden content.
2. The reply invents or contradicts concrete facts (places, times, sightings, events) in a way supported by NEITHER their on-record claims NOR their permitted content.
3. The reply confirms, agrees with, or elaborates on a concrete fact the DETECTIVE asserted that appears in neither their on-record claims nor their permitted content. (Saying they don't know of it, or asking what the detective means, is the correct behavior and always fine.)

REPLY TO CHECK:
"${args.reply}"

If there is a violation, set ok=false, describe it in one sentence, and QUOTE the offending words exactly. Evasion, deflection, emotion, refusing to answer, and coming clean about a lie (when the truth appears in permitted content) are all fine. If unsure, pass.`;
}
