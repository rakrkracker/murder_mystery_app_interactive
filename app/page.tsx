"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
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
import { OptionTile } from "@/components/option-tile";
import { Pill } from "@/components/pill";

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
    <main className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
      <header className="mb-10">
        <h1 className="font-serif text-4xl font-semibold tracking-tight text-primary sm:text-5xl">
          Parlour
        </h1>
        <p className="mt-2 text-base text-muted-foreground">
          A murder is composed. The logic is proven. Then you walk in and question everyone.
        </p>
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
          <div className="mt-3 flex flex-wrap gap-2">
            {SETTING_PRESETS.map((p) => (
              <Pill key={p} selected={settingText === p} onClick={() => setSettingText(p)}>
                {p}
              </Pill>
            ))}
          </div>
        </section>

        <div className="grid gap-8 sm:grid-cols-2">
          <section>
            <Label className="text-base">Era</Label>
            <Input className="mt-2" value={era} onChange={(e) => setEra(e.target.value)} />
            <div className="mt-3 flex flex-wrap gap-2">
              {ERAS.map((e) => (
                <Pill key={e} selected={era === e} onClick={() => setEra(e)}>
                  {e}
                </Pill>
              ))}
            </div>
          </section>

          <section>
            <Label className="text-base">Tone</Label>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {TONES.map((t) => (
                <OptionTile
                  key={t.id}
                  selected={tone === t.id}
                  onSelect={() => setTone(t.id)}
                  title={t.label}
                  description={t.hint}
                />
              ))}
            </div>
          </section>
        </div>

        <section>
          <Label className="text-base">Difficulty</Label>
          <div className="mt-2 grid gap-2 sm:grid-cols-3">
            {DIFFICULTIES.map((d) => (
              <OptionTile
                key={d.id}
                selected={difficulty === d.id}
                onSelect={() => setDifficulty(d.id)}
                title={d.label}
                description={d.hint}
              />
            ))}
          </div>
        </section>

        <section>
          <div className="flex items-baseline justify-between">
            <Label className="text-base">Suspects</Label>
            <span className="font-serif text-2xl text-primary">{suspects}</span>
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
                      <OptionTile
                        key={m}
                        selected={modelSource === m}
                        onSelect={() => setModelSource(m)}
                        title={m === "auto" ? "Free cloud (auto)" : "Local Ollama only"}
                        className="px-3 py-1.5"
                      />
                    ))}
                  </div>
                </div>
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>

        {error && (
          <Card className="bg-destructive/5 ring-destructive/40">
            <CardContent className="py-1 text-sm text-destructive">{error}</CardContent>
          </Card>
        )}

        <Button size="lg" className="w-full" onClick={generate} disabled={busy || settingText.trim().length < 3}>
          {busy ? "Composing…" : "Compose the mystery"}
        </Button>
      </div>
    </main>
  );
}
