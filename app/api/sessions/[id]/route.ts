import { NextRequest, NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { db, tables } from "@/lib/db";
import type { MysteryGraph } from "@/lib/graph/types";
import { completedCardIds, computeProgress, type SessionState } from "@/lib/play/chat";
import { sessionTimeline } from "@/lib/play/view";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const session = db().select().from(tables.sessions).where(eq(tables.sessions.id, id)).get();
  if (!session) return NextResponse.json({ error: "not found" }, { status: 404 });
  const mystery = db().select().from(tables.mysteries).where(eq(tables.mysteries.id, session.mysteryId)).get();
  const g = mystery?.graph as MysteryGraph | undefined;
  const messages = db()
    .select({
      characterId: tables.chatMessages.characterId,
      sender: tables.chatMessages.sender,
      content: tables.chatMessages.content,
      id: tables.chatMessages.id,
    })
    .from(tables.chatMessages)
    .where(eq(tables.chatMessages.sessionId, id))
    .orderBy(asc(tables.chatMessages.id))
    .all();
  const notebook = db()
    .select({
      cardId: tables.revealedFacts.cardId,
      characterId: tables.revealedFacts.characterId,
      summary: tables.revealedFacts.summary,
      id: tables.revealedFacts.id,
    })
    .from(tables.revealedFacts)
    .where(eq(tables.revealedFacts.sessionId, id))
    .orderBy(asc(tables.revealedFacts.id))
    .all();
  const accusation = db().select().from(tables.accusations).where(eq(tables.accusations.sessionId, id)).get();
  const verdict = accusation?.verdict as
    | { outcome: string; headline: string; detail: string; missingStepTexts: string[]; accusedName: string; killerName: string }
    | undefined;
  return NextResponse.json({
    id: session.id,
    mysteryId: session.mysteryId,
    status: session.status,
    messages,
    notebook,
    progress: g ? computeProgress(g, session.state as SessionState) : null,
    // The timeline reads COMPLETED cards (every atom spoken) — an account the
    // suspect never actually gave must not appear as attributed testimony.
    timeline: g ? sessionTimeline(g, completedCardIds(g, session.state as SessionState)) : null,
    reveal: verdict && g ? { ...verdict, reveal: g.prose?.revealNarrative ?? "" } : null,
  });
}
