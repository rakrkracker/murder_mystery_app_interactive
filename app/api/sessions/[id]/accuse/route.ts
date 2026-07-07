import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { gradeAccusation } from "@/lib/play/accuse";

const bodySchema = z.object({
  accusedId: z.string().min(1),
  selectedCardIds: z.array(z.string()).max(40).default([]),
  reasoning: z.string().max(4000).nullish(),
});

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "accusedId required" }, { status: 400 });
  try {
    const verdict = gradeAccusation({
      sessionId: id,
      accusedId: parsed.data.accusedId,
      selectedCardIds: parsed.data.selectedCardIds,
      reasoning: parsed.data.reasoning ?? null,
    });
    return NextResponse.json(verdict);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const status = /not found/.test(message) ? 404 : /closed|not ready/.test(message) ? 409 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
