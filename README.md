# Parlour

An interactive murder-mystery machine. It composes a whodunit whose logic is
**proven solvable before a single word is written**, then seats you across from
the suspects: question them in free text, catch their lies, and make one formal
accusation — graded on your reasoning, not your luck.

Built to run entirely on **free LLM tiers** (Google AI Studio, Groq, OpenRouter,
GitHub Models) and/or a **local Ollama**, using ~45–60K tokens per mystery.

## How it stays consistent (the whole trick)

Small free models can't hold a mystery's logic together — so they're never asked
to. The responsibilities are split:

| | |
|---|---|
| **Code** (`lib/compile`, `lib/solve`) | Builds the information graph — who was where when, who lies and why, what each clue proves — and mathematically verifies: unique solution, fair-play reachability, no shortcuts, red herrings that mislead then resolve. Zero tokens, milliseconds, property-tested across 100 seeds. |
| **LLMs** (`lib/generate`, `prompts`) | Only *naturalize*: a concept executed from a dealt "structure hand" (seeded decks of murder structures, twists, motive archetypes), character voices, evidence prose, briefing, reveal — each tiny call validated against the graph. |
| **Chat** (`lib/play`) | Structurally spoiler-safe: a suspect's model context contains only the information cards you've unlocked. The killer's model is handed their cover story *as reality* — it cannot confess to what it does not know. Deterministic checks + a citing judge guard each reply. |

Interrogation is a real information game underneath: cards unlock by topic and
by sustained pressure, your notebook fills automatically, and a solver-backed
progress signal tells you when a conviction is possible — never what's missing.

## Setup

```bash
npm install
cp .env.example .env   # add at least one provider key
npm run db:push
npm run dev            # http://localhost:3000
```

Free keys: [Google AI Studio](https://aistudio.google.com/apikey) (primary),
[Groq](https://console.groq.com/keys) (recommended second engine),
[OpenRouter](https://openrouter.ai/keys), a GitHub token for
[GitHub Models](https://github.com/marketplace/models) — or run
[Ollama](https://ollama.com) locally and select "Local only" in the UI.

## Verify

```bash
npm test                              # compiler + solver property suite (no LLM)
curl localhost:3000/api/health        # probe each configured provider
node scripts/auto-detective.mjs       # plays a full game end-to-end via the API
```

Every mystery exports a full **bible** (markdown): cast with secrets, true
timeline, every information card with its reveal policy, red herrings, and the
proven deduction chain.
