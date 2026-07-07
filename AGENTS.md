<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Parlour — Interactive Murder Mystery Generator

Generates provably solvable murder mysteries with small free LLMs, then lets the
player interrogate the suspects in live chat and make one graded accusation.

## Core architecture principle: logic by construction, not by audit

LLMs are never load-bearing for logical consistency:

- **`lib/compile/`** — the mystery compiler. Pure code + seeded RNG constructs the
  information graph (characters, timeline placements, claims/lies, clues, info
  cards, red herrings) to satisfy explicit proof obligations. Zero tokens.
- **`lib/solve/`** — the independent solver. Fair-play trust rules (physical and
  document evidence trusted; testimony needs corroboration or a grounded witness;
  self-serving claims never trusted) prove unique solvability, chain-length
  minimums (no shortcuts), reachability, and red-herring integrity BEFORE any
  prose exists. `npm test` property-tests 100 seeded configurations.
- **LLMs only naturalize** (`lib/generate/`, `prompts/`): concept from a dealt
  structure hand, style capsule, character voices, clue prose, briefing, reveal.
  Every output is Zod-validated and content-checked against the graph.
- **Chat is structurally spoiler-safe** (`lib/play/`): a character's model context
  contains ONLY unlocked info cards — the killer's context holds their cover story
  as reality, never the ground truth. Guards (deterministic + tiny LLM judge with
  cited-quote requirement) are belt-and-braces, not the wall.

The graph (`lib/graph/types.ts`) is the single source of truth; briefing, bible,
chat contexts, and reveal are derived views. The full graph never reaches the
client during play (`lib/play/view.ts` projections only).

## LLM gateway (`lib/llm/`)

All calls go through `callText`/`callStructured` with a role (`creative` |
`dialogue` | `judge` | `utility`). Each role maps to an ordered free-provider
chain (Google Gemini → Groq → OpenRouter → GitHub Models → Ollama), with local
token-bucket rate limits, priority queueing (chat > generation), automatic
fallback, quota-exhaustion tracking, and per-attempt telemetry in `llm_calls`.

Hard-won rules:
- Gemini 2.5 thinking is disabled via `thinkingBudget: 0` — thinking tokens count
  against `maxOutputTokens` and truncate JSON.
- Never put tight `.max()` character limits on prose schema fields — models can't
  count characters; good outputs fail validation. Generous ceilings only.
- Structured output = schema-in-prompt + salvage parse + one feedback retry per
  model. Works on every provider incl. small local models; do NOT use
  `generateObject`.
- GitHub Models (Azure) sometimes content-filters interrogation-flavored prompts;
  the chain must tolerate that provider failing.

## Commands

- `npm run dev` — dev server (port 3000)
- `npm test` — compiler/solver property suite (no LLM, no network)
- `npm run db:push` / `db:studio` — Drizzle + SQLite (file: `data/app.db`)
- `node scripts/auto-detective.mjs [mysteryId]` — end-to-end regression: plays a
  full game via the API against the dev server; must reach a full win
- `GET /api/health` — probes every configured provider

## Conventions

- TypeScript strict, named exports, Zod on every boundary (LLM output, API bodies).
- Prompt templates are pure functions in `prompts/`, one file per call family.
- Generation runs as a resumable checkpointed job (`lib/generate/job.ts`);
  progress events stream to the theater UI via SSE. Never let a provider error
  kill a run — pause with checkpoint, resume from `/api/mysteries/[id]/resume`.
- UI: Tailwind + shadcn/ui, dual theme (brass-noir dark / daylight-paper light,
  toggle in the site header; tokens in `app/globals.css`, pre-paint script in
  `app/layout.tsx`). Serif via the `font-serif`/`prose-case` utilities for case
  prose; 14px (`text-sm`) is the floor for functional text — 12px only via
  `SectionLabel` eyebrows. Use semantic tokens (`primary`/`destructive`/
  `warning`), never raw Tailwind palette colors. Player-facing content must
  never include killer identity, secrets, or `isKiller`/motive fields.
