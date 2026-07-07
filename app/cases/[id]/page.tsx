"use client";

// Case page orchestrator: theater while composing, play screen once ready.
// A play session is created lazily and remembered per mystery in localStorage.

import { use, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Theater } from "@/components/theater";
import { PlayScreen } from "@/components/play-screen";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { PlayerView } from "@/lib/play/view";

type MysteryDetail = {
  id: string;
  title: string | null;
  status: "generating" | "paused" | "ready" | "failed";
  error: string | null;
  view: PlayerView | null;
};

export default function CasePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [mystery, setMystery] = useState<MysteryDetail | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  const load = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const res = await fetch(`/api/mysteries/${id}`);
      if (cancelled) return;
      if (!res.ok) {
        setError("This case does not exist.");
        return;
      }
      setMystery(await res.json());
    })();
    return () => {
      cancelled = true;
    };
  }, [id, tick]);

  useEffect(() => {
    if (mystery?.status !== "ready" || sessionId) return;
    const key = `parlour-session-${id}`;
    const stored = typeof window !== "undefined" ? localStorage.getItem(key) : null;

    const ensure = async () => {
      if (stored) {
        const check = await fetch(`/api/sessions/${stored}`);
        if (check.ok) {
          setSessionId(stored);
          return;
        }
      }
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mysteryId: id }),
      });
      if (res.ok) {
        const data = await res.json();
        localStorage.setItem(key, data.id);
        setSessionId(data.id);
      } else {
        setError("Could not open a session for this case.");
      }
    };
    void ensure();
  }, [mystery?.status, sessionId, id]);

  if (error) {
    return (
      <CenteredState>
        <Card className="w-full max-w-sm">
          <CardContent className="flex flex-col items-center gap-4">
            <p className="text-sm text-destructive">{error}</p>
            <Button asChild variant="outline">
              <Link href="/cases">Back to library</Link>
            </Button>
          </CardContent>
        </Card>
      </CenteredState>
    );
  }
  if (!mystery) {
    return (
      <CenteredState>
        <p className="shimmer text-sm text-muted-foreground">Opening the case file…</p>
      </CenteredState>
    );
  }
  if (mystery.status !== "ready") {
    return <Theater mysteryId={id} onReady={load} />;
  }
  if (!mystery.view || !sessionId) {
    return (
      <CenteredState>
        <p className="shimmer text-sm text-muted-foreground">Laying out the parlour…</p>
      </CenteredState>
    );
  }
  return <PlayScreen mysteryId={id} sessionId={sessionId} view={mystery.view} />;
}

function CenteredState({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex min-h-[60vh] w-full max-w-xl flex-col items-center justify-center px-6 text-center">
      {children}
    </main>
  );
}
