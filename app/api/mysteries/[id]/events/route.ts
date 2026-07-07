import { NextRequest } from "next/server";
import { and, eq, gt } from "drizzle-orm";
import { db, tables } from "@/lib/db";

export const dynamic = "force-dynamic";

// SSE stream of generation events. Replays history, then tails the table
// until the run reaches a terminal state.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      let lastEventId = 0;
      let closed = false;
      req.signal.addEventListener("abort", () => {
        closed = true;
      });

      const send = (event: string, data: unknown) => {
        controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
      };

      while (!closed) {
        const events = db()
          .select()
          .from(tables.generationEvents)
          .where(and(eq(tables.generationEvents.mysteryId, id), gt(tables.generationEvents.id, lastEventId)))
          .all();
        for (const e of events) {
          lastEventId = e.id;
          send("progress", { id: e.id, step: e.step, level: e.level, message: e.message, at: e.createdAt });
        }
        const row = db()
          .select({ status: tables.mysteries.status, error: tables.mysteries.error })
          .from(tables.mysteries)
          .where(eq(tables.mysteries.id, id))
          .get();
        if (!row) {
          send("status", { status: "missing" });
          break;
        }
        if (row.status === "ready" || row.status === "failed" || row.status === "paused") {
          send("status", { status: row.status, error: row.error });
          break;
        }
        await new Promise((r) => setTimeout(r, 700));
      }
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
