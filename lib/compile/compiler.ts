// The mystery compiler: turns a creative Concept + dealt StructureHand into a
// complete MysteryGraph whose logical core (placements, alibis, clues,
// deduction chain) is constructed to satisfy the solver's proof obligations.
// Zero LLM tokens. The independent solver (lib/solve) re-verifies everything.

import type {
  Claim,
  Clue,
  Difficulty,
  Fact,
  InfoCard,
  MysteryGraph,
  Placement,
  RedHerring,
  RevealPolicy,
  Topic,
} from "@/lib/graph/types";
import { generateEntityId } from "@/lib/graph/graph";
import type { Concept } from "./concept";
import { fixArticles } from "@/lib/text";
import { DIFFICULTY, type StructureHand } from "./decks";
import type { Rng } from "./random";

export type CompileParams = {
  difficulty: Difficulty;
  suspectCount: number;
  seed: number;
  tone: string;
};

/** The compiler's designed proof structure, handed to fair-play verification. */
export type DesignedRoles = {
  killerId: string;
  killerActSlotId: string;
  liarIds: string[]; // secret-liar innocents (red herrings)
  docAlibiIds: string[]; // innocents with hard-evidence alibis
  meansExcludedIds: string[]; // innocents exonerated by the means list
  witnessId: string | null; // the grounded witness (standard/hard)
  convictionCardIds: string[]; // designed minimal conviction chain
  exonerationCards: Record<string, string[]>; // innocentId -> card ids
};

export type CompileResult = { graph: MysteryGraph; roles: DesignedRoles };

const SLOT_IDS = ["t1", "t2", "t3", "t4", "t5"] as const;

