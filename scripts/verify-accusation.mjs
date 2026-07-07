// Deterministic endgame verification (zero LLM calls): simulates a player who
// has obtained every obtainable card, then exercises the REAL progress and
// accusation code paths through the HTTP API. Complements auto-detective.mjs,
// which additionally exercises the LLM conversation layer.
//
// Usage: node scripts/verify-accusation.mjs [mysteryId]

import Database from "better-sqlite3";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const sqlite = new Database(process.env.DATABASE_PATH ?? "./data/app.db");

const arg = process.argv[2];
const row = arg
  ? sqlite.prepare("SELECT id, title, graph FROM mysteries WHERE id = ?").get(arg)
  : sqlite.prepare("SELECT id, title, graph FROM mysteries WHERE status='ready' ORDER BY created_at DESC LIMIT 1").get();
if (!row) throw new Error("no ready mystery found");
const g = JSON.parse(row.graph);
const killerId = g.meta.killerId;
const innocents = g.characters.filter((c) => !c.isVictim && !c.isKiller);
console.log(`\n=== ENDGAME VERIFICATION on "${row.title}" ===\n`);

const api = async (path, init) => {
  const res = await fetch(`${BASE}${path}`, { headers: { "Content-Type": "application/json" }, ...init });
  const body = await res.json();
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(body).slice(0, 160)}`);
  return body;
};

const { id: sessionId } = await api("/api/sessions", { method: "POST", body: JSON.stringify({ mysteryId: row.id }) });

// Simulate full disclosure: every obtainable character-held card revealed.
const obtainable = g.cards.filter((c) => c.policy.type !== "never" && c.holder.type === "character");
const state = { pressure: {}, unlockedCardIds: obtainable.map((c) => c.id), playerNotes: "" };
sqlite
  .prepare("UPDATE sessions SET state = ? WHERE id = ?")
  .run(JSON.stringify(state), sessionId);
const insert = sqlite.prepare(
  "INSERT INTO revealed_facts (session_id, card_id, character_id, summary) VALUES (?, ?, ?, ?)",
);
for (const c of obtainable) insert.run(sessionId, c.id, c.holder.characterId, c.gist);

// 1. Progress must report conviction-ready through the real API.
const session = await api(`/api/sessions/${sessionId}`);
console.log(`progress: ${session.progress.exonerated}/${session.progress.suspects} cleared, convictionReady=${session.progress.convictionReady}`);

// 2. Wrong accusation on a fresh identical session must lose with an exoneration explanation.
const { id: s2 } = await api("/api/sessions", { method: "POST", body: JSON.stringify({ mysteryId: row.id }) });
sqlite.prepare("UPDATE sessions SET state = ? WHERE id = ?").run(JSON.stringify(state), s2);
const wrong = await api(`/api/sessions/${s2}/accuse`, {
  method: "POST",
  body: JSON.stringify({ accusedId: innocents[0].id, selectedCardIds: state.unlockedCardIds }),
});
console.log(`wrong accusation → ${wrong.outcome}: ${wrong.headline}`);

// 3. Right accusation with weak evidence must be a partial win.
const { id: s3 } = await api("/api/sessions", { method: "POST", body: JSON.stringify({ mysteryId: row.id }) });
sqlite.prepare("UPDATE sessions SET state = ? WHERE id = ?").run(JSON.stringify(state), s3);
const weak = await api(`/api/sessions/${s3}/accuse`, {
  method: "POST",
  body: JSON.stringify({ accusedId: killerId, selectedCardIds: [] }),
});
console.log(`weak accusation → ${weak.outcome}: missing ${weak.missingStepTexts.length} step(s)`);

// 4. Full-evidence accusation of the killer must be a complete win.
const verdict = await api(`/api/sessions/${sessionId}/accuse`, {
  method: "POST",
  body: JSON.stringify({ accusedId: killerId, selectedCardIds: state.unlockedCardIds, reasoning: "The chain holds." }),
});
console.log(`full accusation → ${verdict.outcome}: ${verdict.headline}`);

const assertions = [
  [session.progress.convictionReady === true, "full information reaches conviction-ready"],
  [session.progress.exonerated === innocents.length, `all ${innocents.length} innocents cleared`],
  [wrong.outcome === "loss", "wrong accusation loses"],
  [wrong.detail.length > 20, "loss explains the missed exoneration"],
  [weak.outcome === "partial", "right name without evidence is only partial"],
  [weak.missingStepTexts.length > 0, "partial verdict names the missing steps"],
  [verdict.outcome === "win", "cited full evidence wins"],
  [verdict.reveal.length > 300, "reveal narrative present"],
];
let failed = 0;
for (const [ok, label] of assertions) {
  console.log(`${ok ? "PASS" : "FAIL"}: ${label}`);
  if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
