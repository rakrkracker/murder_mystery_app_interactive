import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { runChatTurn } from "@/lib/play/chat";
import { LlmCallError } from "@/lib/llm/gateway";

const bodySchema = z.object({
  characterId: z.string().min(1),
  message: z.string().min(1).max(1200),
});

export async function POST(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "characterId and message required" }, { status: 400 });
  try {
    const result = await runChatTurn({ sessionId: id, ...parsed.data });
    return NextResponse.json(result);
  } catch (err) {
    if (err instanceof LlmCallError) {
      // The pinned model is unavailable — the turn did not happen. The player
      // can retry; nothing was persisted.
      return NextResponse.json(
        { error: `The suspect is unavailable right now (${err.message}). Try again in a moment.`, retryable: true },
        { status: 503 },
      );
    }
    const message = err instanceof Error ? err.message : String(err);
    const status = /not found|unknown/.test(message) ? 404 : /closed|not ready/.test(message) ? 409 : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
