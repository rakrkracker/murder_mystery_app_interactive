"use client";

// The verdict and the sealed solution, shown once the accusation is graded.

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { SectionLabel } from "@/components/section-label";
import type { RevealData } from "@/components/play-types";

const OUTCOME = {
  win: { eyebrow: "Case closed", tint: "text-primary" },
  partial: { eyebrow: "Verdict: uneasy", tint: "text-warning" },
  loss: { eyebrow: "Case lost", tint: "text-destructive" },
} as const;

export function RevealScreen({ mysteryId, reveal }: { mysteryId: string; reveal: RevealData }) {
  const outcome = OUTCOME[reveal.outcome];
  return (
    <main className="mx-auto w-full max-w-2xl px-4 py-10 sm:px-6 sm:py-14">
      <SectionLabel as="div" className="tracking-widest">
        {outcome.eyebrow}
      </SectionLabel>
      <h1 className={`mt-2 font-serif text-3xl font-semibold sm:text-4xl ${outcome.tint}`}>
        {reveal.headline}
      </h1>
      <p className="mt-3 text-base leading-relaxed text-muted-foreground">{reveal.detail}</p>

      {reveal.missingStepTexts.length > 0 && (
        <Card className="mt-6 bg-warning/5 ring-warning/40">
          <CardContent>
            <SectionLabel tone="warning" as="h2">
              What your case was missing
            </SectionLabel>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-base">
              {reveal.missingStepTexts.map((t, i) => (
                <li key={i}>{t}</li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      <div className="prose-case mt-8 whitespace-pre-wrap">{reveal.reveal}</div>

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
