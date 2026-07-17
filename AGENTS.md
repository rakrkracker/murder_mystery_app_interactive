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

## Detective-POV text rules (user decisions, 2026-07-09)

Everything the player reads is written from the detective's vantage; the fixes
below came from a live case where all four were violated at once:

- **The timeline is the detective's reconstruction, never a given.** Slot labels
  are bare clock times (compiler strips any "phase name" the concept model
  appends — "The Hour of the Jackal" contaminated every gist, the briefing, and
  the reveal). The briefing states only two times (discovery, estimated death);
  the play-screen timeline starts with those anchors and grows from suspects'
  ATTRIBUTED claims via `sessionTimeline` (`lib/play/view.ts`) — which reads
  true placements ONLY for characters whose coming-clean card is COMPLETED
  (every atom spoken; the route passes `completedCardIds`, not raw unlocks).
- **Observations, never verdicts.** Evidence and briefing report what was found;
  the player draws conclusions. The forensic card is observation templates in
  the compiler (no "this was murder"); `interpretiveLanguage`/`stagingLanguage`
  validators keep the concept's scene tableau-only and its method staging-free;
  the briefing validator rejects conclusion words (murder/suicide/staged/…).
- **Gists are player-visible** (notebook, `revealed[]`, chat context via
  `cardSpeech`) — they must be in-world sentences: no compiler meta-language
  ("the critical window" → actual clock spans), no authorial parentheticals
  ("(nothing to do with the murder)" leaked a ground-truth guarantee).
  Property-tested in `tests/compiler.test.ts`.
- **Nothing is volunteered.** `freely` cards are topic-gated (a bare "hello"
  unlocks nothing); the chat prompt orders answer-first natural bridging, bans
  invented practical lore (locks/keys/schedules — llama invented a key
  mythology), and caps tics at one per reply.

## Play-quality rules (user decisions, 2026-07-13)

From the Gilded Lily audit — the notebook outran the conversation, one polite
"just a formality" cracked a cover story, every suspect narrated the evening
from the death hour, and a suspect confirmed a motive she'd never heard of:

- **The notebook records only what was actually said.** Cards reveal at ATOM
  granularity (one atom per clue — `cardAtoms` in `lib/play/chat.ts`); after
  the guard passes, a deterministic coverage check (`atomCovered`, reusing
  `coverageGaps`) credits only atoms the reply delivered; uncovered atoms
  re-enter the share block on later topical questions. A card counts for
  progress/timeline/accusations only when COMPLETE (`completedCardIds`); at
  most 2 new cards unlock per turn (coming-clean > account > rest). Session
  state (`spokenAtomIds`) grandfathers pre-atom sessions as fully spoken.
- **Confessions need a real challenge.** `underPressure` + `challenge` cards
  (coming clean, secrets, own grievances) need topic pressure ≥ a
  difficulty-scaled threshold (`pressureThreshold`: easy 2 / standard 3 /
  hard 4) AND one single-message pressure-2 event; the classifier explicitly
  rates "just a formality / for the record" phrasing as routine. Gated
  policies match on `policy.topics`, never the card's broader topic tags
  (`unlockDecision`, unit-tested).
- **Suspects account for the whole evening.** The compiler emits claims for
  every slot (liars stay internally consistent — they lie exactly where the
  truth would betray them); the coming-clean card corrects whereabouts ONLY,
  while the secret's substance lives on a separate challenge-gated card. Every
  suspect (killer included) holds their own secret and grievance as guarded
  self-knowledge — a direct question about their own life meets a stonewall,
  not a knowledge vacuum the model fills by confabulating.
