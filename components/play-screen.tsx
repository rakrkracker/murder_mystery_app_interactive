"use client";

// The investigation screen: briefing & dossier, suspect chats, the notebook,
// and the single formal accusation.

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { PlayerView } from "@/lib/play/view";

type Message = { id: number; characterId: string; sender: "player" | "character"; content: string };
type NotebookEntry = { id: number; cardId: string; characterId: string | null; summary: string };
type Progress = { exonerated: number; suspects: number; convictionReady: boolean };
type SessionData = {
  status: "active" | "solved" | "failed";
  messages: Message[];
  notebook: NotebookEntry[];
  progress: Progress | null;
  reveal?: RevealData | null;
};
type RevealData = {
  outcome: "win" | "partial" | "loss";
  headline: string;
  detail: string;
  missingStepTexts: string[];
  reveal: string;
  accusedName: string;
  killerName: string;
};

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
    chatRef.current?.scrollTo({ top: chatRef.current.scrollHeight, behavior: "smooth" });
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
          <h1 className="font-[family-name:var(--font-source-serif)] text-2xl font-semibold text-primary">{view.title}</h1>
          <p className="text-xs text-muted-foreground">
            {view.setting.place} · {view.setting.era} · {view.difficulty}
          </p>
        </div>
        <div className="flex items-center gap-3">
          {session?.progress && (
            <Badge variant="outline" className="text-xs">
              {session.progress.convictionReady
                ? "You may have enough to make the case"
                : `${session.progress.exonerated}/${session.progress.suspects} suspects cleared`}
            </Badge>
          )}
          <Button variant="destructive" onClick={() => setAccuseOpen(true)} disabled={closed || !session}>
            Make the accusation
          </Button>
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-[1fr_360px]">
        {/* chat column */}
        <Card className="flex min-h-[70vh] flex-col">
          <div className="flex gap-1 overflow-x-auto border-b border-border p-2">
            {view.suspects.map((s) => (
              <button
                key={s.id}
                onClick={() => setActive(s.id)}
                className={`shrink-0 rounded-lg px-3 py-2 text-left transition-colors ${
                  active === s.id ? "bg-primary/15 text-primary" : "hover:bg-accent"
                }`}
              >
                <div className="text-sm font-medium">{s.name}</div>
                <div className="max-w-40 truncate text-[11px] text-muted-foreground">{s.role}</div>
              </button>
            ))}
          </div>

          {suspect && (
            <div className="border-b border-border px-4 py-2 text-xs italic text-muted-foreground">
              {suspect.demeanor || suspect.relationshipToVictim}
            </div>
          )}

          <div ref={chatRef} className="flex-1 space-y-3 overflow-y-auto p-4">
            {messages.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {`${suspect?.name ?? "The suspect"} is waiting. Ask about the evening, the victim, what they saw — and press when the answers don't sit right.`}
              </p>
            )}
            {messages.map((m, i) => (
              <div key={`${m.id}-${i}`} className={`flex ${m.sender === "player" ? "justify-end" : "justify-start"}`}>
                <div
                  className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                    m.sender === "player"
                      ? "rounded-br-sm bg-primary/20 text-foreground"
                      : "rounded-bl-sm bg-secondary font-[family-name:var(--font-source-serif)]"
                  }`}
                >
                  {m.content}
                </div>
              </div>
            ))}
            {sending && (
              <div className="flex justify-start">
                <div className="rounded-2xl rounded-bl-sm bg-secondary px-4 py-2.5 text-sm italic text-muted-foreground">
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
            <div className="flex-1 overflow-y-auto px-4 pb-4">
              <TabsContent value="briefing" className="mt-0 space-y-4">
                <p className="whitespace-pre-wrap font-[family-name:var(--font-source-serif)] text-sm leading-relaxed">{view.briefing}</p>
                <div>
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">The victim</h3>
                  <p className="whitespace-pre-wrap font-[family-name:var(--font-source-serif)] text-sm leading-relaxed">
                    <span className="font-semibold">{view.victim.name}</span>, {view.victim.role}. {view.victim.profile}
                  </p>
                </div>
                <div>
                  <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">The evening</h3>
                  <ol className="space-y-0.5 text-sm text-muted-foreground">
                    {view.slots.map((s) => (
                      <li key={s.id}>{s.label}</li>
                    ))}
                  </ol>
                </div>
              </TabsContent>
              <TabsContent value="dossier" className="mt-0 space-y-3">
                {view.dossier.map((d) => (
                  <div key={d.cardId} className="rounded-lg border border-border p-3">
                    <div className="text-xs font-semibold uppercase tracking-wide text-primary/80">{d.gist}</div>
                    {d.details.map((det, i) => (
                      <p key={i} className="mt-1.5 font-[family-name:var(--font-source-serif)] text-sm leading-relaxed">
                        {det}
                      </p>
                    ))}
                  </div>
                ))}
                <div>
                  <h3 className="mb-1 mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Places</h3>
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
                  <p className="py-6 text-center text-sm text-muted-foreground">
                    What you learn from the suspects lands here automatically.
                  </p>
                )}
                {session?.notebook.map((n) => (
                  <div key={n.id} className="rounded-lg border border-border p-2.5 text-sm">
                    <span className="mr-2 text-xs text-primary/70">
                      {view.suspects.find((s) => s.id === n.characterId)?.name ?? "—"}
                    </span>
                    {n.summary}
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

function AccuseDialog({
  open,
  onClose,
  sessionId,
  view,
  notebook,
  onVerdict,
}: {
  open: boolean;
  onClose: () => void;
  sessionId: string;
  view: PlayerView;
  notebook: NotebookEntry[];
  onVerdict: (v: RevealData) => void;
}) {
  const [accusedId, setAccusedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reasoning, setReasoning] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!accusedId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/sessions/${sessionId}/accuse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accusedId, selectedCardIds: [...selected], reasoning: reasoning.trim() || null }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      onVerdict(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="font-[family-name:var(--font-source-serif)] text-xl">The accusation</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">
          One accusation. Name the killer and cite the evidence that carries it — the verdict is graded on your reasoning, not luck.
        </p>

        <div className="grid grid-cols-2 gap-2">
          {view.suspects.map((s) => (
            <button
              key={s.id}
              onClick={() => setAccusedId(s.id)}
              className={`rounded-lg border p-2.5 text-left text-sm ${
                accusedId === s.id ? "border-destructive bg-destructive/10" : "border-border hover:border-destructive/50"
              }`}
            >
              <div className="font-medium">{s.name}</div>
              <div className="truncate text-xs text-muted-foreground">{s.role}</div>
            </button>
          ))}
        </div>

        <div>
          <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Cite your evidence ({selected.size} selected)
          </h3>
          <div className="max-h-48 space-y-1.5 overflow-y-auto">
            {notebook.length === 0 && <p className="text-sm text-muted-foreground">Your notebook is empty — a bold move.</p>}
            {notebook.map((n) => (
              <label key={n.id} className="flex cursor-pointer items-start gap-2 rounded-lg border border-border p-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-1 accent-[var(--primary)]"
                  checked={selected.has(n.cardId)}
                  onChange={(e) => {
                    const next = new Set(selected);
                    if (e.target.checked) next.add(n.cardId);
                    else next.delete(n.cardId);
                    setSelected(next);
                  }}
                />
                <span>{n.summary}</span>
              </label>
            ))}
          </div>
        </div>

        <Textarea
          value={reasoning}
          onChange={(e) => setReasoning(e.target.value)}
          placeholder="Optional: state your reasoning for the record…"
          rows={3}
        />

        {error && <p className="text-sm text-destructive">{error}</p>}

        <Button variant="destructive" className="w-full" onClick={submit} disabled={!accusedId || busy}>
          {busy ? "The room falls silent…" : accusedId ? `Accuse ${view.suspects.find((s) => s.id === accusedId)?.name}` : "Choose a suspect"}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function RevealScreen({ mysteryId, reveal }: { mysteryId: string; reveal: RevealData }) {
  const tint =
    reveal.outcome === "win" ? "text-primary" : reveal.outcome === "partial" ? "text-yellow-500" : "text-destructive";
  return (
    <main className="mx-auto w-full max-w-2xl px-6 py-12">
      <p className="text-xs uppercase tracking-widest text-muted-foreground">
        {reveal.outcome === "win" ? "Case closed" : reveal.outcome === "partial" ? "Verdict: uneasy" : "Case lost"}
      </p>
      <h1 className={`mt-1 font-[family-name:var(--font-source-serif)] text-3xl font-semibold ${tint}`}>{reveal.headline}</h1>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground">{reveal.detail}</p>

      {reveal.missingStepTexts.length > 0 && (
        <Card className="mt-5 border-yellow-500/40">
          <CardContent className="py-4">
            <h2 className="text-xs font-semibold uppercase tracking-wide text-yellow-500">What your case was missing</h2>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm">
              {reveal.missingStepTexts.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className="mt-8 whitespace-pre-wrap font-[family-name:var(--font-source-serif)] text-[15px] leading-relaxed">
        {reveal.reveal}
      </div>

      <div className="mt-10 flex flex-wrap gap-3">
        <Button asChild variant="outline">
          <a href={`/api/mysteries/${mysteryId}/bible?download=1`}>Download the full bible (spoilers)</a>
        </Button>
        <Button asChild>
          <Link href="/">Compose another mystery</Link>
        </Button>
      </div>
    </main>
  );
}
