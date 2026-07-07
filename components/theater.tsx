"use client";

// Generation theater: tails the SSE event stream and renders the composition
// as a stage tracker with a live, spoiler-free log.

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

const STAGES: { id: string; label: string }[] = [
  { id: "concept", label: "Concept" },
  { id: "compile", label: "Logic skeleton" },
  { id: "style", label: "Author's voice" },
  { id: "characters", label: "The cast" },
  { id: "world", label: "The set" },
  { id: "clues", label: "Evidence" },
  { id: "briefing", label: "Briefing" },
  { id: "reveal", label: "Sealed solution" },
  { id: "bible", label: "The bible" },
];

type Ev = { id: number; step: string; level: string; message: string };

export function Theater({ mysteryId, onReady }: { mysteryId: string; onReady: () => void }) {
  const [events, setEvents] = useState<Ev[]>([]);
  const [status, setStatus] = useState<string>("generating");
  const [error, setError] = useState<string | null>(null);
  const [resuming, setResuming] = useState(false);
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const es = new EventSource(`/api/mysteries/${mysteryId}/events`);
    es.addEventListener("progress", (e) => {
      const ev = JSON.parse((e as MessageEvent).data) as Ev;
      setEvents((prev) => (prev.some((p) => p.id === ev.id) ? prev : [...prev, ev]));
    });
    es.addEventListener("status", (e) => {
      const s = JSON.parse((e as MessageEvent).data) as { status: string; error?: string };
      setStatus(s.status);
      setError(s.error ?? null);
      es.close();
      if (s.status === "ready") onReady();
    });
    es.onerror = () => es.close();
    return () => es.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mysteryId, resuming]);

  useEffect(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    logRef.current?.scrollTo({
      top: logRef.current.scrollHeight,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [events]);

  const currentStep = events.length ? events[events.length - 1].step : "concept";
  const currentIdx = STAGES.findIndex((s) => s.id === currentStep);

  const resume = async () => {
    setResuming(true);
    setStatus("generating");
    setError(null);
    await fetch(`/api/mysteries/${mysteryId}/resume`, { method: "POST" });
    setResuming(false);
  };

  return (
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
      <h1 className="font-serif text-3xl font-semibold text-primary">
        Composing your mystery…
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        The logic is built and proven by machine reasoning; the words are written one small piece at a time.
      </p>

      <ol className="mt-8 space-y-2">
        {STAGES.map((s, i) => {
          const state = status === "ready" || i < currentIdx ? "done" : i === currentIdx && status === "generating" ? "active" : "pending";
          return (
            <li key={s.id} className="flex items-center gap-3 text-sm">
              <span
                className={`flex size-6 items-center justify-center rounded-full border text-xs ${
                  state === "done"
                    ? "border-primary bg-primary text-primary-foreground"
                    : state === "active"
                      ? "animate-pulse border-primary text-primary motion-reduce:animate-none"
                      : "border-border text-muted-foreground"
                }`}
              >
                {state === "done" ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span
                className={
                  state === "pending"
                    ? "text-muted-foreground"
                    : state === "active"
                      ? "font-medium"
                      : undefined
                }
              >
                {s.label}
              </span>
            </li>
          );
        })}
      </ol>

      <Card className="mt-8">
        <CardContent className="p-0">
          <div
            ref={logRef}
            aria-live="polite"
            className="scroll-fade-y max-h-64 overflow-y-auto p-4 font-mono text-sm leading-6"
          >
            {events.map((e) => (
              <div key={e.id} className={e.level === "warn" ? "text-warning" : e.level === "error" ? "text-destructive" : "text-muted-foreground"}>
                <span className="text-primary">[{e.step}]</span> {e.message}
              </div>
            ))}
            {status === "generating" && (
              <div className="animate-pulse text-primary motion-reduce:animate-none">▋</div>
            )}
          </div>
        </CardContent>
      </Card>

      {(status === "paused" || status === "failed") && (
        <Card className="mt-4 bg-destructive/5 ring-destructive/40">
          <CardContent className="flex items-center justify-between gap-4 py-1">
            <div className="text-sm">
              <div className="font-medium text-destructive">Generation paused</div>
              <div className="mt-1 text-muted-foreground">{error ?? "A provider hiccuped."} Progress is saved — resuming picks up where it left off.</div>
            </div>
            <Button onClick={resume} disabled={resuming}>
              Resume
            </Button>
          </CardContent>
        </Card>
      )}
    </main>
  );
}