- **Never confirm a detective-asserted premise.** Prompt rule + judge ground 3
  (with the player's message in the judge brief): confirming or building on a
  fact outside the character's account/permitted content is a violation;
  "I don't know of it / what do you mean?" is the correct behavior.
- **No dangling props, no wrong-role motives.** A scene that shows written
  matter must carry its verbatim text (`apparentDocumentText`, with a targeted
  note-text call when the concept omits it); alibi documents are NAMED
  (`alibiRecordName`); the evening's event is canonical (`setting.occasion`) so
  chat and reveal can't invent colliding names; location hints are stripped of
  character names and exclusive-access claims (compiler `sanitizeHint`); a
  judge checks each motive against what THIS victim could credibly do, with a
  per-flag rewrite. The means list is capped at suspectCount−1 so it always
  eliminates someone.
- **The reveal is outcome-agnostic.** It's shown after every outcome, so it
  must never address the reader's accusation — `accusationFraming` validator
  (deterministic) + prompt rule; `gradeAccusation` supplies the
  outcome-specific headline separately.

## LLM gateway (`lib/llm/`)

All calls go through `callText`/`callStructured` with a role (`creative` |
`dialogue` | `judge` | `utility`). Each role is PINNED to exactly one model
(`ROLE_MODELS` in `config.ts`, per-purpose override via `PURPOSE_MODELS`) —
there are deliberately NO fallback chains: a weaker model silently degrading
player-visible prose is worse than a loud failure (user decision, 2026-07).
On provider failure the gateway throws a descriptive `LlmCallError`;
generation pauses with a checkpoint + Resume button, chat returns a retryable
503. Local token-bucket rate limits, priority queueing (chat > generation),
and per-attempt telemetry in `llm_calls` remain.

Hard-won rules:
- Google's free-tier 429 text is IDENTICAL for per-minute and per-day quotas
  ("check your plan and billing details" both times), and even the DAILY 429
  carries a generic ~59s retry hint — the only reliable per-day signal is the
  `quotaId: …PerDay…` in the raw response body (`APICallError.responseBody`),
  which `classifyProviderError` (`lib/llm/errors.ts`) receives appended to the
  message. Never classify by the generic text or the retry hint alone.
  Background calls wait out short 429/503s on the SAME pinned model (pacing,
  not a fallback chain); local budgets sit strictly below provider truth —
  flash free tier observed live (2026-07): 5 RPM AND 20 requests/day, i.e. one
  generation is the entire daily flash budget. Concept-stage micro-rewrites
  (`motive-fix`, `concept-note-text`) are purpose-pinned to Groq 70b in
  `PURPOSE_MODELS` so quality fix-ups never compete with core creative prose
  for that budget (a rate-limited fix once silently shipped the defect it
  existed to repair, 2026-07-13).
- Gemini 2.5 thinking is disabled via `thinkingBudget: 0` — thinking tokens count
  against `maxOutputTokens` and truncate JSON.
- Never put tight `.max()` character limits on prose schema fields — models can't
  count characters; good outputs fail validation. Generous ceilings only.
- Structured output = schema-in-prompt + salvage parse + one feedback retry on
  the pinned model. Works on every provider incl. small local models; do NOT
  use `generateObject`.
- Dialogue replies are chat `messages` (user/assistant roles) + a
  `stopSequences: ["\nDETECTIVE:"]` guard + `cleanReply()` — completion-style
  "NAME:" transcripts made models echo the whole exchange back.

## Deterministic prose validators (`lib/generate/validators.ts`)

LLM judges are soft checks; these are the hard floor, wired into
`withContentRetry` (one retry with the error as feedback):
- `ticViolations` — register discipline. Physical/document evidence, briefing,
  world prose, and character personality/bio are "plain" (no capsule idioms or
  stock exclamations at all); testimony/reveal are "voice" (each tic at most
  once). Born of a run where "by Jove, a spot of bother" was pasted into
  forensic reports.
- `coverageGaps` — positive coverage: names, places, times, and figures in a
  clue's gist must survive naturalization (the old check only caught ADDED
  content, so vague rewrites slipped through). The testimony speaker's own name
  is exempt at the call site — first-person quotes legitimately drop it.
- `interpretiveLanguage` / `stagingLanguage` — scene discipline: the apparent
  scene is a pure tableau (no "appearing to/perhaps/as if"), the method flavor
  mechanism-only. One targeted `concept-scene-fix` call repairs failures.
- Clue batches degrade per clue, not per batch: clean rewrites are kept, each
  failing clue gets one focused single-clue salvage call, and only then the
  gist ships (safe — gists are written player-ready).
- Briefing leak floor — 4-gram shingle overlap between the briefing and any
  card outside `BRIEFING_CARD_IDS` (scene/hook/forensic) fails validation; the
  briefing may never narrate undiscovered evidence.
- `accusationFraming` — the reveal narrative must never reference the reader's
  accusation ("your accusation", "the hand you now point") because it renders
  on every outcome; born of a reveal that told a CORRECT accuser they missed.
- Fair-play rule: no `dossier`+`freely` card may place the killer in the
  opportunity window (turn-zero spoiler) — enforced in `lib/solve/fairplay.ts`
  and property-tested.

## Commands

- `npm run dev` — dev server (port 3000)
- `npm test` — compiler/solver property suite (no LLM, no network)
- `npm run db:push` / `db:studio` — Drizzle + SQLite (file: `data/app.db`)
- `node scripts/auto-detective.mjs [mysteryId]` — end-to-end regression: plays a
  full game via the API against the dev server; must reach a full win
- `node scripts/eval-dialogue.mjs [--list | modelId …]` — compares candidate
  Groq models for the `dialogue` pin on a frozen interrogation fixture (tic
  spam, greeting dumps, invented lore); repinning stays a manual config edit
- `GET /api/health` — probes every configured provider

## Conventions

- TypeScript strict, named exports, Zod on every boundary (LLM output, API bodies).
- Prompt templates are pure functions in `prompts/`, one file per call family.
- Generation runs as a resumable checkpointed job (`lib/generate/job.ts`);
  progress events stream to the theater UI via SSE. A provider error pauses the
  run with its checkpoint and a stated reason; the player reruns the stage from
  `/api/mysteries/[id]/resume` (never silently swap models to keep going).
- UI: Tailwind + shadcn/ui, dual theme (brass-noir dark / daylight-paper light,
  toggle in the site header; tokens in `app/globals.css`, pre-paint script in
  `app/layout.tsx`). Serif via the `font-serif`/`prose-case` utilities for case
  prose; 14px (`text-sm`) is the floor for functional text — 12px only via
  `SectionLabel` eyebrows. Use semantic tokens (`primary`/`destructive`/
  `warning`), never raw Tailwind palette colors. Player-facing content must
  never include killer identity, secrets, or `isKiller`/motive fields.
