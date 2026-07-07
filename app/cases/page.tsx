"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

type Row = {
  id: string;
  title: string | null;
  status: string;
  params: { settingText?: string; difficulty?: string; suspectCount?: number };
  error: string | null;
  createdAt: number;
};

const STATUS_LABEL: Record<string, string> = {
  ready: "Ready to play",
  generating: "Composing…",
  paused: "Paused",
  failed: "Failed",
};

export default function CasesPage() {
  const [rows, setRows] = useState<Row[] | null>(null);

  useEffect(() => {
    void fetch("/api/mysteries")
      .then((r) => r.json())
      .then((d) => setRows(d.mysteries));
  }, []);

  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-12">
      <header className="mb-8 flex items-end justify-between">
        <h1 className="font-[family-name:var(--font-source-serif)] text-3xl font-semibold text-primary">Case library</h1>
        <Button asChild>
          <Link href="/">New mystery</Link>
        </Button>
      </header>

      <div className="space-y-3">
        {rows === null && <p className="text-sm text-muted-foreground">Opening the cabinet…</p>}
        {rows?.length === 0 && (
          <p className="py-12 text-center text-sm text-muted-foreground">No cases yet. Compose your first mystery.</p>
        )}
        {rows?.map((r) => (
          <Link key={r.id} href={`/cases/${r.id}`} className="block">
            <Card className="transition-colors hover:border-primary/50">
              <CardContent className="flex items-center justify-between gap-4 py-4">
                <div className="min-w-0">
                  <div className="truncate font-[family-name:var(--font-source-serif)] text-lg">
                    {r.title ?? "Untitled case"}
                  </div>
                  <div className="truncate text-xs text-muted-foreground">
                    {r.params?.settingText} · {r.params?.difficulty} · {r.params?.suspectCount} suspects ·{" "}
                    {new Date(r.createdAt).toLocaleDateString()}
                  </div>
                </div>
                <Badge variant={r.status === "ready" ? "default" : r.status === "failed" ? "destructive" : "outline"}>
                  {STATUS_LABEL[r.status] ?? r.status}
                </Badge>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </main>
  );
}
