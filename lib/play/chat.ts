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
import { shingles } from "@/lib/text";
import { coverageGaps } from "@/lib/generate/validators";

export type SessionState = {
  pressure: Record<string, Partial<Record<Topic, number>>>;
  /**
   * Highest single-message pressure seen per character/topic. `underPressure`
   * cards with `challenge` need one genuine pressure-2 event on a relevant
   * topic — accumulated mild doubt alone never cracks anyone open.
   * Absent on sessions from before this field existed.
   */
  challenges?: Record<string, Partial<Record<Topic, number>>>;
  /** Cards the character is WILLING to share (they entered the model's context). */
  unlockedCardIds: string[];
  /**
   * Atoms (per-clue units of a card) the character has actually SPOKEN —
   * only these reach the notebook/timeline, and a card counts for
   * progress/accusations only when all its atoms are spoken. Absent on
   * sessions from before per-atom tracking (grandfathered as all-spoken).
   */
  spokenAtomIds?: string[];
  playerNotes: string;
};

export type ChatTurnResult = {
  reply: string;
  revealed: { cardId: string; gist: string }[];
  progress: { exonerated: number; suspects: number; convictionReady: boolean };
  guard: { judgePass: boolean; retries: number; deflected: boolean };
};

// ---------- atoms: the unit of what a character can actually say ----------

export type Atom = {
  id: string;
  cardId: string;
  /** Fact text handed to the dialogue model (clue gist — style-free). */
  speech: string;
  /** Player-ready notebook line recorded once the atom is spoken. */
  notebook: string;
};

/**
 * A card's atoms: one per clue, or the card itself when it carries no clues
 * (account cards). Single-clue cards keep the card's authored gist as the
 * notebook line; multi-clue cards record each clue separately so the notebook
 * never shows more than the conversation delivered.
 */
export function cardAtoms(g: MysteryGraph, card: InfoCard): Atom[] {
  if (card.clueIds.length === 0) {
    return [{ id: `atom_${card.id}`, cardId: card.id, speech: card.gist, notebook: card.gist }];
  }
  const single = card.clueIds.length === 1;
  return card.clueIds.map((clueId) => {
    const clue = g.clues.find((c) => c.id === clueId)!;
    return { id: `atom_${clueId}`, cardId: card.id, speech: clue.gist, notebook: single ? card.gist : clue.gist };
  });
}

/** Spoken atoms, grandfathering pre-tracking sessions as fully spoken. */
export function spokenAtomIdsOf(g: MysteryGraph, state: SessionState): string[] {
  if (state.spokenAtomIds) return state.spokenAtomIds;
  return state.unlockedCardIds.flatMap((id) => {
    const card = g.cards.find((c) => c.id === id);
    return card ? cardAtoms(g, card).map((a) => a.id) : [];
  });
}

/** Cards whose every atom has been spoken — the set that counts for progress, timeline, and accusations. */
export function completedCardIds(g: MysteryGraph, state: SessionState): string[] {
  const spoken = new Set(spokenAtomIdsOf(g, state));
  return state.unlockedCardIds.filter((id) => {
    const card = g.cards.find((c) => c.id === id);
    return !!card && cardAtoms(g, card).every((a) => spoken.has(a.id));
  });
}

/**
 * The unlock decision for one card against one classified message. Pure —
 * exported for tests. Gated policies match on their OWN topics, not the
 * card's broader topic tags: a card tagged [weapon, observations] but gated
 * ifAskedAbout ["weapon"] must not unlock on an observations question.
 */
export function unlockDecision(args: {
  card: InfoCard;
  topics: Topic[];
  pressureFor: Partial<Record<Topic, number>>;
  challengeFor: Partial<Record<Topic, number>>;
  subjectOk: boolean;
}): boolean {
  const { card, topics, pressureFor, challengeFor, subjectOk } = args;
  const topicHit = card.topics.some((t) => topics.includes(t));
  switch (card.policy.type) {
    case "freely":
      // Offered readily — but only when the question actually touches the card ("hello" earns nothing).
      return topicHit;
    case "ifAskedAbout":
      return card.policy.topics.some((t) => topics.includes(t)) && subjectOk;
    case "underPressure": {
      const threshold = card.policy.threshold;
      const met = card.policy.topics.some((t) => (pressureFor[t] ?? 0) >= threshold);
      const challenged = !card.policy.challenge || card.policy.topics.some((t) => (challengeFor[t] ?? 0) >= 2);
      return met && challenged && subjectOk;
    }
    default:
      return false;
  }
}

