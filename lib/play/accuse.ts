// Accusation grading: deterministic, against the solver — not vibes.
// The verdict is earned by the card set the player cites, not by the name.

import { eq } from "drizzle-orm";
import { db, tables } from "@/lib/db";
import type { MysteryGraph } from "@/lib/graph/types";
import { obtainableCards } from "@/lib/graph/graph";
import { solve } from "@/lib/solve/solver";
import { completedCardIds, type SessionState } from "@/lib/play/chat";

export type AccusationVerdict = {
  outcome: "win" | "partial" | "loss";
  accusedName: string;
  killerName: string;
  headline: string;
  detail: string;
  missingStepTexts: string[];
  reveal: string;
};

export function gradeAccusation(args: {
  sessionId: string;
  accusedId: string;
  selectedCardIds: string[];
  reasoning: string | null;
}): AccusationVerdict {
  const session = db().select().from(tables.sessions).where(eq(tables.sessions.id, args.sessionId)).get();
  if (!session) throw new Error("session not found");
  if (session.status !== "active") throw new Error("this case is already closed");
  const mystery = db().select().from(tables.mysteries).where(eq(tables.mysteries.id, session.mysteryId)).get();
  if (!mystery?.graph) throw new Error("mystery not ready");
  const g = mystery.graph as MysteryGraph;

  const name = (id: string) => g.characters.find((c) => c.id === id)?.name ?? id;
  const killerId = g.meta.killerId;
  const accusedName = name(args.accusedId);
  const killerName = name(killerId);
  const reveal = g.prose?.revealNarrative ?? "";

  // Grade with the dossier (always in evidence) plus exactly the cards cited.
  // Cited cards must be COMPLETED (every atom actually spoken in play) — a
  // card the suspect only half-delivered isn't evidence the player holds.
  const completed = new Set(completedCardIds(g, session.state as SessionState));
  const dossier = obtainableCards(g).filter((c) => c.holder.type === "dossier");
  const cited = g.cards.filter((c) => args.selectedCardIds.includes(c.id) && (completed.has(c.id) || c.holder.type === "dossier"));
  const result = solve(g, [...new Set([...dossier, ...cited])]);
  const killerVerdict = result.verdicts[killerId];

  let outcome: "win" | "partial" | "loss";
  let headline: string;
  let detail: string;
  let missingStepTexts: string[] = [];

  if (args.accusedId !== killerId) {
    outcome = "loss";
    headline = `${accusedName} did not do it.`;
    const exon = g.solution.steps.find((s) => s.kind === "exonerate" && s.subjectId === args.accusedId);
    detail = exon
      ? `The evidence was there to clear them: ${exon.text}`
      : `The true killer was ${killerName}.`;
  } else if (killerVerdict?.convictable && !killerVerdict.exonerated && result.convicted === killerId) {
    outcome = "win";
    headline = `${accusedName} — caught, cold.`;
    detail = `Your evidence establishes means, opportunity, and the broken alibi. A complete case.`;
  } else {
    outcome = "partial";
    headline = `The right name — but the case has holes.`;
    // Which conviction steps do the cited cards fail to cover?
    const citedSet = new Set([...dossier.map((c) => c.id), ...cited.map((c) => c.id)]);
    missingStepTexts = g.solution.steps
      .filter((s) => ["means", "opportunity", "expose-lie"].includes(s.kind))
      .filter((s) => !s.requiredCardIds.every((id) => citedSet.has(id)))
      .map((s) => s.text);
    detail = `A jury would hesitate: your cited evidence doesn't hold the full chain together.`;
  }

  db()
    .insert(tables.accusations)
    .values({
      sessionId: args.sessionId,
      accusedId: args.accusedId,
      selectedCardIds: args.selectedCardIds,
      reasoning: args.reasoning,
      verdict: { outcome, headline, detail, missingStepTexts, accusedName, killerName },
    })
    .run();
  db()
    .update(tables.sessions)
    .set({ status: outcome === "loss" ? "failed" : "solved", updatedAt: Date.now() })
    .where(eq(tables.sessions.id, args.sessionId))
    .run();

  return { outcome, accusedName, killerName, headline, detail, missingStepTexts, reveal };
}
