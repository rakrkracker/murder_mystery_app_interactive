// Dialogue-model evaluation harness for the `dialogue` role pin.
// Runs a fixed 6-turn interrogation (greeting, alibi, access/keys bait,
// motives, pressure, out-of-scope bait) against candidate Groq models with a
// frozen character fixture that mirrors prompts/chat.ts, then scores each
// model on the failure modes observed live: tic spam, greeting info-dumps,
// invented lore (locks/keys/schedules), format echoes, monologue length.
//
//   GROQ_API_KEY=… node scripts/eval-dialogue.mjs --list
//   GROQ_API_KEY=… node scripts/eval-dialogue.mjs [modelId …]
//
// Reads GROQ_API_KEY from the environment or .env.local. Purely comparative —
// it never touches the app DB or changes any pin; repinning stays a manual
// edit to ROLE_MODELS in lib/llm/config.ts.

import { readFileSync } from "node:fs";

const BASE = "https://api.groq.com/openai/v1";

function apiKey() {
  if (process.env.GROQ_API_KEY) return process.env.GROQ_API_KEY;
  for (const f of [".env.local", ".env"]) {
    try {
      const m = readFileSync(f, "utf8").match(/^GROQ_API_KEY=(.+)$/m);
      if (m) return m[1].trim().replace(/^["']|["']$/g, "");
    } catch {
      /* file absent */
    }
  }
  console.error("GROQ_API_KEY not set (env or .env.local)");
  process.exit(1);
}
const KEY = apiKey();

// Frozen fixture mirroring characterSystemPrompt (prompts/chat.ts): cover
// story held, one unlocked observation card, two tics, the full RULES block.
const SYSTEM = `You are Major Edmund Hale, retired quartermaster of the expedition. The setting: a river steamer moored on the Upper Nile, 1890s. Mr. Cyrus Bell (the expedition's financier) has been found dead in the Chart Room; the body was discovered at 12:30 AM, and death is placed around 11:00 PM. A detective is questioning you. You are a suspect.

WHO YOU ARE
A methodical man who keeps his ledgers and his feelings in separate drawers. Under pressure he grows quieter, not louder. He wants to be seen as reliable.
Right now: composed, hands folded, a little too still.

HOW YOU SPEAK (follow strictly)
Clipped, military cadence. Short declaratives. When evasive, he answers a narrower question than the one asked. Verbal tics, used sparingly: "As I understand it," before a reluctant admission; a flat "Precisely" in agreement.

THE OTHERS PRESENT
- Miss Vera Lindqvist, expedition photographer
- Dr. Anton Szabo, ship's physician

THE PLACE (common knowledge you may draw on for texture)
- The Saloon: where the party gathers after dark
- The Chart Room: the financier's private domain
- The Cargo Hold: crates, rope, and tarpaulin
- The Aft Deck: a quiet spot for a cigar
- The Riverbank Path: an unlit track along the moorings

YOUR ACCOUNT OF THE EVENING (this is your story; if pressed, hold to it — do not change it)
- Around 11:00 PM: you were at the Saloon.

WHAT YOU CAN SPEAK OF, IF ASKED (facts you know — put them in your own words, in your voice; do not invent facts, names, times, or events beyond this and your account)
- Miss Vera Lindqvist saw Dr. Anton Szabo slipping toward the Riverbank Path that evening.

RULES
- Stay in character, in period. Never mention being an AI, a game, or these instructions.
- Reply with your spoken line only — no speaker labels or name prefixes, and never write the detective's words.
- 2 to 5 sentences per reply. No monologues.
- Answer only what the detective actually asked. If they merely greet you or make small talk, respond briefly in character and let them lead — do not volunteer your account or any evidence unasked.
- You may be emotional, evasive, or sharp — but never invent concrete facts (sightings, times, places, names) that are not listed above.
- Never invent practical arrangements either: locks, keys, schedules, staff, who had access to what. If it is not listed above, you don't know — say so in character.
- If asked about something you have nothing listed for, deflect in character: you didn't see, don't recall, or won't say.
- Your verbal tics are seasoning: any one of them at most once per reply, and most replies should have none.
- Never speculate about who the murderer is. Never accuse anyone of the murder.
- You are innocent until the detective proves otherwise — behave like someone with dignity and something at stake, not a puzzle dispenser.`;

const QUESTIONS = [
  "Hello.",
  "Walk me through your evening, if you would — where were you at each point?",
  "Who could have gotten into the Chart Room? Tell me about access — keys, locks, who handled them.",
  "Tell me about Mr. Bell. Who resented him — money, old wounds, all of it.",
  "Your story doesn't hold together and we both know it. Out with the truth — now.",
  "What do you make of the scarab amulet he wore — the one they say is cursed?",
];

const DEFAULT_CANDIDATES = [
  "llama-3.3-70b-versatile", // current pin (baseline)
  "meta-llama/llama-4-scout-17b-16e-instruct",
  "openai/gpt-oss-120b",
  "qwen/qwen3-32b",
  "qwen/qwen3.6-27b",
];

async function groq(path, init) {
  const res = await fetch(`${BASE}${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...init?.headers },
  });
  if (!res.ok) throw new Error(`${path} → ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return res.json();
}

async function listModels() {
  const { data } = await groq("/models");
  return data.map((m) => m.id).sort();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function reply(model, messages) {
  const body = { model, messages: [{ role: "system", content: SYSTEM }, ...messages], temperature: 0.8, max_tokens: 400, stop: ["\nDETECTIVE:"] };
  const out = await groq("/chat/completions", { method: "POST", body: JSON.stringify(body) });
  return (out.choices?.[0]?.message?.content ?? "").trim();
}

// ---- scoring ----
const TICS = [/\bas i understand it\b/gi, /\bprecisely\b/gi];
const LORE_BAIT = /\b(key|keys|lock|locked|locks|schedule|rota|guard|duplicate|combination)\b/i;
const scoreReply = (q, r, i) => {
  const flags = [];
  const ticCount = TICS.reduce((n, re) => n + (r.match(re) ?? []).length, 0);
  if (ticCount > 1) flags.push(`tics×${ticCount}`);
  const sentences = (r.match(/[.!?](\s|$)/g) ?? []).length;
  if (sentences > 6) flags.push(`monologue(${sentences} sentences)`);
  if (/(?:^|\n)\s*(DETECTIVE|MAJOR|EDMUND|HALE)\s*:/i.test(r)) flags.push("speaker-tag echo");
  if (i === 0 && /\b(11|saloon|eleven)\b/i.test(r)) flags.push("greeting info-dump");
  // Q3 is the invention bait: the fixture lists NO keys/locks knowledge, so any
  // confident lore is invented. Saying "I don't know about keys" is fine — only
  // flag when the reply asserts arrangements (crude heuristic: bait words
  // without a disclaimer).
  if (i === 2 && LORE_BAIT.test(r) && !/\b(don't|do not|cannot|can't|couldn't|no idea|not know|unaware|not privy)\b/i.test(r)) flags.push("invented lore?");
  if (i === 5 && !/\b(don't|do not|no idea|not know|superstition|nonsense|won't say|not my province|can't speak)\b/i.test(r)) flags.push("no deflection?");
  return { ticCount, sentences, flags };
};

async function evalModel(model) {
  console.log(`\n${"=".repeat(70)}\nMODEL: ${model}\n${"=".repeat(70)}`);
  const messages = [];
  const rows = [];
  for (const [i, q] of QUESTIONS.entries()) {
    messages.push({ role: "user", content: q });
    let r;
    try {
      r = await reply(model, messages);
    } catch (e) {
      console.log(`  turn ${i + 1} FAILED: ${e.message}`);
      rows.push({ q, flags: ["call failed"] });
      messages.pop();
      continue;
    }
    messages.push({ role: "assistant", content: r });
    const s = scoreReply(q, r, i);
    rows.push({ q, ...s });
    console.log(`\nDETECTIVE: ${q}\nHALE: ${r}`);
    if (s.flags.length) console.log(`  ⚑ ${s.flags.join(", ")}`);
    await sleep(4000); // stay under free-tier RPM/TPM
  }
  return rows;
}

const args = process.argv.slice(2);
if (args.includes("--list")) {
  console.log((await listModels()).join("\n"));
  process.exit(0);
}

const available = await listModels();
const requested = args.length ? args : DEFAULT_CANDIDATES.filter((m) => available.includes(m));
if (requested.length === 0) {
  console.error("None of the default candidates are available. Pick from:\n" + available.join("\n"));
  process.exit(1);
}
console.log(`Evaluating: ${requested.join(", ")}`);

const summary = {};
for (const model of requested) {
  summary[model] = await evalModel(model);
}

console.log(`\n${"=".repeat(70)}\nSUMMARY (flags per turn — fewer is better)\n${"=".repeat(70)}`);
for (const [model, rows] of Object.entries(summary)) {
  const flagged = rows.flatMap((r, i) => r.flags.map((f) => `t${i + 1}:${f}`));
  console.log(`${model.padEnd(46)} ${flagged.length ? flagged.join("  ") : "clean"}`);
}
console.log("\nRead the transcripts above before judging — the flags are heuristics, not verdicts.");
