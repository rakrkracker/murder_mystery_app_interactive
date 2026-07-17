// The resumable generation job. Steps are checkpointed to the DB after each
// completes; a crashed or rate-limited run resumes from its last checkpoint.
// Progress is written to generation_events (the theater UI tails them via SSE).

import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, tables } from "@/lib/db";
import { buildMysteryGraph, dealHand, createRng, type Concept, type StructureHand } from "@/lib/compile";
import { conceptSchema } from "@/lib/compile/concept";
import type { Difficulty, MysteryGraph } from "@/lib/graph/types";
import { callStructured, type CallMeta } from "@/lib/llm/gateway";
import type { ModelSource } from "@/lib/llm/config";
import {
  BRIEFING_CARD_IDS,
  briefingPrompt,
  briefingSchema,
  characterProsePrompt,
  characterProseSchema,
  clueProsePrompt,
  clueProseSchema,
  revealPrompt,
  revealSchema,
  styleCapsulePrompt,
  styleCapsuleSchema,
  worldProsePrompt,
  worldProseSchema,
} from "@/prompts/naturalize";
import {
  conceptPrompt,
  conceptSelectionPrompt,
  conceptSelectionSchema,
  motiveCoherencePrompt,
  motiveCoherenceSchema,
} from "@/prompts/concept";
import { neutralityJudgePrompt, neutralityJudgeSchema } from "@/prompts/judge";
import { accusationFraming, coverageGaps, interpretiveLanguage, stagingLanguage, ticViolations } from "./validators";
import { shingles } from "@/lib/text";
import { assembleBible } from "./bible";

export const genParamsSchema = z.object({
  settingText: z.string().min(3).max(300),
  era: z.string().min(2).max(80).default("1930s"),
  tone: z.string().min(2).max(120).default("classic"),
  difficulty: z.enum(["easy", "standard", "hard"]).default("standard"),
  suspectCount: z.number().int().min(3).max(7).default(4),
  seed: z.number().int().nonnegative(),
  modelSource: z.enum(["auto", "local"]).default("auto"),
});
export type GenParams = z.infer<typeof genParamsSchema>;

type Step = "concept" | "compile" | "style" | "characters" | "world" | "clues" | "briefing" | "reveal" | "bible" | "done";

type Checkpoint = {
  step: Step;
  hand?: StructureHand;
  concept?: Concept;
  graph?: MysteryGraph;
  capsule?: string;
  doneCharacterIds?: string[];
};

const running = new Set<string>();

function emit(mysteryId: string, step: string, message: string, level: "info" | "detail" | "warn" | "error" = "info") {
  db().insert(tables.generationEvents).values({ mysteryId, step, message, level }).run();
}

function saveCheckpoint(mysteryId: string, cp: Checkpoint) {
  db()
    .update(tables.mysteries)
    .set({ checkpoint: cp, updatedAt: Date.now() })
    .where(eq(tables.mysteries.id, mysteryId))
    .run();
}

/** Generate → validate content → one retry with the validation error appended. */
async function withContentRetry<T>(
  gen: (feedback: string | null) => Promise<T>,
  validate: (value: T) => string | null,
): Promise<{ value: T; warning: string | null }> {
  const first = await gen(null);
  const err = validate(first);
  if (!err) return { value: first, warning: null };
  const second = await gen(err);
  const err2 = validate(second);
  if (!err2) return { value: second, warning: null };
  return { value: second, warning: err2 };
}

/** Character names that appear in `text` but not in `allowed` — spoiler drift guard. */
function nameLeaks(g: MysteryGraph, text: string, allowed: string): string[] {
  return g.characters
    .filter((c) => {
      const first = c.name.split(" ")[0];
      const inText = text.includes(c.name) || text.includes(first);
      const isAllowed = allowed.includes(c.name) || allowed.includes(first);
      return inText && !isAllowed;
    })
    .map((c) => c.name);
}