export function compileGraph(concept: Concept, hand: StructureHand, params: CompileParams, rng: Rng): CompileResult {
  const cfg = DIFFICULTY[params.difficulty];
  const n = params.suspectCount;

  // ---------- entities ----------
  const usedIds = new Set<string>();
  const uid = (prefix: string, label: string) => {
    let id = generateEntityId(prefix, label);
    let i = 2;
    while (usedIds.has(id)) id = `${generateEntityId(prefix, label)}_${i++}`;
    usedIds.add(id);
    return id;
  };

  const victimId = uid("char", concept.victim.name);
  const suspectIds = concept.suspects.map((s) => uid("char", s.name));
  const killerIdx = rng.int(n);
  const killerId = suspectIds[killerIdx];

  const locIds = concept.locations.map((l) => uid("loc", l.name));
  const [hubLoc, murderLoc, meansLoc, quietLoc, awayLoc] = locIds;

  // Slot labels are pure clock times. The player is never handed an authorial
  // "evening structure" — the timeline is theirs to reconstruct from testimony
  // — so a label is an anchor ("11:00 PM"), never a phase name; any name the
  // concept model appends is stripped.
  const FALLBACK_TIMES = ["7:00 PM", "7:45 PM", "8:30 PM", "9:15 PM", "10:00 PM"];
  const slots = SLOT_IDS.map((id, i) => {
    const raw = concept.eveningLabels[i]?.trim() ?? "";
    const m = raw.match(/^(\d{1,2})[:.](\d{2})\s*([AaPp])\.?[Mm]\.?/) ?? raw.match(/^(\d{1,2})[:.](\d{2})/);
    const label = m ? `${m[1]}:${m[2]}${m[3] ? ` ${m[3].toUpperCase()}M` : ""}` : FALLBACK_TIMES[i];
    return { id, index: i, label };
  });

  const meansItemId = uid("item", concept.meansItemName);
  const methodClass = concept.methodClass;
  const isImmediate = methodClass === "immediate-contact" || methodClass === "staged-accident";
  const oppLoc = methodClass === "delayed-action" ? meansLoc : murderLoc;
  const window: string[] = isImmediate ? ["t4"] : ["t2", "t3"];
  const murderSlotId = "t4";
  const killerActSlotId = isImmediate ? "t4" : rng.pick(["t2", "t3"]);

  // ---------- innocent role assignment ----------
  const innocents = suspectIds.filter((id) => id !== killerId);
  const shuffledInnocents = rng.shuffle(innocents);
  const liarCount = Math.min(cfg.redHerrings, innocents.length - 1);
  const liarIds = shuffledInnocents.slice(0, liarCount);
  const nonLiars = shuffledInnocents.slice(liarCount);
  const witnessId = nonLiars[0] ?? null; // grounded witness — always exists (liarCount < innocents)

  // Means access: killer + a mix of innocents (prefer a liar for red-herring
  // bite). Capped at n-1 so the list always excludes someone — a means list
  // naming every suspect eliminates no one.
  const meansPool = [...liarIds.slice(0, 1), ...rng.shuffle([...liarIds.slice(1), ...nonLiars])];
  const meansHolderCount = Math.max(2, Math.min(cfg.meansHolders, n - 1));
  const meansAccessIds = [killerId, ...meansPool.slice(0, meansHolderCount - 1)];
  const meansExcludedIds = innocents.filter((id) => !meansAccessIds.includes(id));
  // Doc alibis: every non-liar innocent on the means list, plus the witness.
  const docAlibiIds = [...new Set([...nonLiars.filter((id) => meansAccessIds.includes(id)), witnessId].filter((x): x is string => !!x))];

  // ---------- placements ----------
  const placements: Placement[] = [];
  const put = (characterId: string, slotId: string, locationId: string) =>
    placements.push({ characterId, slotId, locationId });

  // Victim: sociable early, drifts to the murder location.
  put(victimId, "t1", hubLoc);
  put(victimId, "t2", hubLoc);
  put(victimId, "t3", methodClass === "trap-remote" ? hubLoc : quietLoc);
  put(victimId, "t4", murderLoc);
  put(victimId, "t5", murderLoc); // the body

  for (const id of suspectIds) {
    const isKiller = id === killerId;
    const isLiar = liarIds.includes(id);
    for (const slot of SLOT_IDS) {
      if (slot === "t5") {
        put(id, slot, hubLoc); // everyone gathered at discovery
        continue;
      }
      if (isKiller) {
        put(id, slot, slot === killerActSlotId ? oppLoc : hubLoc);
        continue;
      }
      if (isLiar) {
        // Really at the away spot through the critical window (and slips off
        // one slot early when the window is just the murder slot).
        const sneaksEarly = isImmediate && slot === "t3";
        put(id, slot, window.includes(slot) || sneaksEarly ? awayLoc : hubLoc);
        continue;
      }
      if (docAlibiIds.includes(id)) {
        put(id, slot, window.includes(slot) ? hubLoc : rng.pick([hubLoc, quietLoc]));
        continue;
      }
      // Means-excluded drifters: anywhere harmless, never the opportunity spot.
      const options = [hubLoc, quietLoc].filter((l) => l !== oppLoc || !window.includes(slot));
      put(id, slot, rng.pick(options.length ? options : [hubLoc]));
    }
  }

  // ---------- facts ----------
  const facts: Fact[] = [];
  let factN = 0;
  const fid = () => `fact_${String(++factN).padStart(3, "0")}`;

  const fVictimBody = fid();
  facts.push({ id: fVictimBody, kind: "placement", isTrue: true, characterId: victimId, slotId: murderSlotId, locationId: murderLoc });

  const fKillerOpp = fid();
  facts.push({ id: fKillerOpp, kind: "placement", isTrue: true, characterId: killerId, slotId: killerActSlotId, locationId: oppLoc });

  const fSightKiller = fid();
  facts.push({
    id: fSightKiller,
    kind: "sighting",
    isTrue: true,
    witnessId: witnessId ?? suspectIds[0],
    subjectId: killerId,
    slotId: killerActSlotId,
    locationId: oppLoc,
  });

  const meansFactIds: string[] = [];
  for (const id of suspectIds) {
    const f = fid();
    meansFactIds.push(f);
    facts.push({ id: f, kind: "means-access", isTrue: true, characterId: id, itemId: meansItemId, has: meansAccessIds.includes(id) });
  }

  const docAlibiFactIds: Record<string, string[]> = {};
  for (const d of docAlibiIds) {
    docAlibiFactIds[d] = window.map((slot) => {
      const f = fid();
      facts.push({ id: f, kind: "placement", isTrue: true, characterId: d, slotId: slot, locationId: hubLoc });
      return f;
    });
  }

  const debunkFactIds: Record<string, string[]> = {};
  const suspicionFactIds: Record<string, string> = {};
  for (const liar of liarIds) {
    debunkFactIds[liar] = window.map((slot) => {
      const f = fid();
      facts.push({ id: f, kind: "placement", isTrue: true, characterId: liar, slotId: slot, locationId: awayLoc });
      return f;
    });
    // A pre-window "seen slipping away" sighting keeps suspicion alive without
    // exonerating: for immediate methods it's t3 (before the murder slot).
    const suspicionSlot = isImmediate ? "t3" : window[window.length - 1];
    const suspicionWitness = rng.pick([...nonLiars.filter((x) => x !== witnessId), killerId]);
    const f = fid();
    suspicionFactIds[liar] = f;
    facts.push({ id: f, kind: "sighting", isTrue: true, witnessId: suspicionWitness, subjectId: liar, slotId: suspicionSlot, locationId: awayLoc });
  }

  const motiveNodes = concept.suspects.map((s, i) => ({
    id: uid("motive", s.name),
    characterId: suspectIds[i],
    archetype: hand.motiveArchetypes[i] ?? "an old grievance",
    summary: s.motiveSeed,
    strength: rng.pick([2, 3]) as 2 | 3,
  }));
  const motiveFactIds = motiveNodes.map((m) => {
    const f = fid();
    facts.push({ id: f, kind: "motive", isTrue: true, characterId: m.characterId, motiveId: m.id });
    return f;
  });

  const secretNodes = concept.suspects.map((s, i) => ({
    id: uid("secret", s.name),
    characterId: suspectIds[i],
    archetype: hand.secretArchetypes[i] ?? "a private shame",
    summary: s.secretSeed,
    liesAboutSlotId: liarIds.includes(suspectIds[i]) ? window[0] : null,
  }));
  const secretFactIds: Record<string, string> = {};
  for (const s of secretNodes) {
    const f = fid();
    secretFactIds[s.characterId] = f;
    facts.push({ id: f, kind: "secret", isTrue: true, characterId: s.characterId, secretId: s.id });
  }

  const needsForensic = methodClass !== "immediate-contact";
  let fForensic: string | null = null;
  if (needsForensic) {
    fForensic = fid();
    // The detail contradicts the apparent scene WITHOUT restating the true
    // method — this text sits on a turn-zero dossier card. It is OBSERVATIONS
    // only (findings an examiner could record), never a verdict ("this was
    // murder"): drawing the conclusion is the player's job.
    const detail =
      methodClass === "staged-accident"
        ? `lividity had settled in a pattern inconsistent with the position in which the body was found`
        : methodClass === "delayed-action"
          ? `traces show the ${concept.meansItemName} was already at work during the earlier part of the evening, well before death`
          : `fresh tool marks show the mechanism had been interfered with during the earlier part of the evening`;
    facts.push({ id: fForensic, kind: "staging", isTrue: true, detail });
  }

  // ---------- claims (each suspect's on-record account of the evening) ----------
  // Every suspect accounts for the WHOLE evening, not just the murder slot —
  // otherwise the only clock time a character can speak is the death hour and
  // every "walk me through your evening" answer anchors there. Liars keep
  // their cover story internally consistent: they lie about every slot their
  // true whereabouts would betray (the away spot), truthfully elsewhere.
  const claims: Claim[] = [];
  const claimIdsBySuspect: Record<string, string[]> = {};
  for (const id of suspectIds) {
    claimIdsBySuspect[id] = [];
    for (const slot of SLOT_IDS) {
      const truth = placements.find((p) => p.characterId === id && p.slotId === slot)!;
      const isKillerLie = id === killerId && slot === killerActSlotId;
      const isLiarLie = liarIds.includes(id) && truth.locationId === awayLoc;
      const lying = isKillerLie || isLiarLie;
      const claimedLoc = isKillerLie ? quietLoc : isLiarLie ? hubLoc : truth.locationId;
      const c: Claim = {
        id: `claim_${id}_${slot}`,
        speakerId: id,
        slotId: slot,
        claimedLocationId: claimedLoc,
        truthful: !lying,
        lieReasonSecretId: isLiarLie ? secretNodes.find((s) => s.characterId === id)!.id : null,
      };
      claims.push(c);
      claimIdsBySuspect[id].push(c.id);
    }
  }

  // ---------- clues & cards ----------
  const clues: Clue[] = [];
  const cards: InfoCard[] = [];
  const easy = params.difficulty === "easy";
  const charName = (id: string) =>
    id === victimId ? concept.victim.name : concept.suspects[suspectIds.indexOf(id)].name;
  const locName = (id: string) => concept.locations[locIds.indexOf(id)].name;
  const slotLabel = (id: string) => slots.find((s) => s.id === id)!.label;
  // In-world span for the opportunity window — gists speak in clock times,
  // never in compiler terms like "the critical window" (gists are shown in the
  // player's notebook and read to the dialogue models verbatim).
  const afterWindow = SLOT_IDS[SLOT_IDS.indexOf(window[window.length - 1] as (typeof SLOT_IDS)[number]) + 1] ?? "t5";
  const windowSpan = `from ${slotLabel(window[0])} until ${slotLabel(afterWindow)}`;

  const addClue = (c: Omit<Clue, "description">) => {
    clues.push({ ...c, gist: fixArticles(c.gist), description: "" });
    return c.id;
  };
  const addCard = (card: Omit<InfoCard, "gist"> & { gist?: string }) => {
    cards.push({ ...card, gist: fixArticles(card.gist ?? "") });
    return card.id;
  };
  const asked = (topics: Topic[]): RevealPolicy => ({ type: "ifAskedAbout", topics });
  const pressed = (topics: Topic[], threshold = 2): RevealPolicy => ({ type: "underPressure", topics, threshold });
  // Personal admissions (a debunked lie, a secret, one's own grievance) sit
  // behind the difficulty-scaled threshold AND require one genuinely
  // confrontational question — polite corroboration requests never crack them.
  const confessed = (topics: Topic[]): RevealPolicy => ({
    type: "underPressure",
    topics,
    threshold: cfg.pressureThreshold,
    challenge: true,
  });

  // Dossier: crime scene. With an apparent-scene hook (standard/hard), the
  // scene card describes only what the discovery LOOKED like — the true
  // mechanism stays out of turn-zero material; the examiner's forensic card
  // carries the contradiction. A staged-accident is BY DEFINITION dressed up,
  // so even on easy (no dealt presentation) the scene card must show the
  // dressing, never the true method.
  const apparentScene =
    concept.apparentSceneFlavor ??
    hand.presentation ??
    (methodClass === "staged-accident" ? "a quiet scene — nothing out of place, no sign of a struggle" : null);
  // A document the scene mentions must be readable: a briefing that says "a
  // scrawled note lay beside the body" while the note's words exist nowhere is
  // a dangling prop the player can never examine.
  const apparentDocumentText = apparentScene ? (concept.apparentDocumentText?.trim() || null) : null;
  const apparentSceneFull =
    apparentScene && apparentDocumentText ? `${apparentScene} The note read: "${apparentDocumentText}"` : apparentScene;
  const discoveryLabel = slotLabel("t5");
  const clueScene = addClue({
    id: "clue_scene",
    kind: "physical",
    speakerId: null,
    assertsFactIds: [fVictimBody],
    gist: apparentSceneFull
      ? `${concept.victim.name} was found in the ${locName(murderLoc)} at ${discoveryLabel}; the examiner places death around ${slotLabel(murderSlotId)}. The scene as found: ${apparentSceneFull}`
      : `${concept.victim.name} was found in the ${locName(murderLoc)} at ${discoveryLabel}; the examiner places death around ${slotLabel(murderSlotId)} (${concept.methodFlavor}).`,
  });
  const cardScene = addCard({
    id: "card_dossier_scene",
    holder: { type: "dossier" },
    clueIds: [clueScene],
    claimIds: [],
    topics: ["victim"],
    policy: { type: "freely" },
    gist: apparentSceneFull
      ? `The scene: ${concept.victim.name} found in the ${locName(murderLoc)} at ${discoveryLabel}, death around ${slotLabel(murderSlotId)} — ${apparentSceneFull}`
      : `Crime scene: ${concept.victim.name} found in the ${locName(murderLoc)} at ${discoveryLabel}, death around ${slotLabel(murderSlotId)}.`,
  });
  void cardScene;

  // Dossier: forensic window/staging (non-immediate methods).
  let cardForensic: string | null = null;
  if (needsForensic && fForensic) {
    const clueForensic = addClue({
      id: "clue_forensic",
      kind: "document",
      speakerId: null,
      assertsFactIds: [fForensic],
      gist: facts.find((f) => f.id === fForensic)!.kind === "staging" ? (facts.find((f) => f.id === fForensic) as Extract<Fact, { kind: "staging" }>).detail : "",
    });
    cardForensic = addCard({
      id: "card_dossier_forensic",
      holder: { type: "dossier" },
      clueIds: [clueForensic],
      claimIds: [],
      topics: ["victim", "weapon"],
      policy: { type: "freely" },
      gist: `Examiner's note: ${(facts.find((f) => f.id === fForensic) as Extract<Fact, { kind: "staging" }>).detail}.`,
    });
  }

  // Means list: who had access to the means item.
  const clueMeans = addClue({
    id: "clue_means_list",
    kind: "document",
    speakerId: null,
    assertsFactIds: meansFactIds,
    gist: `Only ${meansAccessIds.map(charName).join(", ")} had access to the ${concept.meansItemName}.`,
  });
  const meansKeeper = nonLiars.find((x) => x !== witnessId) ?? witnessId ?? innocents[0];
  const cardMeans = addCard({
    id: "card_means_list",
    holder: easy ? { type: "dossier" } : { type: "character", characterId: meansKeeper },
    clueIds: [clueMeans],
    claimIds: [],
    topics: ["weapon", "observations"],
    policy: easy ? { type: "freely" } : asked(["weapon"]),
    gist: `Access to the ${concept.meansItemName}: ${meansAccessIds.map(charName).join(", ")}.`,
  });

  // Account card per suspect (their claimed whereabouts — offered when the
  // conversation turns to the evening or the death, never volunteered cold).
  // The gist spells out the claims: it is the notebook line the player keeps.
  const accountCardBySuspect: Record<string, string> = {};
  for (const id of suspectIds) {
    // Compress consecutive same-place claims ("hub at 7:00, hub at 7:45" →
    // "at the hub from 7:00 to 7:45") — the gist is the notebook line.
    const runs: { locationId: string; from: string; to: string }[] = [];
    for (const cid of claimIdsBySuspect[id]) {
      const cl = claims.find((x) => x.id === cid)!;
      const last = runs[runs.length - 1];
      if (last && last.locationId === cl.claimedLocationId) last.to = cl.slotId;
      else runs.push({ locationId: cl.claimedLocationId, from: cl.slotId, to: cl.slotId });
    }
    const claimText = runs
      .map((r) =>
        r.from === r.to
          ? `at the ${locName(r.locationId)} around ${slotLabel(r.from)}`
          : `at the ${locName(r.locationId)} from ${slotLabel(r.from)} to ${slotLabel(r.to)}`,
      )
      .join(", then ");
    accountCardBySuspect[id] = addCard({
      id: `card_account_${id}`,
      holder: { type: "character", characterId: id },
      clueIds: [],
      claimIds: claimIdsBySuspect[id],
      topics: ["whereabouts", "victim"],
      policy: { type: "freely" },
      gist: `${charName(id)} says they were ${claimText}.`,
    });
  }

  // Opportunity evidence: easy = a physical trace; else a grounded witness chain.
  // The trace is NEVER freely visible at the start — evidence that places the
  // killer at the scene must be earned, or the case is solved at turn zero.
  let cardTrace: string | null = null;
  let cardSight: string | null = null;
  if (easy || !witnessId) {
    const clueTrace = addClue({
      id: "clue_trace",
      kind: "physical",
      speakerId: null,
      assertsFactIds: [fKillerOpp],
      gist: `A physical trace found in the ${locName(oppLoc)} places ${charName(killerId)} there at ${slotLabel(killerActSlotId)}.`,
    });
    const traceKeeper = witnessId ?? innocents[0];
    cardTrace = addCard({
      id: "card_trace",
      holder: { type: "character", characterId: traceKeeper },
      clueIds: [clueTrace],
      claimIds: [],
      topics: ["weapon", "observations", "victim"],
      policy: asked(["observations", "weapon", "victim"]),
      gist: `${charName(traceKeeper)} points out a trace found in the ${locName(oppLoc)}: it places ${charName(killerId)} there at ${slotLabel(killerActSlotId)}.`,
      aboutCharacterId: killerId,
    });
    // The dossier keeps only an anonymized hook: no clues, no solver weight.
    addCard({
      id: "card_dossier_hook",
      holder: { type: "dossier" },
      clueIds: [],
      claimIds: [],
      topics: ["victim", "observations"],
      policy: { type: "freely" },
      gist: `An unidentified trace was found in the ${locName(oppLoc)} — someone was there around ${slotLabel(killerActSlotId)}, but it has not yet been matched to anyone.`,
    });
  } else {
    const clueSight = addClue({
      id: "clue_sight_killer",
      kind: "testimony",
      speakerId: witnessId,
      assertsFactIds: [fSightKiller],
      gist: `${charName(witnessId)} saw ${charName(killerId)} slipping into the ${locName(oppLoc)} around ${slotLabel(killerActSlotId)}.`,
    });
    cardSight = addCard({
      id: "card_sight_killer",
      holder: { type: "character", characterId: witnessId },
      clueIds: [clueSight],
      claimIds: [],
      topics: ["observations", "whereabouts"],
      policy: params.difficulty === "hard" ? pressed(["observations"], 2) : asked(["observations"]),
      gist: `${charName(witnessId)} noticed someone near the ${locName(oppLoc)} that evening.`,
      aboutCharacterId: killerId,
    });
  }

  // Documented alibis for the grounded innocents. The record is a NAMED
  // document ("the stage-door sign-in ledger", not "a written record") — a
  // dangling anonymous document is the same defect as an unreadable note.
  const recordName = concept.alibiRecordName?.trim() || "written record";
  const alibiCardByInnocent: Record<string, string> = {};
  for (const d of docAlibiIds) {
    const clueDoc = addClue({
      id: `clue_alibi_doc_${d}`,
      kind: "document",
      speakerId: null,
      assertsFactIds: docAlibiFactIds[d],
      gist: `The ${recordName} places ${charName(d)} in the ${locName(hubLoc)} ${windowSpan}.`,
    });
    alibiCardByInnocent[d] = addCard({
      id: `card_alibi_doc_${d}`,
      holder: { type: "character", characterId: d },
      clueIds: [clueDoc],
      claimIds: [],
      topics: ["whereabouts"],
      policy: asked(["whereabouts"]),
      gist: `The ${recordName} places ${charName(d)} in the ${locName(hubLoc)} ${windowSpan}.`,
    });
  }

  // Suspicion + debunk cards for each secret-liar (the red herrings).
  const redHerrings: RedHerring[] = [];
  const debunkCardByLiar: Record<string, string> = {};
  for (const liar of liarIds) {
    const suspicionFact = suspicionFactIds[liar];
    const sFact = facts.find((f) => f.id === suspicionFact) as Extract<Fact, { kind: "sighting" }>;
    const clueSuspicion = addClue({
      id: `clue_suspicion_${liar}`,
      kind: "testimony",
      speakerId: sFact.witnessId,
      assertsFactIds: [suspicionFact],
      gist: `${charName(sFact.witnessId)} saw ${charName(liar)} slipping toward the ${locName(awayLoc)}.`,
    });
    const cardSuspicion = addCard({
      id: `card_suspicion_${liar}`,
      holder: { type: "character", characterId: sFact.witnessId },
      clueIds: [clueSuspicion],
      claimIds: [],
      topics: ["observations"],
      policy: asked(["observations"]),
      gist: `${charName(sFact.witnessId)} saw ${charName(liar)} slipping toward the ${locName(awayLoc)} that evening.`,
      aboutCharacterId: liar,
    });

    // The coming-clean card carries ONLY the corrected whereabouts. The
    // secret's substance (WHY they lied) is a separate, harder-won card — the
    // first crack in a cover story must not dump the whole private life into
    // the notebook.
    const clueDebunk = addClue({
      id: `clue_debunk_${liar}`,
      kind: "document",
      speakerId: null,
      assertsFactIds: debunkFactIds[liar],
      gist: `Proof that ${charName(liar)} was really at the ${locName(awayLoc)} ${windowSpan}.`,
    });
    debunkCardByLiar[liar] = addCard({
      id: `card_debunk_${liar}`,
      holder: { type: "character", characterId: liar },
      clueIds: [clueDebunk],
      claimIds: [],
      topics: ["whereabouts", "secrets"],
      policy: confessed(["whereabouts", "secrets"]),
      gist: `${charName(liar)} admits they were really at the ${locName(awayLoc)} ${windowSpan}, not the ${locName(hubLoc)} as they first said.`,
    });

    redHerrings.push({
      id: `rh_${liar}`,
      suspectId: liar,
      summary: `${charName(liar)} lied about where they were that evening and was seen sneaking off — but for a private reason, not murder.`,
      supportCardIds: [accountCardBySuspect[liar], cardSuspicion, ...(meansAccessIds.includes(liar) ? [cardMeans] : [])],
      debunkCardIds: [debunkCardByLiar[liar]],
    });
  }

  // Motive gossip cards (each suspect's motive known by someone else). The
  // motive substance rides in the gist — prose written from "X explains why Y
  // resented Z" alone has nothing to say.
  for (let i = 0; i < suspectIds.length; i++) {
    const about = suspectIds[i];
    const holder = suspectIds[(i + 1) % suspectIds.length];
    const motive = motiveNodes[i];
    addCard({
      id: `card_motive_${about}`,
      holder: { type: "character", characterId: holder },
      clueIds: [
        addClue({
          id: `clue_motive_${about}`,
          kind: "testimony",
          speakerId: holder,
          assertsFactIds: [motiveFactIds[i]],
          gist: `${charName(holder)} explains why ${charName(about)} had reason to resent ${concept.victim.name}: ${motive.summary}`,
        }),
      ],
      claimIds: [],
      topics: ["relationships", "money", "victim"],
      policy: asked(["relationships", "money", "victim"]),
      gist: `Why ${charName(about)} might have wanted ${concept.victim.name} gone: ${motive.summary}`,
      aboutCharacterId: about,
    });
  }

  // Self-knowledge: every suspect (killer and liars included) holds their own
  // secret and their own grievance as guarded cards. Without these, a direct
  // question about the suspect's own life ("he wrote about YOUR début, no?")
  // meets a knowledge vacuum the dialogue model can only fill by confabulating
  // — with them, the character stonewalls until pressed, then owns it. Secrets
  // and motives never drive a verdict (solver rule), so this is fair-play safe.
  for (const id of suspectIds) {
    const secret = secretNodes.find((s) => s.characterId === id)!;
    const liesWithIt = liarIds.includes(id);
    addCard({
      id: `card_secret_${id}`,
      holder: { type: "character", characterId: id },
      clueIds: [
        addClue({
          id: `clue_secret_${id}`,
          kind: "testimony",
          speakerId: id,
          assertsFactIds: [secretFactIds[id]],
          gist: liesWithIt
            ? `${charName(id)} confesses why they lied about that evening: ${secret.summary}`
            : `${charName(id)} admits what they've been hiding: ${secret.summary}`,
        }),
      ],
      claimIds: [],
      topics: ["secrets"],
      policy: confessed(["secrets"]),
      gist: `${charName(id)} is hiding something personal: ${secret.summary}`,
    });
  }

  // Own-grievance cards: the suspect can acknowledge their grudge against the
  // victim once genuinely pressed on it — acknowledging a grievance while
  // denying the act is what a real suspect does, and it removes the vacuum
  // that made models invent motives when the detective asserted one.
  for (let i = 0; i < suspectIds.length; i++) {
    const id = suspectIds[i];
    const motive = motiveNodes[i];
    addCard({
      id: `card_ownmotive_${id}`,
      holder: { type: "character", characterId: id },
      clueIds: [
        addClue({
          id: `clue_ownmotive_${id}`,
          kind: "testimony",
          speakerId: id,
          assertsFactIds: [motiveFactIds[i]],
          gist: `${charName(id)} owns to their grievance against ${concept.victim.name}: ${motive.summary}`,
        }),
      ],
      claimIds: [],
      topics: ["relationships", "money", "victim"],
      policy: confessed(["relationships", "money", "victim"]),
      gist: `${charName(id)} acknowledges a grievance against ${concept.victim.name}: ${motive.summary}`,
      aboutCharacterId: id,
    });
  }

  // ---------- designed conviction chain ----------
  const convictionCardIds = [
    cardMeans,
    ...(cardTrace ? [cardTrace] : []),
    ...(cardSight && witnessId ? [alibiCardByInnocent[witnessId], cardSight] : []),
    accountCardBySuspect[killerId],
    ...(cardForensic ? [cardForensic] : []),
  ];

  const exonerationCards: Record<string, string[]> = {};
  for (const id of innocents) {
    if (liarIds.includes(id)) exonerationCards[id] = [debunkCardByLiar[id]];
    else if (docAlibiIds.includes(id)) exonerationCards[id] = [alibiCardByInnocent[id]];
    else exonerationCards[id] = [cardMeans];
  }

  // ---------- assemble ----------
  // Location hints are concept-authored texture, but access truth belongs to
  // the compiler (the means list). A hint that says who may enter a place
  // ("accessible only to the stage manager and Perry") ships exactly the
  // invented practical lore the chat rules ban — and can contradict the means
  // facts. Strip any clause that names a character or claims exclusive access.
  const hintNameTokens = new Set(
    [concept.victim.name, ...concept.suspects.map((s) => s.name)]
      .flatMap((n) => n.toLowerCase().split(/[^a-z']+/))
      .filter((t) => t.length >= 3),
  );
  const sanitizeHint = (hint: string): string => {
    const parts = hint.split(/[,;]/).map((p) => p.trim()).filter(Boolean);
    const kept = parts.filter((p) => {
      const lower = p.toLowerCase();
      const namesCharacter = lower.split(/[^a-z']+/).some((t) => hintNameTokens.has(t));
      const accessClaim = /\bonly\b/.test(lower) && /\b(access|accessible|enter|key|keys|allowed|permitted|use[ds]?)\b/.test(lower);
      return !namesCharacter && !accessClaim;
    });
    const result = (kept.length ? kept : parts.slice(0, 1)).join(", ");
    return /[.!?]$/.test(result) ? result : `${result}.`;
  };

  const graph: MysteryGraph = {
    version: 1,
    meta: {
      title: concept.title,
      setting: { ...concept.setting, ...(concept.occasion?.trim() ? { occasion: concept.occasion.trim() } : {}) },
      tone: params.tone,
      difficulty: params.difficulty,
      suspectCount: n,
      seed: params.seed,
      victimId,
      killerId,
      murderSlotId,
      murderLocationId: murderLoc,
      discoverySlotId: "t5",
      structureHand: {
        murderStructure: hand.murderStructure,
        twist: hand.twist,
        relationshipWeb: hand.relationshipWeb,
      },
    },
    method: {
      class: methodClass,
      flavor: concept.methodFlavor,
      meansItemId,
      opportunityLocationId: oppLoc,
      opportunityWindow: window,
      meansAccessIds,
      stagedNarrative: methodClass === "staged-accident" ? concept.methodFlavor : null,
      apparentScene,
      apparentDocumentText,
    },
    characters: [
      {
        id: victimId,
        name: concept.victim.name,
        role: concept.victim.role,
        relationshipToVictim: "—",
        motiveSeed: "",
        secretSeed: "",
        isVictim: true,
        isKiller: false,
        personality: "",
        voiceSheet: "",
        bio: concept.victim.why,
        demeanor: "",
      },
      ...concept.suspects.map((s, i) => ({
        id: suspectIds[i],
        name: s.name,
        role: s.role,
        relationshipToVictim: s.relationshipToVictim,
        motiveSeed: s.motiveSeed,
        secretSeed: s.secretSeed,
        isVictim: false,
        isKiller: suspectIds[i] === killerId,
        personality: "",
        voiceSheet: "",
        bio: "",
        demeanor: "",
      })),
    ],
    locations: concept.locations.map((l, i) => ({ id: locIds[i], name: l.name, hint: sanitizeHint(l.hint), description: "" })),
    slots,
    items: [
      {
        id: meansItemId,
        name: concept.meansItemName,
        kind: methodClass === "delayed-action" ? "vector" : methodClass === "trap-remote" ? "mechanism" : "weapon",
        locationId: meansLoc,
        description: "",
      },
    ],
    placements,
    motives: motiveNodes,
    secrets: secretNodes,
    facts,
    claims,
    clues,
    cards,
    redHerrings,
    solution: { steps: [], minimalCardIds: convictionCardIds }, // steps filled by fair-play pass
    prose: null,
  };

  const roles: DesignedRoles = {
    killerId,
    killerActSlotId,
    liarIds,
    docAlibiIds,
    meansExcludedIds,
    witnessId,
    convictionCardIds,
    exonerationCards,
  };

  return { graph, roles };
}
