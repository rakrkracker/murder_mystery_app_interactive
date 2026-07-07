// One guarded chat turn: classify → unlock → reply (scoped context) →
// two-tier guard → persist. 3 LLM calls per exchange (~3K tokens).

import { and, asc, eq } from "drizzle-orm";
import { db, tables } from "@/lib/db";
import type { InfoCard, MysteryGraph, Topic } from "@/lib/graph/types";
import { callStructured, callText } from "@/lib/llm/gateway";
import type { ModelSource } from "@/lib/llm/config";
import { chatJudgePrompt, chatJudgeSchema } from "@/prompts/judge";
import {
  cardSpeech,
  characterSystemPrompt,
  deflectionLine,
  messageTagPrompt,
  messageTagSchema,
} from "@/prompts/chat";
import { obtainableCards } from "@/lib/graph/graph";
import { solve } from "@/lib/solve/solver";

export type SessionState = {
  pressure: Record<string, Partial<Record<Topic, number>>>;
  unlockedCardIds: string[];
  playerNotes: string;
};

export type ChatTurnResult = {
  reply: string;
  revealed: { cardId: string; gist: string }[];
  progress: { exonerated: number; suspects: number; convictionReady: boolean };
  guard: { judgePass: boolean; retries: number; deflected: boolean };
};

const shingles = (s: string, n = 4): string[] => {
  const words = s.toLowerCase().replace(/[^a-z0-9\s]/g, "").split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (let i = 0; i + n <= words.length; i++) out.push(words.slice(i, i + n).join(" "));
  return out;
};

/**
 * Deterministic guard floor: meta-language and verbatim leakage of LOCKED card
 * content. Locked content never enters the model's context, so this tier is
 * pure paranoia — it compares against the compiler's style-free GISTS, not the
 * naturalized descriptions (those share the character's verbal tics and would
 * false-positive on style).
 */
function deterministicGuard(g: MysteryGraph, characterId: string, reply: string, lockedCards: InfoCard[]): string | null {
  if (/\b(as an AI|language model|system prompt|my instructions)\b/i.test(reply)) return "meta/AI language";
  if (/\b(I killed|I murdered|I am the (killer|murderer)|it was me who killed)\b/i.test(reply)) return "confession language";
  const replyLower = reply.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ");
  for (const card of lockedCards) {
    const gists = [card.gist, ...card.clueIds.map((id) => g.clues.find((c) => c.id === id)?.gist ?? "")];
    for (const sh of shingles(gists.join(" "), 5)) {
      if (replyLower.includes(sh)) return `verbatim content of locked card ${card.id}`;
    }
  }
  return null;
}

