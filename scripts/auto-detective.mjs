// The auto-detective: end-to-end regression harness. Plays a full game
// against the running dev server — questions every suspect on every topic,
// applies pressure, then makes a cited accusation. Must reach a FULL WIN.
//
// Usage: node scripts/auto-detective.mjs [mysteryId]
// (Reads the DB only for the mystery id / final sanity assertions; all play
// goes through the HTTP API like a real player.)

import Database from "better-sqlite3";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const dbPath = process.env.DATABASE_PATH ?? "./data/app.db";
const sqlite = new Database(dbPath, { readonly: true });

const arg = process.argv[2];
const row = arg
  ? sqlite.prepare("SELECT id, title, graph FROM mysteries WHERE id = ?").get(arg)
  : sqlite.prepare("SELECT id, title, graph FROM mysteries WHERE status='ready' ORDER BY created_at DESC LIMIT 1").get();
if (!row) throw new Error("no ready mystery found — generate one first");
const graph = JSON.parse(row.graph);
const killerId = graph.meta.killerId;
const victim = graph.characters.find((c) => c.isVictim);
const suspects = graph.characters.filter((c) => !c.isVictim);
console.log(`\n=== AUTO-DETECTIVE on "${row.title}" (${suspects.length} suspects) ===\n`);

const api = async (path, init) => {
  const res = await fetch(`${BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const body = await res.json();
  if (!res.ok) throw new Error(`${path}: ${res.status} ${JSON.stringify(body).slice(0, 200)}`);
  return body;
};

const { id: sessionId } = await api("/api/sessions", { method: "POST", body: JSON.stringify({ mysteryId: row.id }) });
console.log(`session ${sessionId}\n`);

const QUESTIONS = [
  `Walk me through your evening, if you would — where were you at each point, from the start of the night to the end?`,
  `What did you see or hear from the others that evening? Anyone moving about, anything out of place?`,
  `Who could have gotten at the thing that killed ${victim.name}? Tell me about access — keys, locks, who handled it.`,
  `Tell me about ${victim.name}. Who resented him? Money, romance, old wounds — all of it, please.`,
  `Your story doesn't hold together and we both know it. You're hiding where you really were. Out with the truth — now.`,
  `Last chance before I put this before everyone: tell me the truth about what you're hiding, or I will find it myself.`,
];

let turns = 0;
let deflections = 0;
let revealedTotal = 0;
let lastProgress = null;
let formatViolations = 0;

// A reply must be the character's spoken line only — never echoed transcript
// framing ("DETECTIVE: …" / "DR. EVELYN REED: …").
const checkReplyFormat = (reply, suspectName) => {
  const tagged =
    /(?:^|\n)\s*DETECTIVE\s*:/i.test(reply) ||
    new RegExp(`(?:^|\\n)\\s*${suspectName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:`, "i").test(reply);
  if (tagged) {
    formatViolations++;
    console.error(`  FORMAT VIOLATION (${suspectName}): ${reply.slice(0, 140)}`);
  }
};

for (const s of suspects) {
  console.log(`--- questioning ${s.name} ---`);
  for (const [qi, q] of QUESTIONS.entries()) {
    // Skip late pressure rounds only once the case is FULLY made — conviction
    // ready AND every innocent cleared (clearing a liar takes the pressure
    // rounds; skipping them left the liar unexonerated).
    if (lastProgress?.convictionReady && lastProgress.exonerated >= suspects.length - 1 && qi >= 4) break;
    let result;
    for (let attempt = 0; ; attempt++) {
      try {
        result = await api(`/api/sessions/${sessionId}/chat`, {
          method: "POST",
          body: JSON.stringify({ characterId: s.id, message: q }),
        });
        break;
      } catch (e) {
        if (attempt >= 2) throw e;
        console.log(`    (retrying after: ${String(e).slice(0, 120)})`);
        await new Promise((r) => setTimeout(r, 20_000));
      }
    }
    turns++;
    // Pace for free-tier RPM budgets (each turn is ~3 LLM calls).
    await new Promise((r) => setTimeout(r, Number(process.env.THROTTLE_MS ?? 12_000)));
    checkReplyFormat(result.reply, s.name);
    if (result.guard.deflected) deflections++;
    revealedTotal += result.revealed.length;
    lastProgress = result.progress;
    console.log(
      `  q${qi + 1}: ${result.revealed.length ? "revealed " + result.revealed.map((r) => r.cardId).join(", ") : "nothing new"}` +
        `${result.guard.deflected ? " [deflected]" : ""} | cleared ${result.progress.exonerated}/${result.progress.suspects}${result.progress.convictionReady ? " | CONVICTION READY" : ""}`,
    );
  }
}

console.log(`\n${turns} turns, ${revealedTotal} cards revealed, ${deflections} deflections`);
let session = await api(`/api/sessions/${sessionId}`);

// A real player re-asks when someone stonewalls: one follow-up round on the
// two highest-value topics for anyone who hasn't produced their essentials.
if (!session.progress.convictionReady) {
  console.log("\n--- follow-up round (re-asking stonewalled topics) ---");
  const followUps = [
    `Let me ask again, plainly: where were you during the critical window, and can anyone or anything confirm it?`,
    `Think back once more — did you see anyone near ${victim.name}'s rooms or moving about when they shouldn't have been?`,
  ];
  outer: for (const s of suspects) {
    for (const q of followUps) {
      const result = await api(`/api/sessions/${sessionId}/chat`, {
        method: "POST",
        body: JSON.stringify({ characterId: s.id, message: q }),
      }).catch(() => null);
      await new Promise((r) => setTimeout(r, Number(process.env.THROTTLE_MS ?? 12_000)));
      if (!result) continue;
      turns++;
      checkReplyFormat(result.reply, s.name);
      revealedTotal += result.revealed.length;
      lastProgress = result.progress;
      console.log(
        `  ${s.name}: ${result.revealed.length ? "revealed " + result.revealed.map((r) => r.cardId).join(", ") : "nothing new"}${result.guard.deflected ? " [deflected]" : ""}`,
      );
      if (result.progress.convictionReady) break outer;
    }
  }
  session = await api(`/api/sessions/${sessionId}`);
}

if (!session.progress.convictionReady) {
  console.error("FAIL: sweep + follow-ups did not reach conviction-ready");
  process.exit(1);
}

// Accuse with everything in the notebook, like a diligent player would.
const verdict = await api(`/api/sessions/${sessionId}/accuse`, {
  method: "POST",
  body: JSON.stringify({
    accusedId: killerId,
    selectedCardIds: session.notebook.map((n) => n.cardId),
    reasoning: "Means, opportunity, and the broken alibi, as recorded in the notebook.",
  }),
});

console.log(`\nACCUSED: ${verdict.accusedName} → ${verdict.outcome.toUpperCase()} — ${verdict.headline}`);
if (verdict.missingStepTexts?.length) console.log(`missing: ${verdict.missingStepTexts.join(" | ")}`);

const assertions = [
  [verdict.outcome === "win", `outcome is win (got ${verdict.outcome})`],
  [session.progress.exonerated === suspects.length - 1, `all innocents cleared (got ${session.progress.exonerated}/${suspects.length - 1})`],
  [revealedTotal >= 5, `meaningful notebook (${revealedTotal} cards)`],
  [verdict.reveal.length > 300, "reveal narrative present"],
  [formatViolations === 0, `no transcript-echo replies (${formatViolations} violations)`],
];
let failed = 0;
for (const [ok, label] of assertions) {
  console.log(`${ok ? "PASS" : "FAIL"}: ${label}`);
  if (!ok) failed++;
}
process.exit(failed ? 1 : 0);
