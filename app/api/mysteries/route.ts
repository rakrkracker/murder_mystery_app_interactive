import { NextRequest, NextResponse } from "next/server";
import { desc } from "drizzle-orm";
import { db, tables } from "@/lib/db";
import { genParamsSchema, startGeneration } from "@/lib/generate/job";
import { randomSeed } from "@/lib/compile/random";

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = genParamsSchema.safeParse({ seed: randomSeed(), ...(body ?? {}) });
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) }, { status: 400 });
  }
  const id = crypto.randomUUID();
  db()
    .insert(tables.mysteries)
    .values({ id, status: "generating", params: parsed.data, seed: parsed.data.seed })
    .run();
  startGeneration(id);
  return NextResponse.json({ id }, { status: 201 });
}

export async function GET() {
  const rows = db()
    .select({
      id: tables.mysteries.id,
      title: tables.mysteries.title,
      status: tables.mysteries.status,
      params: tables.mysteries.params,
      error: tables.mysteries.error,
      createdAt: tables.mysteries.createdAt,
    })
    .from(tables.mysteries)
    .orderBy(desc(tables.mysteries.createdAt))
    .all();
  return NextResponse.json({ mysteries: rows });
}