export function startGeneration(mysteryId: string): void {
  if (running.has(mysteryId)) return;
  running.add(mysteryId);
  void runGeneration(mysteryId)
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      emit(mysteryId, "error", message, "error");
      db()
        .update(tables.mysteries)
        .set({ status: "paused", error: message, updatedAt: Date.now() })
        .where(eq(tables.mysteries.id, mysteryId))
        .run();
    })
    .finally(() => running.delete(mysteryId));
}

async function runGeneration(mysteryId: string): Promise<void> {
  const row = db().select().from(tables.mysteries).where(eq(tables.mysteries.id, mysteryId)).get();
  if (!row) throw new Error(`mystery ${mysteryId} not found`);
  const params = genParamsSchema.parse(row.params);
  const meta = (purpose: string): CallMeta => ({
    role: "creative",
    purpose,
    mysteryId,
    source: params.modelSource as ModelSource,
    priority: "background",
  });

  db().update(tables.mysteries).set({ status: "generating", error: null, updatedAt: Date.now() }).where(eq(tables.mysteries.id, mysteryId)).run();

  const cp: Checkpoint = (row.checkpoint as Checkpoint | null) ?? { step: "concept" };
  const order: Step[] = ["concept", "compile", "style", "characters", "world", "clues", "briefing", "reveal", "bible", "done"];
  const at = (s: Step) => order.indexOf(cp.step) <= order.indexOf(s);

  // ---- 1. concept ----
  if (at("concept") && cp.step === "concept") {
    const rng = createRng(params.seed);
    const hand = cp.hand ?? dealHand(rng, params.difficulty as Difficulty, params.suspectCount);
    emit(mysteryId, "concept", `Dealt structure: ${hand.murderStructure}; method: ${hand.methodClass}.`);

    const request = {
      settingText: params.settingText,
      era: params.era,
      tone: params.tone,
      suspectCount: params.suspectCount,
      hand,
    };
    emit(mysteryId, "concept", "Drafting three rival concepts…");
    const results = await Promise.allSettled(
      [0, 1, 2].map(() =>
        callStructured(meta("concept-candidate"), {
          prompt: conceptPrompt(request),
          schema: conceptSchema,
          temperature: 0.95,
          maxOutputTokens: 3000,
        }),
      ),
    );
    const candidates = results
      .filter((r): r is PromiseFulfilledResult<z.infer<typeof conceptSchema>> => r.status === "fulfilled")
      .map((r) => r.value)
      .filter((c) => c.suspects.length === params.suspectCount);
    if (candidates.length === 0) {
      const firstError = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
      throw new Error(`no usable concept candidates: ${firstError?.reason ?? "wrong suspect count"}`);
    }
    let chosen = candidates[0];
    if (candidates.length > 1) {
      const pick = await callStructured({ ...meta("concept-selection"), role: "judge" }, {
        prompt: conceptSelectionPrompt(candidates),
        schema: conceptSelectionSchema,
        temperature: 0.2,
      });
      chosen = candidates[Math.min(pick.chosenIndex, candidates.length - 1)];
      emit(mysteryId, "concept", `Chose “${chosen.title}”: ${pick.reason}`, "detail");
    }

    // Scene discipline (deterministic): the apparent scene must be a pure
    // tableau (no interpretation — the player draws conclusions) and the
    // method flavor pure mechanism (no staging language — that belongs to the
    // apparent scene). One targeted fix-up call repairs just these fields.
    const sceneIssues = (c: { methodFlavor: string; apparentSceneFlavor: string | null }): string | null => {
      const issues = [
        c.apparentSceneFlavor ? interpretiveLanguage(c.apparentSceneFlavor) : null,
        hand.methodClass === "staged-accident" ? stagingLanguage(c.methodFlavor) : null,
      ].filter((x): x is string => !!x);
      return issues.length ? issues.join("; ") : null;
    };
    const issues = sceneIssues(chosen);
    if (issues) {
      emit(mysteryId, "concept", `Tightening the scene wording (${issues})…`, "detail");
      try {
        const fixed = await callStructured(meta("concept-scene-fix"), {
          prompt: `Rewrite two fields of a murder mystery concept, keeping the same story facts (same means, same intended first impression).

CURRENT methodFlavor: ${chosen.methodFlavor}
CURRENT apparentSceneFlavor: ${chosen.apparentSceneFlavor ?? "null"}

PROBLEM: ${issues}

RULES:
- methodFlavor: one sentence — how death ACTUALLY occurred, mechanism only; no staging or appearance language.
- apparentSceneFlavor: one sentence — the scene exactly as found: objects, positions, marks. Pure observation; no interpretive words ("appearing to", "seemed", "perhaps", "as if"), no cause of death stated as fact, no mention of the true method or murder. Return null only if it was null.`,
          schema: z.object({
            methodFlavor: z.string().min(3).max(700),
            apparentSceneFlavor: z.string().min(10).max(500).nullable(),
          }),
          temperature: 0.6,
        });
        if (!sceneIssues(fixed) && (chosen.apparentSceneFlavor === null) === (fixed.apparentSceneFlavor === null)) {
          chosen = { ...chosen, methodFlavor: fixed.methodFlavor, apparentSceneFlavor: fixed.apparentSceneFlavor };
        } else {
          emit(mysteryId, "concept", `Kept original scene wording (fix-up still failed: ${sceneIssues(fixed) ?? "dropped the apparent scene"})`, "warn");
        }
      } catch {
        emit(mysteryId, "concept", "Kept original scene wording (fix-up call failed)", "warn");
      }
    }

    // A written thing shown at the scene must be readable: the briefing will
    // mention "a scrawled note", so its words have to exist somewhere the
    // player can reach. One targeted call drafts the missing text.
    const mentionsDocument = (s: string | null) => !!s && /\b(note|letter|telegram|scrawl\w*|scribbl\w*|writ(?:ten|ing))\b/i.test(s);
    if (mentionsDocument(chosen.apparentSceneFlavor) && !chosen.apparentDocumentText?.trim()) {
      emit(mysteryId, "concept", "The scene shows written matter — drafting its text…", "detail");
      try {
        const doc = await callStructured(meta("concept-note-text"), {
          prompt: `A death scene in a mystery mentions written matter. Supply the verbatim text of that document: one or two short, plain sentences, era-true (${chosen.setting.era}), in the apparent hand of the victim, ${chosen.victim.name} (${chosen.victim.role}). It must fit the impression the scene gives. Do not name any other person; do not mention murder.

SCENE AS FOUND: ${chosen.apparentSceneFlavor}`,
          schema: z.object({ apparentDocumentText: z.string().min(3).max(400) }),
          temperature: 0.7,
        });
        chosen = { ...chosen, apparentDocumentText: doc.apparentDocumentText };
      } catch {
        emit(mysteryId, "concept", "Note-text call failed — the scene card will omit the document's wording", "warn");
      }
    }

    // Motive ↔ victim coherence (soft judge, one targeted rewrite per flag):
    // an archetype implemented as something this victim could not actually do
    // ("publish a review" when the victim is the lead actor) poisons the
    // motive card, the suspect persona, AND the reveal. Best-effort — a judge
    // outage keeps the concept as-is, and one failed rewrite must not abort
    // the others (a rate-limited fix call once discarded a caught flag here).
    let coherenceFlags: z.infer<typeof motiveCoherenceSchema>["incoherent"] = [];
    try {
      const coherence = await callStructured(
        { ...meta("motive-coherence"), role: "judge" },
        { prompt: motiveCoherencePrompt(chosen), schema: motiveCoherenceSchema, temperature: 0 },
      );
      coherenceFlags = coherence.incoherent;
    } catch {
      emit(mysteryId, "concept", "Motive coherence check skipped (judge unavailable)", "warn");
    }
    for (const flag of coherenceFlags) {
      const suspect = chosen.suspects[flag.suspectIndex];
      if (!suspect) continue;
      emit(mysteryId, "concept", `Reworking ${suspect.name}'s motive (${flag.problem})…`, "detail");
      try {
        const fixed = await callStructured(meta("motive-fix"), {
          prompt: `Rewrite one suspect's motive in a murder mystery concept so it is something THIS victim could credibly have done, using leverage the victim actually holds.

THE VICTIM: ${chosen.victim.name}, ${chosen.victim.role}. What made them dangerous to know: ${chosen.victim.why}
THE SUSPECT: ${suspect.name}, ${suspect.role}. Relationship: ${suspect.relationshipToVictim}
CURRENT MOTIVE: ${suspect.motiveSeed}
PROBLEM: ${flag.problem}

Keep the same kind of grievance and the same stakes; keep it SPECIFIC (sums, dates, promises broken); change only what the victim is doing so it fits their role.`,
          schema: z.object({ motiveSeed: z.string().min(3).max(800) }),
          temperature: 0.7,
        });
        chosen = {
          ...chosen,
          suspects: chosen.suspects.map((s, i) => (i === flag.suspectIndex ? { ...s, motiveSeed: fixed.motiveSeed } : s)),
        };
      } catch {
        emit(mysteryId, "concept", `Kept ${suspect.name}'s motive as written (rework call failed)`, "warn");
      }
    }

    emit(mysteryId, "concept", `Concept locked: “${chosen.title}” — ${chosen.setting.place}, ${chosen.setting.era}.`);
    cp.hand = hand;
    cp.concept = { ...chosen, methodClass: hand.methodClass };
    cp.step = "compile";
    saveCheckpoint(mysteryId, cp);
  }

  // ---- 2. compile + prove ----
  if (cp.step === "compile") {
    emit(mysteryId, "compile", "Compiling the logic skeleton — killer chosen. No, we won't tell you.");
    const { graph, chainLength } = buildMysteryGraph(cp.concept!, cp.hand!, {
      difficulty: params.difficulty as Difficulty,
      suspectCount: params.suspectCount,
      seed: params.seed,
      tone: params.tone,
    });
    emit(
      mysteryId,
      "compile",
      `Solvability PROVEN: unique solution, ${chainLength}-card deduction chain, ${graph.redHerrings.length} red herring(s), ${graph.cards.length} information cards.`,
    );
    cp.graph = graph;
    cp.step = "style";
    saveCheckpoint(mysteryId, cp);
  }

  const g = cp.graph!;

  // ---- 3. style capsule ----
  if (cp.step === "style") {
    emit(mysteryId, "style", "Setting the author's voice…");
    const { capsule } = await callStructured(meta("style-capsule"), {
      prompt: styleCapsulePrompt(g),
      schema: styleCapsuleSchema,
      temperature: 0.8,
    });
    cp.capsule = capsule;
    cp.step = "characters";
    saveCheckpoint(mysteryId, cp);
  }
  const capsule = cp.capsule!;

  // ---- 4. character voices ----
  if (cp.step === "characters") {
    const suspects = g.characters.filter((c) => !c.isVictim);
    const done = new Set(cp.doneCharacterIds ?? []);
    for (const [i, c] of suspects.entries()) {
      if (done.has(c.id)) continue;
      emit(mysteryId, "characters", `Giving ${c.name} a voice… (${i + 1}/${suspects.length})`);
      const { value: prose, warning } = await withContentRetry(
        (feedback) =>
          callStructured(meta("character-voice"), {
            prompt: characterProsePrompt(g, c.id, capsule) + (feedback ? `\n\nPREVIOUS ATTEMPT FAILED: ${feedback}` : ""),
            schema: characterProseSchema,
            temperature: 0.85,
          }),
        // personality/bio/demeanor are narration, not speech — the voiceSheet
        // is the one place tics belong (as instructions).
        (v) => ticViolations(`${v.personality} ${v.bio} ${v.demeanor}`, capsule, "plain"),
      );
      if (warning) emit(mysteryId, "characters", `${c.name}: kept draft with a style warning (${warning})`, "warn");
      Object.assign(c, prose);
      done.add(c.id);
      cp.doneCharacterIds = [...done];
      saveCheckpoint(mysteryId, cp);
    }
    cp.step = "world";
    saveCheckpoint(mysteryId, cp);
  }

  // ---- 5. world ----
  if (cp.step === "world") {
    emit(mysteryId, "world", "Dressing the set…");
    const { value } = await withContentRetry(
      (feedback) =>
        callStructured(meta("world-prose"), {
          prompt: worldProsePrompt(g, capsule) + (feedback ? `\n\nPREVIOUS ATTEMPT FAILED: ${feedback}` : ""),
          schema: worldProseSchema,
          temperature: 0.8,
        }),
      (v) => {
        const missing = [
          ...g.locations.filter((l) => !v.locations.some((x) => x.id === l.id)),
          ...g.items.filter((i) => !v.items.some((x) => x.id === i.id)),
        ];
        if (missing.length) return `missing ids: ${missing.map((m) => m.id).join(", ")}`;
        const allProse = [...v.locations, ...v.items].map((x) => x.description).join(" ");
        return ticViolations(allProse, capsule, "plain");
      },
    );
    for (const l of value.locations) {
      const loc = g.locations.find((x) => x.id === l.id);
      if (loc) loc.description = l.description;
    }
    for (const i of value.items) {
      const item = g.items.find((x) => x.id === i.id);
      if (item) item.description = i.description;
    }
    cp.step = "clues";
    saveCheckpoint(mysteryId, cp);
  }

  // ---- 6. clue descriptions ----
  if (cp.step === "clues") {
    const pending = g.clues.filter((c) => !c.description);
    // Per-clue checks, shared by the batch validator and the per-clue salvage
    // pass so one weak rewrite never drags a whole batch down to fallbacks.
    const clueErrors = (clue: MysteryGraph["clues"][number], description: string): string[] => {
      const errors: string[] = [];
      const speakerName = clue.speakerId ? g.characters.find((c) => c.id === clue.speakerId)!.name : "";
      const leaks = nameLeaks(g, description, clue.gist + " " + speakerName);
      if (leaks.length) errors.push(`mentions ${leaks.join(", ")} not present in the gist`);
      if (/\b(killer|murderer)\b/i.test(description)) errors.push(`uses killer/murderer`);
      // Register discipline: written evidence is plain; testimony may carry
      // at most one of any tic.
      const tics = ticViolations(description, capsule, clue.kind === "testimony" ? "voice" : "plain");
      if (tics) errors.push(tics);
      // Positive coverage: the gist's names, places, times, and figures must
      // survive the rewrite — a clean but empty rewrite is a bug. Testimony
      // speaks in first person, so the speaker's own name is exempt.
      const gaps = coverageGaps({
        gist: clue.gist,
        description,
        characterNames: g.characters.filter((c) => c.id !== clue.speakerId).map((c) => c.name),
        strictEntities: [...g.locations.map((l) => l.name), ...g.slots.map((s) => s.label), ...g.items.map((it) => it.name)],
      });
      if (gaps) errors.push(gaps);
      return errors;
    };

    const batches: string[][] = [];
    for (let i = 0; i < pending.length; i += 6) batches.push(pending.slice(i, i + 6).map((c) => c.id));
    for (const [bi, batch] of batches.entries()) {
      emit(mysteryId, "clues", `Writing evidence ${bi * 6 + 1}–${Math.min((bi + 1) * 6, pending.length)} of ${pending.length}…`);
      const { value } = await withContentRetry(
        (feedback) =>
          callStructured(meta("clue-prose"), {
            prompt: clueProsePrompt(g, batch, capsule) + (feedback ? `\n\nPREVIOUS ATTEMPT FAILED: ${feedback}` : ""),
            schema: clueProseSchema,
            temperature: 0.7,
            maxOutputTokens: 3000,
          }),
        (v) => {
          const errors: string[] = [];
          for (const id of batch) {
            const clue = g.clues.find((c) => c.id === id)!;
            const out = v.clues.find((x) => x.id === id);
            if (!out) {
              errors.push(`missing id ${id}`);
              continue;
            }
            for (const e of clueErrors(clue, out.description)) errors.push(`${id}: ${e}`);
          }
          return errors.length ? errors.join("; ") : null;
        },
      );
      // Apply per clue: keep clean rewrites, salvage each failing clue with
      // one focused single-clue call, and only then fall back to the gist
      // (player-safe by construction — no meta-language in gists).
      for (const id of batch) {
        const clue = g.clues.find((c) => c.id === id)!;
        const out = value.clues.find((x) => x.id === id);
        if (out && clueErrors(clue, out.description).length === 0) {
          clue.description = out.description;
          continue;
        }
        const problem = out ? clueErrors(clue, out.description).join("; ") : "the previous attempt omitted this id";
        try {
          const single = await callStructured(meta("clue-prose"), {
            prompt: clueProsePrompt(g, [id], capsule) + `\n\nPREVIOUS ATTEMPT FAILED: ${problem}`,
            schema: clueProseSchema,
            temperature: 0.7,
            maxOutputTokens: 1200,
          });
          const sOut = single.clues.find((x) => x.id === id);
          if (sOut && clueErrors(clue, sOut.description).length === 0) {
            clue.description = sOut.description;
            continue;
          }
        } catch {
          // provider failure on the salvage call — the gist fallback below still ships
        }
        clue.description = clue.gist;
        emit(mysteryId, "clues", `Kept plain wording for ${id} (${problem})`, "warn");
      }
      saveCheckpoint(mysteryId, cp);
    }
    cp.step = "briefing";
    saveCheckpoint(mysteryId, cp);
  }

  // ---- 7. briefing (+ neutrality judge) ----
  if (cp.step === "briefing") {
    emit(mysteryId, "briefing", "Writing the case briefing…");
    const suspects = g.characters.filter((c) => !c.isVictim);
    const { value, warning } = await withContentRetry(
      async (feedback) => {
        const out = await callStructured(meta("briefing"), {
          prompt: briefingPrompt(g, capsule) + (feedback ? `\n\nPREVIOUS ATTEMPT FAILED: ${feedback}` : ""),
          schema: briefingSchema,
          temperature: 0.8,
          maxOutputTokens: 3000,
        });
        return out;
      },
      (v) => {
        const missing = suspects.filter((c) => !v.briefing.includes(c.name.split(" ")[0]));
        if (missing.length) return `briefing must mention every suspect; missing: ${missing.map((c) => c.name).join(", ")}`;
        const tics = ticViolations(`${v.briefing} ${v.victimProfile}`, capsule, "plain");
        if (tics) return tics;
        // Observation floor: the briefing reports, it never concludes — naming
        // the death's nature or interpreting the scene is the player's job.
        const verdict = v.briefing.match(/\b(murder(?:er|ed|ous)?|homicide|suicide|foul play|staged|arranged after death)\b/i);
        if (verdict) return `remove the conclusion "${verdict[0]}" — the briefing reports observations only, never the nature of the death`;
        const interp = interpretiveLanguage(v.briefing);
        if (interp) return `in the briefing: ${interp}`;
        // Leak floor: the briefing must not reproduce evidence the player has
        // not earned (anything beyond the allowlisted scene/hook/forensic
        // cards). Entity names appear legitimately on both sides (the cast
        // list, the scene), so split on them before shingling — only actual
        // evidential phrasing counts as overlap.
        const entityNames = [...g.characters.map((c) => c.name), ...g.locations.map((l) => l.name)];
        const segmentShingles = (text: string): string[] => {
          let segments = [text];
          for (const name of entityNames) segments = segments.flatMap((s) => s.split(name));
          return segments.flatMap((s) => shingles(s, 4));
        };
        const briefingShingles = new Set(segmentShingles(`${v.briefing} ${v.victimProfile}`));
        for (const card of g.cards) {
          if (BRIEFING_CARD_IDS.includes(card.id)) continue;
          const texts = [card.gist, ...card.clueIds.map((id) => g.clues.find((c) => c.id === id)?.gist ?? "")];
          if (texts.some((t) => segmentShingles(t).some((sh) => briefingShingles.has(sh)))) {
            return `the briefing reproduces evidence the player has not discovered yet (card ${card.id}) — describe only the scene, the cast, and the initial examination`;
          }
        }
        return null;
      },
    );
    if (warning) emit(mysteryId, "briefing", warning, "warn");

    const judge = await callStructured({ ...meta("briefing-neutrality"), role: "judge" }, {
      prompt: neutralityJudgePrompt(value.briefing, suspects.map((c) => c.name)),
      schema: neutralityJudgeSchema,
      temperature: 0,
    });
    if (!judge.neutral && judge.flaggedSuspect) {
      emit(mysteryId, "briefing", `Neutrality check flagged ${judge.flaggedSuspect}; rewriting…`, "warn");
      const retry = await callStructured(meta("briefing-rewrite"), {
        prompt:
          briefingPrompt(g, capsule) +
          `\n\nYOUR PREVIOUS DRAFT FAILED A NEUTRALITY CHECK: it singled out ${judge.flaggedSuspect} (“${judge.quote ?? ""}”). All suspects must receive identical treatment.`,
        schema: briefingSchema,
        temperature: 0.7,
        maxOutputTokens: 3000,
      });
      value.briefing = retry.briefing;
      value.victimProfile = retry.victimProfile;
    }
    g.prose = {
      styleCapsule: capsule,
      briefing: value.briefing,
      victimProfile: value.victimProfile,
      revealNarrative: "",
    };
    cp.step = "reveal";
    saveCheckpoint(mysteryId, cp);
  }

  // ---- 8. reveal ----
  if (cp.step === "reveal") {
    emit(mysteryId, "reveal", "Sealing the solution in an envelope…");
    const killerC = g.characters.find((c) => c.isKiller)!;
    const { value, warning } = await withContentRetry(
      (feedback) =>
        callStructured(meta("reveal"), {
          prompt: revealPrompt(g, capsule) + (feedback ? `\n\nPREVIOUS ATTEMPT FAILED: ${feedback}` : ""),
          schema: revealSchema,
          temperature: 0.8,
          maxOutputTokens: 3500,
        }),
      (v) => {
        if (!v.reveal.includes(killerC.name.split(" ")[0])) return `the reveal must name ${killerC.name}`;
        // Shown on every outcome — must not address the reader's accusation.
        const framing = accusationFraming(v.reveal);
        if (framing) return framing;
        // The reveal is the detective holding forth — allow each tic once.
        return ticViolations(v.reveal, capsule, "voice");
      },
    );
    if (warning) emit(mysteryId, "reveal", warning, "warn");
    g.prose!.revealNarrative = value.reveal;
    cp.step = "bible";
    saveCheckpoint(mysteryId, cp);
  }

  // ---- 9. bible + finish ----
  if (cp.step === "bible") {
    emit(mysteryId, "bible", "Binding the mystery bible…");
    const bible = assembleBible(g);
    cp.step = "done";
    db()
      .update(tables.mysteries)
      .set({
        title: g.meta.title,
        status: "ready",
        graph: g,
        bible,
        checkpoint: cp,
        error: null,
        updatedAt: Date.now(),
      })
      .where(eq(tables.mysteries.id, mysteryId))
      .run();
    emit(mysteryId, "done", `“${g.meta.title}” is ready. ${g.cards.length} cards, ${g.solution.steps.length} solution steps.`);
  }
}
