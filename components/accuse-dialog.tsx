"use client";

// The single formal accusation: name the killer, cite the evidence.

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { OptionTile } from "@/components/option-tile";
import { SectionLabel } from "@/components/section-label";
import type { NotebookEntry, RevealData } from "@/components/play-types";
import type { PlayerView } from "@/lib/play/view";

export function AccuseDialog({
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

  const toggleCard = (cardId: string, checked: boolean) => {
    const next = new Set(selected);
    if (checked) next.add(cardId);
    else next.delete(cardId);
    setSelected(next);
  };

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-xl">The accusation</DialogTitle>
          <DialogDescription>
            One accusation. Name the killer and cite the evidence that carries it — the verdict is graded on your reasoning, not luck.
          </DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-2">
          {view.suspects.map((s) => (
            <OptionTile
              key={s.id}
              selected={accusedId === s.id}
              onSelect={() => setAccusedId(s.id)}
              tone="destructive"
              title={s.name}
              description={<span className="block truncate">{s.role}</span>}
              className="p-2.5 hover:border-destructive/50"
            />
          ))}
        </div>

        <div>
          <SectionLabel className="mb-1.5">
            Cite your evidence ({selected.size} selected)
          </SectionLabel>
          <div className="max-h-48 space-y-1.5 overflow-y-auto">
            {notebook.length === 0 && (
              <p className="text-sm text-muted-foreground">Your notebook is empty — a bold move.</p>
            )}
            {notebook.map((n) => (
              <label
                key={n.id}
                className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border p-2.5 text-sm transition-colors has-data-checked:border-primary/40 has-data-checked:bg-primary/5"
              >
                <Checkbox
                  className="mt-0.5"
                  checked={selected.has(n.cardId)}
                  onCheckedChange={(checked) => toggleCard(n.cardId, checked === true)}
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
