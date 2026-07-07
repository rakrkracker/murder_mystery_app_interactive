"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Slider } from "@/components/ui/slider";
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

const SETTING_PRESETS = [
  "A snowbound manor in the Scottish Highlands",
  "A grand transatlantic ocean liner, mid-crossing",
  "A golden-age Hollywood film studio",
  "A remote mountain monastery",
  "A jazz club after hours",
  "An archaeological dig in the desert",
  "A struggling provincial theatre on opening night",
  "A research station in the Antarctic winter",
];
const ERAS = ["1890s", "1920s", "1935", "1952", "1974", "present day"];
const TONES = [
  { id: "classic", label: "Classic", hint: "Golden-age detective fiction" },
  { id: "noir", label: "Noir", hint: "Hard edges, long shadows" },
  { id: "cozy", label: "Cozy", hint: "Warm, witty, low dread" },
  { id: "darkly comic", label: "Darkly comic", hint: "Sharp social satire" },
];
const DIFFICULTIES = [
  { id: "easy", label: "Easy", hint: "A 3-link chain of deduction, one false trail, forthcoming suspects." },
  { id: "standard", label: "Standard", hint: "A 4-link chain, two false trails, secrets pried loose under pressure." },
  { id: "hard", label: "Hard", hint: "A 5-link chain, indirect methods, everything earned the hard way." },
];

export default function NewCasePage() {
  const router = useRouter();
  const [settingText, setSettingText] = useState(SETTING_PRESETS[0]);
  const [era, setEra] = useState("1935");
  const [tone, setTone] = useState("classic");
  const [difficulty, setDifficulty] = useState("standard");
  const [suspects, setSuspects] = useState(4);
  const [seed, setSeed] = useState("");
  const [modelSource, setModelSource] = useState<"auto" | "local">("auto");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const generate = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/mysteries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          settingText,
          era,
          tone,
          difficulty,
          suspectCount: suspects,
          modelSource,
          ...(seed.trim() ? { seed: Number(seed.trim()) } : {}),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(Array.isArray(data.error) ? data.error.join("; ") : data.error);
      router.push(`/cases/${data.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <main className="mx-auto w-full max-w-3xl px-6 py-12">
      <header className="mb-10 flex items-end justify-between">
        <div>
          <h1 className="font-[family-name:var(--font-source-serif)] text-4xl font-semibold tracking-tight text-primary">
            Parlour
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            A murder is composed. The logic is proven. Then you walk in and question everyone.
          </p>
        </div>
        <Button variant="ghost" asChild>
          <Link href="/cases">Case library →</Link>
        </Button>
      </header>

      <div className="space-y-8">
        <section>
          <Label className="text-base">The setting</Label>
          <Input
            className="mt-2"
            value={settingText}
            onChange={(e) => setSettingText(e.target.value)}
            placeholder="Where does it happen?"
          />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {SETTING_PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setSettingText(p)}
                className={`rounded-full border px-2.5 py-0.5 text-xs transition-colors ${
                  settingText === p
                    ? "border-primary bg-primary/15 text-primary"
                    : "border-border text-muted-foreground hover:border-primary/50"
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </section>

        <div className="grid gap-8 sm:grid-cols-2">
          <section>
            <Label className="text-base">Era</Label>
            <Input className="mt-2" value={era} onChange={(e) => setEra(e.target.value)} />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {ERAS.map((e) => (
                <button
                  key={e}
                  type="button"
                  onClick={() => setEra(e)}
                  className={`rounded-full border px-2.5 py-0.5 text-xs ${
                    era === e ? "border-primary bg-primary/15 text-primary" : "border-border text-muted-foreground hover:border-primary/50"
                  }`}
                >
                  {e}
                </button>
              ))}
            </div>
          </section>

          <section>
            <Label className="text-base">Tone</Label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {TONES.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setTone(t.id)}
                  className={`rounded-lg border p-2 text-left transition-colors ${
                    tone === t.id ? "border-primary bg-primary/10" : "border-border hover:border-primary/50"
                  }`}
                >
                  <div className="text-sm font-medium">{t.label}</div>
                  <div className="text-xs text-muted-foreground">{t.hint}</div>
                </button>
              ))}
            </div>
          </section>
        </div>

        <section>
          <Label className="text-base">Difficulty</Label>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {DIFFICULTIES.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDifficulty(d.id)}
                className={`rounded-lg border p-3 text-left transition-colors ${
                  difficulty === d.id ? "border-primary bg-primary/10" : "border-border hover:border-primary/50"
                }`}
              >
                <div className="text-sm font-medium">{d.label}</div>
                <div className="mt-1 text-xs text-muted-foreground">{d.hint}</div>
              </button>
            ))}
          </div>
        </section>

        <section>
          <div className="flex items-baseline justify-between">
            <Label className="text-base">Suspects</Label>
            <span className="font-[family-name:var(--font-source-serif)] text-2xl text-primary">{suspects}</span>
          </div>
          <Slider className="mt-3" min={3} max={7} step={1} value={[suspects]} onValueChange={(v) => setSuspects(v[0])} />
        </section>

        <Accordion type="single" collapsible>
          <AccordionItem value="advanced" className="border-none">
            <AccordionTrigger className="text-sm text-muted-foreground">Advanced</AccordionTrigger>
            <AccordionContent>
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <Label>Seed (optional — same seed, same mystery)</Label>
                  <Input className="mt-2" value={seed} onChange={(e) => setSeed(e.target.value.replace(/\D/g, ""))} placeholder="random" />
                </div>
                <div>
                  <Label>Models</Label>
                  <div className="mt-2 flex gap-2">
                    {(["auto", "local"] as const).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setModelSource(m)}
                        className={`rounded-lg border px-3 py-1.5 text-sm ${
                          modelSource === m ? "border-primary bg-primary/10" : "border-border text-muted-foreground"
                        }`}
                      >
                        {m === "auto" ? "Free cloud (auto)" : "Local Ollama only"}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>

        {error && (
          <Card className="border-destructive/50">
            <CardContent className="py-3 text-sm text-destructive">{error}</CardContent>
          </Card>
        )}

        <Button size="lg" className="w-full text-base" onClick={generate} disabled={busy || settingText.trim().length < 3}>
          {busy ? "Composing…" : "Compose the mystery"}
        </Button>
      </div>
    </main>
  );
}
