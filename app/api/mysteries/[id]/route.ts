import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, tables } from "@/lib/db";
import type { MysteryGraph } from "@/lib/graph/types";
import { playerView } from "@/lib/play/view";

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = db().select().from(tables.mysteries).where(eq(tables.mysteries.id, id)).get();
  if (!row) return NextResponse.json({ error: "not found" }, { status: 404 });
  return NextResponse.json({
    id: row.id,
    title: row.title,
    status: row.status,
    params: row.params,
    error: row.error,
    createdAt: row.createdAt,
    // Player-safe projection only — the raw graph never leaves the server.
    view: row.status === "ready" && row.graph ? playerView(row.graph as MysteryGraph) : null,
  });
}