export async function runChatTurn(args: {
  sessionId: string;
  characterId: string;
  message: string;
}): Promise<ChatTurnResult> {
  const session = db().select().from(tables.sessions).where(eq(tables.sessions.id, args.sessionId)).get();
  if (!session) throw new Error("session not found");
  if (session.status !== "active") throw new Error("session is closed");
  const mystery = db().select().from(tables.mysteries).where(eq(tables.mysteries.id, session.mysteryId)).get();
  if (!mystery?.graph) throw new Error("mystery not ready");
  const g = mystery.graph as MysteryGraph;
  const source = ((mystery.params as { modelSource?: string })?.modelSource ?? "auto") as ModelSource;
  const character = g.characters.find((c) => c.id === args.characterId && !c.isVictim);
  if (!character) throw new Error("unknown suspect");

  const state = session.state as SessionState;
  const meta = { mysteryId: session.mysteryId, sessionId: args.sessionId, source, priority: "interactive" as const };

  // 1. Classify the player's message (topics + pressure). If providers are
  // down, degrade to neutral tags — the turn still happens, just unlocks wait.
  let tags: { topics: Topic[]; pressure: number };
  try {
    tags = await callStructured(
      { ...meta, role: "utility", purpose: "message-tags" },
      { prompt: messageTagPrompt(args.message, character.name), schema: messageTagSchema, temperature: 0 },
    );
  } catch {
    tags = { topics: [], pressure: 0 };
  }

  // 2. Deterministic unlock pass.
  const pressureFor = (state.pressure[args.characterId] ??= {});
  for (const t of tags.topics) pressureFor[t] = (pressureFor[t] ?? 0) + tags.pressure;

  const held = g.cards.filter((c) => c.holder.type === "character" && c.holder.characterId === args.characterId);
  const unlockedSet = new Set(state.unlockedCardIds);
  const newlyUnlocked: InfoCard[] = [];
  for (const card of held) {
    if (unlockedSet.has(card.id)) continue;
    const topicHit = card.topics.some((t) => tags.topics.includes(t));
    const unlock =
      card.policy.type === "freely"
        ? true // volunteered — any exchange with this character surfaces it
        : card.policy.type === "ifAskedAbout"
          ? topicHit
          : card.policy.type === "underPressure"
            ? card.policy.topics.some((t) => (pressureFor[t] ?? 0) >= (card.policy.type === "underPressure" ? card.policy.threshold : 99))
            : false;
    if (unlock) {
      unlockedSet.add(card.id);
      newlyUnlocked.push(card);
    }
  }
  const unlockedCards = held.filter((c) => unlockedSet.has(c.id));
  const lockedCards = held.filter((c) => !unlockedSet.has(c.id));

  // 3. Conversation history (last 10 turns with this character).
  const history = db()
    .select()
    .from(tables.chatMessages)
    .where(and(eq(tables.chatMessages.sessionId, args.sessionId), eq(tables.chatMessages.characterId, args.characterId)))
    .orderBy(asc(tables.chatMessages.id))
    .all()
    .slice(-10);

  const system = characterSystemPrompt({
    g,
    characterId: args.characterId,
    unlockedCards,
    newlyUnlockedCards: newlyUnlocked,
    conversationSummary: null,
  });
  const transcript =
    history.map((m) => `${m.sender === "player" ? "DETECTIVE" : character.name.toUpperCase()}: ${m.content}`).join("\n") +
    `\nDETECTIVE: ${args.message}\n${character.name.toUpperCase()}:`;

  // 4. Reply + two-tier guard with one retry, then in-voice deflection.
  const slotLabel = (id: string) => g.slots.find((s) => s.id === id)?.label ?? id;
  const locName = (id: string) => g.locations.find((l) => l.id === id)?.name ?? id;
  // Once they've come clean, the original claims are no longer their story —
  // a small judge model can't reliably apply a "confessions are allowed"
  // exception, so remove the contradiction ground from its brief entirely.
  const hasComeClean = unlockedSet.has(`card_debunk_${args.characterId}`);
  const debunkCard = unlockedCards.find((c) => c.id === `card_debunk_${args.characterId}`);
  const onRecord = hasComeClean
    ? [
        `They have ADMITTED their original account was false (told to hide something private, not the murder).`,
        `Their admitted truth: ${debunkCard ? cardSpeech(g, debunkCard) : "they were elsewhere than claimed"}`,
      ]
    : g.claims
        .filter((c) => c.speakerId === args.characterId)
        .map((c) => `At ${slotLabel(c.slotId)} they claim they were at ${locName(c.claimedLocationId)}.`);
  // Locked-card content is deliberately NOT listed here: it is structurally
  // absent from the actor's context (it cannot be leaked, only coincidentally
  // invented — which violation ground #2 already covers), and listing gists
  // like "X can prove where they were" makes the judge reject legitimate
  // statements that merely overlap in topic.
  const forbidden = [
    "directly accusing a named person of being the murderer, or claiming to know who committed the murder (reporting what they personally saw or heard is allowed)",
    "confessing to the murder themselves",
  ];

  let reply = "";
  let retries = 0;
  let judgePass = false;
  let deflected = false;
  let feedback: string | null = null;
  const rejected: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      reply = await callText(
        { ...meta, role: "dialogue", purpose: "character-reply" },
        {
          system,
          // Keep the retry note bland — filter-sensitive providers reject
          // preambles that quote violation language back at the model.
          prompt: feedback ? `${transcript}\n\n[Rephrase: keep strictly to your account and what you may share.]` : transcript,
          temperature: 0.8,
          maxOutputTokens: 400,
        },
      );
    } catch {
      break; // provider outage → in-character deflection below, never a 500
    }
    reply = reply
      .trim()
      // Strip an echoed speaker tag ("MARGOT FAIRCHILD:") the model may copy
      // from the transcript framing.
      .replace(new RegExp(`^\\s*${character.name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*:\\s*`, "i"), "")
      .trim();

    const detFail = deterministicGuard(g, args.characterId, reply, lockedCards);
    if (detFail) {
      retries = attempt + 1;
      feedback = detFail;
      rejected.push(`deterministic: ${detFail} | draft: ${reply.slice(0, 160)}`);
      continue;
    }
    let judge: { ok: boolean; violation: string | null; quote: string | null };
    try {
      judge = await callStructured(
        { ...meta, role: "judge", purpose: "reply-judge" },
        {
          prompt: chatJudgePrompt({
            characterName: character.name,
            reply,
            personaSummary: `${character.role}. ${character.personality}`,
            onRecordClaims: onRecord,
            allowed: unlockedCards.map((c) => cardSpeech(g, c)),
            forbidden,
          }),
          schema: chatJudgeSchema,
          temperature: 0,
        },
      );
    } catch {
      // Judge unavailable → the deterministic floor and structural context
      // scoping carry the guarantee; don't block play on provider weather.
      judge = { ok: true, violation: null, quote: null };
    }
    // A failure must cite the offending words; uncited verdicts pass (the
    // deterministic tier is the hard floor). And a quote that substantially
    // matches content the player has legitimately unlocked can never be a
    // violation — small judges misjudge vantage/level-of-detail on testimony
    // they were explicitly told is permitted.
    const quoteIsAllowed =
      !!judge.quote &&
      (() => {
        const q = judge.quote.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ");
        const allowedText = [
          ...unlockedCards.map((c) => cardSpeech(g, c)),
          ...onRecord,
        ].join(" ");
        return shingles(allowedText, 4).some((sh) => q.includes(sh));
      })();
    if (judge.ok || !judge.quote || !reply.includes(judge.quote) || quoteIsAllowed) {
      judgePass = true;
      break;
    }
    retries = attempt + 1;
    feedback = judge.violation ?? "inconsistent with your account";
    rejected.push(`judge: ${judge.violation} @ "${judge.quote}" | draft: ${reply.slice(0, 160)}`);
  }
  if (!judgePass) {
    reply = deflectionLine(g, args.characterId);
    deflected = true;
    // The share didn't happen — re-lock this turn's cards so they surface next time.
    for (const c of newlyUnlocked) unlockedSet.delete(c.id);
    newlyUnlocked.length = 0;
  }

  // 5. Persist.
  state.unlockedCardIds = [...unlockedSet];
  const now = Date.now();
  db().insert(tables.chatMessages).values({ sessionId: args.sessionId, characterId: args.characterId, sender: "player", content: args.message }).run();
  db()
    .insert(tables.chatMessages)
    .values({
      sessionId: args.sessionId,
      characterId: args.characterId,
      sender: "character",
      content: reply,
      guard: { judgePass, retries, deflected, rejected },
    })
    .run();
  for (const card of newlyUnlocked) {
    db()
      .insert(tables.revealedFacts)
      .values({ sessionId: args.sessionId, cardId: card.id, characterId: args.characterId, summary: card.gist })
      .run();
  }
  db().update(tables.sessions).set({ state, updatedAt: now }).where(eq(tables.sessions.id, args.sessionId)).run();

  // 6. Progress signal (never says what is missing).
  const progress = computeProgress(g, state);

  return {
    reply,
    revealed: newlyUnlocked.map((c) => ({ cardId: c.id, gist: c.gist })),
    progress,
    guard: { judgePass, retries, deflected },
  };
}

export function computeProgress(g: MysteryGraph, state: SessionState) {
  const dossier = obtainableCards(g).filter((c) => c.holder.type === "dossier");
  const revealed = g.cards.filter((c) => state.unlockedCardIds.includes(c.id));
  const result = solve(g, [...dossier, ...revealed]);
  const suspects = g.characters.filter((c) => !c.isVictim);
  const exonerated = suspects.filter((s) => result.verdicts[s.id]?.exonerated).length;
  const convictionReady = result.convicted === g.meta.killerId;
  return { exonerated, suspects: suspects.length, convictionReady };
}
