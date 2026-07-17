"use client";

// The investigation screen: briefing & dossier, suspect chats, the notebook,
// and the single formal accusation.

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { AccuseDialog } from "@/components/accuse-dialog";
import { RevealScreen } from "@/components/reveal-screen";
import { EmptyState } from "@/components/empty-state";
import { SectionLabel } from "@/components/section-label";
import type { RevealData, SessionData } from "@/components/play-types";
import type { PlayerView } from "@/lib/play/view";

export function PlayScreen({ mysteryId, sessionId, view }: { mysteryId: string; sessionId: string; view: PlayerView }) {
  const [session, setSession] = useState<SessionData | null>(null);
  const [active, setActive] = useState(view.suspects[0]?.id ?? "");
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [accuseOpen, setAccuseOpen] = useState(false);
  const [reveal, setReveal] = useState<RevealData | null>(null);
  const chatRef = useRef<HTMLDivElement>(null);

  const refetch = useCallback(async () => {
    const res = await fetch(`/api/sessions/${sessionId}`);
    if (res.ok) {
      const data = await res.json();
      setSession(data);
      if (data.reveal) setReveal(data.reveal);
    }
  }, [sessionId]);

  useEffect(() => {
    void refetch();
  }, [refetch]);

  useEffect(() => {
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    chatRef.current?.scrollTo({
      top: chatRef.current.scrollHeight,
      behavior: reduceMotion ? "auto" : "smooth",
    });
  }, [session?.messages.length, active, sending]);

  const send = async () => {
    const message = input.trim();
    if (!message || sending || !session) return;
    setSending(true);
    setInput("");
    // Optimistic player bubble.
    setSession((s) =>
      s ? { ...s, messages: [...s.messages, { id: -1, characterId: active, sender: "player", content: message }] } : s,
    );
    try {
      const res = await fetch(`/api/sessions/${sessionId}/chat`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ characterId: active, message }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? `request failed (${res.status})`);
      }
      await refetch();
    } catch (e) {
      // The turn didn't happen server-side; put the question back so retrying
      // is one click.
      setInput(message);
      setSession((s) =>
        s
          ? {
              ...s,
              messages: [
                ...s.messages,
                {
                  id: -2,
                  characterId: active,
                  sender: "character",
                  content: `⚠ ${e instanceof Error ? e.message : "Something went wrong"} — try again.`,
                },
              ],
            }
          : s,
      );
    } finally {
      setSending(false);
    }
  };

  const suspect = view.suspects.find((s) => s.id === active);
  const messages = session?.messages.filter((m) => m.characterId === active) ?? [];
  const closed = session?.status !== "active";

  if (reveal) return <RevealScreen mysteryId={mysteryId} reveal={reveal} />;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6">
      <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-primary">{view.title}</h1>
          <p className="mt-0.5 text-sm text-muted-foreground">
            {view.setting.place} · {view.setting.era} · {view.difficulty}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {session?.progress && (
            <span
              className={`rounded-full border px-3 py-1 text-sm ${
                session.progress.convictionReady
                  ? "border-primary/40 text-primary"
                  : "border-border text-muted-foreground"
              }`}
            >
              {session.progress.convictionReady
                ? "You may have enough to make the case"
                : `${session.progress.exonerated}/${session.progress.suspects} suspects cleared`}
            </span>
          )}
          <Button variant="destructive" onClick={() => setAccuseOpen(true)} disabled={closed || !session}>
            Make the accusation
          </Button>
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        {/* chat column */}
        <Card className="flex min-h-[70vh] flex-col">
          <div className="no-scrollbar scroll-fade-x flex gap-1 overflow-x-auto border-b border-border p-2">
            {view.suspects.map((s) => (
              <button
                key={s.id}
                type="button"
                aria-pressed={active === s.id}
                title={s.role}
                onClick={() => setActive(s.id)}
                className={`shrink-0 rounded-lg px-3 py-2 text-left transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
                  active === s.id ? "bg-primary/15 text-primary" : "hover:bg-accent"
                }`}
              >
                <div className="text-sm font-medium">{s.name}</div>
                <div
                  className={`max-w-48 truncate text-sm ${
                    active === s.id ? "text-primary" : "text-muted-foreground"
                  }`}
                >
                  {s.role}
                </div>
              </button>
            ))}
          </div>

          {suspect && (
            <div className="border-b border-border px-4 py-2 text-sm text-muted-foreground italic">
              {suspect.demeanor || suspect.relationshipToVictim}
            </div>
          )}

          <div ref={chatRef} className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.length === 0 && (
              <EmptyState className="py-8">
                {`${suspect?.name ?? "The suspect"} is waiting. Ask about the evening, the victim, what they saw — and press when the answers don't sit right.`}
              </EmptyState>
            )}
            {messages.map((m, i) => (
              <div key={`${m.id}-${i}`} className={`flex ${m.sender === "player" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl border px-4 py-2.5 ${
                    m.sender === "player"
                      ? "rounded-br-md border-primary/25 bg-primary/12 text-base leading-7 text-foreground"
                      : m.id === -2
                        ? "rounded-bl-md border-destructive/40 bg-destructive/10 text-sm leading-relaxed text-destructive"
                        : "prose-case rounded-bl-md border-border/60 bg-secondary"
                  }`}
                >
                  {m.content}
                </div>
              </div>
            ))}
            {sending && (
              <div className="flex justify-start">
                <div className="animate-pulse rounded-2xl rounded-bl-md border border-border/60 bg-secondary px-4 py-2.5 text-sm text-muted-foreground italic motion-reduce:animate-none">
                  {suspect?.name.split(" ")[0]} is choosing their words…
                </div>
              </div>
            )}
          </div>

          <div className="flex gap-2 border-t border-border p-3">
            <Textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void send();
                }
              }}
              placeholder={closed ? "The case is closed." : `Question ${suspect?.name ?? ""}…`}
              disabled={closed || sending}
              className="min-h-10 resize-none"
              rows={1}
            />
            <Button onClick={send} disabled={closed || sending || !input.trim()}>
              Ask
            </Button>
          </div>
        </Card>

        {/* case file column */}
        <Card className="max-h-[80vh] overflow-hidden">
          <Tabs defaultValue="briefing" className="flex h-full flex-col">
            <TabsList className="m-2">
              <TabsTrigger value="briefing">Briefing</TabsTrigger>
              <TabsTrigger value="dossier">Dossier</TabsTrigger>
              <TabsTrigger value="notebook">Notebook {session?.notebook.length ? `(${session.notebook.length})` : ""}</TabsTrigger>
            </TabsList>
            <div className="scroll-fade-y flex-1 overflow-y-auto px-4 pb-4">
              <TabsContent value="briefing" className="mt-0 space-y-4">
                <p className="prose-case whitespace-pre-wrap">{view.briefing}</p>
                <div>
                  <SectionLabel className="mb-1">The victim</SectionLabel>
                  <p className="prose-case whitespace-pre-wrap">
                    <span className="font-semibold">{view.victim.name}</span>, {view.victim.role}. {view.victim.profile}
                  </p>
                </div>
                <div>
                  <SectionLabel className="mb-1">The evening, as you reconstruct it</SectionLabel>
                  <p className="mb-2 text-sm text-muted-foreground italic">
                    Built from the examiner&apos;s anchors and what the suspects tell you. Accounts are testimony, not fact — and testimony can lie.
                  </p>
                  <ol className="space-y-1.5 text-sm">
                    {(session?.timeline ?? []).map((s) => (
                      <li key={s.id} className="flex gap-x-2">
                        <span className="w-18 shrink-0 font-medium text-primary tabular-nums">{s.time}</span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          {s.entries.map((e, i) => (
                            <div key={i} className={e.kind === "anchor" ? "font-medium" : "text-muted-foreground"}>
                              {e.text}
                            </div>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ol>
                </div>
              </TabsContent>
              <TabsContent value="dossier" className="mt-0 space-y-3">
                {view.dossier.map((d) => (
                  <div key={d.cardId} className="rounded-lg border border-border p-3">
                    <SectionLabel tone="primary" as="div">
                      {d.gist}
                    </SectionLabel>
                    {d.details.map((det, i) => (
                      <p key={i} className="prose-case mt-1.5">
                        {det}
                      </p>
                    ))}
                  </div>
                ))}
                <div>
                  <SectionLabel className="mt-4 mb-1">Places</SectionLabel>
                  {view.locations.map((l) => (
                    <p key={l.id} className="mt-1 text-sm">
                      <span className="font-medium">{l.name}.</span>{" "}
                      <span className="text-muted-foreground">{l.description}</span>
                    </p>
                  ))}
                </div>
              </TabsContent>
              <TabsContent value="notebook" className="mt-0 space-y-2">
                {(session?.notebook.length ?? 0) === 0 && (
                  <EmptyState className="py-6">
                    What you learn from the suspects lands here automatically.
                  </EmptyState>
                )}
                {session?.notebook.map((n) => (
                  <div key={n.id} className="rounded-lg border border-border p-2.5 text-sm">
                    <span className="block text-sm font-medium text-primary">
                      {view.suspects.find((s) => s.id === n.characterId)?.name ?? "—"}
                    </span>
                    <span className="mt-0.5 block">{n.summary}</span>
                  </div>
                ))}
              </TabsContent>
            </div>
          </Tabs>
        </Card>
      </div>

      {session && (
        <AccuseDialog
          open={accuseOpen}
          onClose={() => setAccuseOpen(false)}
          sessionId={sessionId}
          view={view}
          notebook={session.notebook}
          onVerdict={(v) => {
            setReveal(v);
            setAccuseOpen(false);
          }}
        />
      )}
    </main>
  );
}
