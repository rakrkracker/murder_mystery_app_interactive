"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { EmptyState } from "@/components/empty-state";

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
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
      <header className="mb-8 flex items-end justify-between">
        <h1 className="font-serif text-3xl font-semibold text-primary">Case library</h1>
        <Button asChild>
          <Link href="/">New mystery</Link>
        </Button>
      </header>

      <div className="space-y-3">
        {rows === null &&
          [0, 1, 2].map((i) => (
            <div
              key={i}
              className="h-[76px] animate-pulse rounded-xl bg-card ring-1 ring-foreground/5 motion-reduce:animate-none"
            />
          ))}
        {rows?.length === 0 && (
          <EmptyState className="py-16">
            <p>No cases yet. Compose your first mystery.</p>
            <Button asChild variant="outline">
              <Link href="/">Compose a mystery</Link>
            </Button>
          </EmptyState>
        )}
        {rows?.map((r) => (
          <Link
            key={r.id}
            href={`/cases/${r.id}`}
            className="block rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            <Card className="transition-shadow hover:ring-primary/40">
              <CardContent className="flex items-center justify-between gap-4 py-1">
                <div className="min-w-0">
                  <div className="truncate font-serif text-lg">
                    {r.title ?? "Untitled case"}
                  </div>
                  <div className="mt-0.5 truncate text-sm text-muted-foreground">
                    {r.params?.settingText} · {r.params?.difficulty} · {r.params?.suspectCount} suspects ·{" "}
                    {new Date(r.createdAt).toLocaleDateString()}
                  </div>
                </div>
                <Badge variant={r.status === "ready" ? "default" : r.status === "failed" ? "destructive" : "outline"}>
                  <span className={r.status === "generating" ? "shimmer" : undefined}>
                    {STATUS_LABEL[r.status] ?? r.status}
                  </span>
                </Badge>
              </CardContent>
            </Card>
          </Link>
        ))}
      </div>
    </main>
  );
}
