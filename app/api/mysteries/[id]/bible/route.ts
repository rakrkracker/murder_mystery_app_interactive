import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db, tables } from "@/lib/db";

// Full-spoiler bible. The UI gates this behind an explicit spoiler warning
// (or the end of a play session); the API itself just serves it.
export async function GET(req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const row = db()
    .select({ bible: tables.mysteries.bible, title: tables.mysteries.title, status: tables.mysteries.status })
    .from(tables.mysteries)
    .where(eq(tables.mysteries.id, id))
    .get();
  if (!row || row.status !== "ready" || !row.bible) {
    return NextResponse.json({ error: "bible not available" }, { status: 404 });
  }
  if (new URL(req.url).searchParams.get("download") === "1") {
    return new Response(row.bible, {
      headers: {
        "Content-Type": "text/markdown; charset=utf-8",
        "Content-Disposition": `attachment; filename="${(row.title ?? "mystery").replace(/[^\w\- ]/g, "")} - bible.md"`,
      },
    });
  }
  return NextResponse.json({ bible: row.bible });
}
