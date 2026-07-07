import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, tables } from "@/lib/db";
import { startGeneration } from "@/lib/generate/job";

export async function POST(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = db().select().from(tables.mysteries).where(eq(tables.mysteries.id, id)).get();
  if (!row) return NextResponse.json({ error: "not found" }, { status: 404 });
  if (row.status === "ready") return NextResponse.json({ error: "already complete" }, { status: 409 });
  startGeneration(id);
  return NextResponse.json({ ok: true });
}
