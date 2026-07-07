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
import { conceptPrompt, conceptSelectionPrompt, conceptSelectionSchema } from "@/prompts/concept";
import { neutralityJudgePrompt, neutralityJudgeSchema } from "@/prompts/judge";
import { assembleBible } from "./bible";

export const genParamsSchema = z.object({
  settingText: z.string().min(3).max(300),
  era: z.string().min(2).max(80).default("1930s"),
  tone: z.string().min(2).max(60).default("classic"),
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
      const prose = await callStructured(meta("character-voice"), {
        prompt: characterProsePrompt(g, c.id, capsule),
        schema: characterProseSchema,
        temperature: 0.85,
      });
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
        return missing.length ? `missing ids: ${missing.map((m) => m.id).join(", ")}` : null;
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
    const batches: string[][] = [];
    for (let i = 0; i < pending.length; i += 6) batches.push(pending.slice(i, i + 6).map((c) => c.id));
    for (const [bi, batch] of batches.entries()) {
      emit(mysteryId, "clues", `Writing evidence ${bi * 6 + 1}–${Math.min((bi + 1) * 6, pending.length)} of ${pending.length}…`);
      const { value, warning } = await withContentRetry(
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
            const speaker = clue.speakerId ? g.characters.find((c) => c.id === clue.speakerId)!.name : "";
            const leaks = nameLeaks(g, out.description, clue.gist + " " + speaker);
            if (leaks.length) errors.push(`${id}: mentions ${leaks.join(", ")} not present in the gist`);
            if (/\b(killer|murderer)\b/i.test(out.description)) errors.push(`${id}: uses killer/murderer`);
          }
          return errors.length ? errors.join("; ") : null;
        },
      );
      for (const id of batch) {
        const clue = g.clues.find((c) => c.id === id)!;
        const out = value.clues.find((x) => x.id === id);
        // Fall back to the compiler's gist rather than block the run.
        clue.description = out && !warning ? out.description : out?.description || clue.gist;
      }
      if (warning) emit(mysteryId, "clues", `Kept safe fallback for one batch (${warning})`, "warn");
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
        return missing.length ? `briefing must mention every suspect; missing: ${missing.map((c) => c.name).join(", ")}` : null;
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
      (v) => (v.reveal.includes(killerC.name.split(" ")[0]) ? null : `the reveal must name ${killerC.name}`),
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
