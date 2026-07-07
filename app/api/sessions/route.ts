import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, tables } from "@/lib/db";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const mysteryId = body?.mysteryId as string | undefined;
  if (!mysteryId) return NextResponse.json({ error: "mysteryId required" }, { status: 400 });
  const mystery = db().select({ status: tables.mysteries.status }).from(tables.mysteries).where(eq(tables.mysteries.id, mysteryId)).get();
  if (!mystery || mystery.status !== "ready") return NextResponse.json({ error: "mystery not ready" }, { status: 409 });
  const id = crypto.randomUUID();
  db()
    .insert(tables.sessions)
    .values({ id, mysteryId, state: { pressure: {}, unlockedCardIds: [], playerNotes: "" } })
    .run();
  return NextResponse.json({ id }, { status: 201 });
}