/** Generic scaffold vocabulary that never counts as an atom's substance. */
const ATOM_SCAFFOLD = new Set([
  "proof", "proves", "admits", "admitted", "confesses", "confessed", "explains", "explained",
  "claims", "claimed", "says", "said", "really", "truth", "evening", "hiding", "hidden",
  "something", "personal", "private", "reason", "resent", "resented", "wanted", "might",
  "would", "could", "about", "around", "until", "under", "being", "because", "secret",
  "secrets", "secretly", "noticed", "someone", "there", "their", "these", "those", "where",
]);

/**
 * Did the reply actually deliver this atom? Concrete anchors (other people's
 * names, places, slot times, figures) must all appear — reusing the
 * naturalization coverage check — and at least one substantive content word
 * must survive (prefix-matched, so "engaged" credits "engagement").
 */
export function atomCovered(g: MysteryGraph, atom: Atom, reply: string, speakerId: string): boolean {
  const speaker = g.characters.find((c) => c.id === speakerId)!;
  // Account atoms: on record once any claimed location is actually named.
  const card = g.cards.find((c) => c.id === atom.cardId)!;
  if (card.clueIds.length === 0 && card.claimIds.length > 0) {
    const replyLower = reply.toLowerCase();
    return g.claims
      .filter((cl) => card.claimIds.includes(cl.id))
      .some((cl) => {
        const loc = g.locations.find((l) => l.id === cl.claimedLocationId);
        return !!loc && replyLower.includes(loc.name.toLowerCase());
      });
  }
  const otherNames = g.characters.filter((c) => c.id !== speakerId).map((c) => c.name);
  const gaps = coverageGaps({
    gist: atom.speech,
    description: reply,
    characterNames: otherNames,
    strictEntities: [...g.locations.map((l) => l.name), ...g.slots.map((s) => s.label), ...g.items.map((i) => i.name)],
  });
  if (gaps) return false;
  const replyLower = reply.toLowerCase();
  const speakerTokens = new Set(speaker.name.toLowerCase().split(/[^a-z']+/));
  const substantive = [...new Set(atom.speech.toLowerCase().split(/[^a-z']+/))].filter(
    (w) => w.length >= 5 && !ATOM_SCAFFOLD.has(w) && !speakerTokens.has(w),
  );
  return substantive.length === 0 || substantive.some((w) => replyLower.includes(w.slice(0, 5)));
}

/**
 * Strip transcript framing a model may echo into its reply: leading/embedded
 * speaker tags ("DR. EVELYN REED:") and re-invented detective turns. Exported
 * for tests and the auto-detective regression.
 */
export function cleanReply(raw: string, characterName: string): string {
  let reply = raw.trim();
  const esc = characterName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Keep only what follows the LAST "NAME:" tag (handles a full echoed
  // "DETECTIVE: … NAME: …" transcript in one pass).
  const nameTag = new RegExp(`${esc}\\s*:\\s*`, "gi");
  let afterTag = -1;
  for (let m = nameTag.exec(reply); m; m = nameTag.exec(reply)) afterTag = m.index + m[0].length;
  if (afterTag >= 0) reply = reply.slice(afterTag);
  // Cut anything from a detective turn the model invented after its line.
  const det = reply.search(/(?:^|\n)\s*DETECTIVE\s*:/i);
  if (det > 0) reply = reply.slice(0, det);
  else if (det === 0) reply = reply.replace(/^\s*DETECTIVE\s*:[^\n]*\n?/i, "");
  return reply.trim();
}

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

  // 1. Classify the player's message (topics + pressure + subject). A provider
  // failure fails the whole turn (surfaced to the player as retryable) — a
  // silently unlock-less turn reads as the suspect ignoring the question.
  const castNames = g.characters.filter((c) => !c.isVictim && c.id !== args.characterId).map((c) => c.name);
  const tags = await callStructured(
    { ...meta, role: "utility", purpose: "message-tags" },
    { prompt: messageTagPrompt(args.message, character.name, castNames), schema: messageTagSchema, temperature: 0 },
  );
  // Map subject names (however the classifier rendered them) back to ids.
  // Suspects only: "who resented HIM?" names the victim, and a question about
  // the victim is a sweep over everyone — it must not block third-party
  // gossip the way a question about one named suspect does.
  const subjectIds = new Set(
    g.characters
      .filter((c) => !c.isVictim)
      .filter((c) =>
        tags.subjectNames.some((n) => {
          const needle = n.trim().toLowerCase();
          return needle.length > 2 && (c.name.toLowerCase().includes(needle) || needle.includes(c.name.toLowerCase()));
        }),
      )
      .map((c) => c.id),
  );
  const subjectScope = tags.subjectScope === "named" && subjectIds.size === 0 ? "general" : tags.subjectScope;

  // 2. Deterministic unlock pass.
  const pressureFor = (state.pressure[args.characterId] ??= {});
  for (const t of tags.topics) pressureFor[t] = (pressureFor[t] ?? 0) + tags.pressure;
  state.challenges ??= {};
  const challengeFor = (state.challenges[args.characterId] ??= {});
  for (const t of tags.topics) challengeFor[t] = Math.max(challengeFor[t] ?? 0, tags.pressure);

  // Gossip about a third party surfaces only when the question concerns that
  // person (named, or a general sweep) — never bolted onto a question about
  // the holder themself. Cards about what the holder saw ("observations") are
  // outward-looking by nature and stay on plain topic matching.
  const subjectOk = (card: InfoCard): boolean => {
    if (!card.aboutCharacterId || card.aboutCharacterId === args.characterId) return true;
    if (card.topics.includes("observations")) return true;
    if (subjectScope === "general") return true;
    return subjectIds.has(card.aboutCharacterId);
  };

  const held = g.cards.filter((c) => c.holder.type === "character" && c.holder.characterId === args.characterId);
  const unlockedSet = new Set(state.unlockedCardIds);
  const candidates: InfoCard[] = [];
  for (const card of held) {
    if (unlockedSet.has(card.id)) continue;
    if (unlockDecision({ card, topics: tags.topics, pressureFor, challengeFor, subjectOk: subjectOk(card) })) {
      candidates.push(card);
    }
  }
  // At most 2 new cards enter a single reply — a suspect who dumps their
  // sighting, the means list, AND a motive theory in one breath reads as a
  // puzzle dispenser. Deferred cards stay locked; pressure persists, so a
  // later question on the topic surfaces them. Priority: coming clean >
  // their own account > everything else.
  const unlockRank = (c: InfoCard) => (c.id === `card_debunk_${args.characterId}` ? 0 : c.id === `card_account_${args.characterId}` ? 1 : 2);
  candidates.sort((a, b) => unlockRank(a) - unlockRank(b));
  const newlyUnlocked = candidates.slice(0, 2);
  for (const card of newlyUnlocked) unlockedSet.add(card.id);
  const unlockedCards = held.filter((c) => unlockedSet.has(c.id));
  const lockedCards = held.filter((c) => !unlockedSet.has(c.id));

  // Atom bookkeeping: what has actually been said so far, and what this turn
  // should get said. Uncovered atoms of already-open cards re-enter the share
  // block whenever their policy topics are touched again.
  const spokenSet = new Set(spokenAtomIdsOf(g, state));
  const isAccountCard = (c: InfoCard) => c.clueIds.length === 0 && c.claimIds.length > 0;
  const policyTopicsOf = (c: InfoCard): Topic[] =>
    c.policy.type === "ifAskedAbout" || c.policy.type === "underPressure" ? c.policy.topics : c.topics;
  const openIncomplete = unlockedCards.filter((c) => !isAccountCard(c) && cardAtoms(g, c).some((a) => !spokenSet.has(a.id)));
  const shareCards = [
    ...newlyUnlocked.filter((c) => !isAccountCard(c)),
    ...openIncomplete.filter(
      (c) => !newlyUnlocked.some((n) => n.id === c.id) && policyTopicsOf(c).some((t) => tags.topics.includes(t)),
    ),
  ];
  const shareAtoms = shareCards.flatMap((c) => cardAtoms(g, c).filter((a) => !spokenSet.has(a.id)));
  const newShares = shareAtoms.map((a) =>
    a.cardId === `card_debunk_${args.characterId}`
      ? `COME CLEAN: admit your earlier account was false, and tell the truth: ${a.speech}`
      : a.speech,
  );
  const knownFacts = unlockedCards
    .filter((c) => !isAccountCard(c))
    .flatMap((c) => cardAtoms(g, c))
    .filter((a) => !shareAtoms.some((s) => s.id === a.id))
    .map((a) => a.speech);

  // 3. Conversation history (last 10 turns with this character).
  const history = db()
    .select()
    .from(tables.chatMessages)
    .where(and(eq(tables.chatMessages.sessionId, args.sessionId), eq(tables.chatMessages.characterId, args.characterId)))
    .orderBy(asc(tables.chatMessages.id))
    .all()
    .slice(-10);

  // Once they've come clean, the original claims are no longer their story —
  // a small judge model can't reliably apply a "confessions are allowed"
  // exception, so remove the contradiction ground from its brief entirely.
  const hasComeClean = unlockedSet.has(`card_debunk_${args.characterId}`);

  const system = characterSystemPrompt({
    g,
    characterId: args.characterId,
    knownFacts,
    newShares,
    hasComeClean,
    conversationSummary: null,
  });
  const priorTurns = history.map((m) => ({
    role: m.sender === "player" ? ("user" as const) : ("assistant" as const),
    content: m.content,
  }));

  // 4. Reply + two-tier guard with one retry, then in-voice deflection.
  const slotLabel = (id: string) => g.slots.find((s) => s.id === id)?.label ?? id;
  const locName = (id: string) => g.locations.find((l) => l.id === id)?.name ?? id;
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
    "inventing specific evidence not in their permitted knowledge: locks, keys, access arrangements, or concrete sightings of named people with places and times (vague impressions and their own listed knowledge are allowed)",
  ];

  let reply = "";
  let retries = 0;
  let judgePass = false;
  let deflected = false;
  let feedback: string | null = null;
  let coverageNote: string | null = null;
  let passingReply: string | null = null;
  const rejected: string[] = [];
  for (let attempt = 0; attempt < 2; attempt++) {
    // A provider outage here throws (route → 503, retryable): the turn did
    // not happen, and masking the failure as an in-character line misleads.
    reply = await callText(
      { ...meta, role: "dialogue", purpose: "character-reply" },
      {
        system,
        messages: [
          ...priorTurns,
          {
            role: "user",
            // Keep the retry note bland — filter-sensitive providers reject
            // preambles that quote violation language back at the model.
            content: coverageNote
              ? `${args.message}\n\n[Answer again, and this time also work in, naturally: ${coverageNote}]`
              : feedback
                ? `${args.message}\n\n[Rephrase: keep strictly to your account and what you may share.]`
                : args.message,
          },
        ],
        temperature: 0.8,
        maxOutputTokens: 400,
        stopSequences: ["\nDETECTIVE:"],
      },
    );
    reply = cleanReply(reply, character.name);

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
            playerMessage: args.message,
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
      passingReply = reply;
      // Coverage: if the model ignored EVERY new share entirely, one focused
      // retry — otherwise the cards would sit open while the notebook stays
      // empty and the player never hears what was unlocked.
      const anyCovered = shareAtoms.length === 0 || shareAtoms.some((a) => atomCovered(g, a, reply, args.characterId));
      if (!anyCovered && attempt === 0) {
        retries = attempt + 1;
        coverageNote = shareAtoms.map((a) => a.speech).join("; ");
        rejected.push(`coverage: no new share was spoken | draft: ${reply.slice(0, 160)}`);
        continue;
      }
      judgePass = true;
      break;
    }
    retries = attempt + 1;
    feedback = judge.violation ?? "inconsistent with your account";
    coverageNote = null;
    rejected.push(`judge: ${judge.violation} @ "${judge.quote}" | draft: ${reply.slice(0, 160)}`);
  }
  if (!judgePass && passingReply) {
    // The coverage retry produced something worse than the first passing
    // draft — ship the draft that passed the guard.
    reply = passingReply;
    judgePass = true;
  }
  if (!judgePass) {
    reply = deflectionLine(g, args.characterId);
    deflected = true;
    // The share didn't happen — re-lock this turn's cards so they surface next time.
    for (const c of newlyUnlocked) unlockedSet.delete(c.id);
    newlyUnlocked.length = 0;
  }

  // 5. Coverage crediting: any open card's atom the reply actually delivered
  // counts as spoken — including atoms left uncovered on earlier turns that
  // the model only now worked in. Only spoken atoms reach the notebook.
  const newlySpoken: Atom[] = [];
  if (!deflected) {
    for (const card of unlockedCards.filter((c) => unlockedSet.has(c.id))) {
      for (const a of cardAtoms(g, card)) {
        if (spokenSet.has(a.id)) continue;
        if (atomCovered(g, a, reply, args.characterId)) {
          spokenSet.add(a.id);
          newlySpoken.push(a);
        }
      }
    }
  }

  // 6. Persist.
  state.unlockedCardIds = [...unlockedSet];
  state.spokenAtomIds = [...spokenSet];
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
  for (const a of newlySpoken) {
    db()
      .insert(tables.revealedFacts)
      .values({ sessionId: args.sessionId, cardId: a.cardId, characterId: args.characterId, summary: a.notebook })
      .run();
  }
  db().update(tables.sessions).set({ state, updatedAt: now }).where(eq(tables.sessions.id, args.sessionId)).run();

  // 7. Progress signal (never says what is missing).
  const progress = computeProgress(g, state);

  return {
    reply,
    revealed: newlySpoken.map((a) => ({ cardId: a.cardId, gist: a.notebook })),
    progress,
    guard: { judgePass, retries, deflected },
  };
}

export function computeProgress(g: MysteryGraph, state: SessionState) {
  const dossier = obtainableCards(g).filter((c) => c.holder.type === "dossier");
  const completed = new Set(completedCardIds(g, state));
  const revealed = g.cards.filter((c) => completed.has(c.id));
  const result = solve(g, [...dossier, ...revealed]);
  const suspects = g.characters.filter((c) => !c.isVictim);
  const exonerated = suspects.filter((s) => result.verdicts[s.id]?.exonerated).length;
  const convictionReady = result.convicted === g.meta.killerId;
  return { exonerated, suspects: suspects.length, convictionReady };
}
