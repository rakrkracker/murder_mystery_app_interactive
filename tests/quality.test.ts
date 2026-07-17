// Unit tests for the deterministic quality floor: chat reply cleanup and the
// prose validators (tic discipline, gist coverage).

import { describe, expect, it } from "vitest";
import { cleanReply } from "@/lib/play/chat";
import { coverageGaps, interpretiveLanguage, stagingLanguage, ticViolations } from "@/lib/generate/validators";

describe("cleanReply", () => {
  const name = "Dr. Evelyn Reed";

  it("passes a clean reply through untouched", () => {
    const reply = "*Clears throat.* I was at the Observation Bluff, as I said.";
    expect(cleanReply(reply, name)).toBe(reply);
  });

  it("strips a full echoed transcript (the Scarab's Eye bug)", () => {
    const raw =
      "DETECTIVE: What were you doing in the tent at late watch?\n\nDR. EVELYN REED: *Clears throat.* I was not in my tent, but rather at the Observation Bluff.";
    expect(cleanReply(raw, name)).toBe("*Clears throat.* I was not in my tent, but rather at the Observation Bluff.");
  });

  it("strips a single-line echo with both speaker tags", () => {
    const raw = "DETECTIVE: Where were you? DR. EVELYN REED: At the bluff, I assure you.";
    expect(cleanReply(raw, name)).toBe("At the bluff, I assure you.");
  });

  it("strips a leading own-name tag", () => {
    expect(cleanReply("DR. EVELYN REED: I saw nothing.", name)).toBe("I saw nothing.");
  });

  it("cuts an invented detective turn after the reply", () => {
    const raw = "I saw nothing that night.\nDETECTIVE: Are you sure?\nQuite sure.";
    expect(cleanReply(raw, name)).toBe("I saw nothing that night.");
  });

  it("drops a leading detective line when no name tag follows", () => {
    const raw = "DETECTIVE: Where were you?\nAt the bluff, alone.";
    expect(cleanReply(raw, name)).toBe("At the bluff, alone.");
  });
});

describe("ticViolations", () => {
  const capsule =
    "Diction is dry and precise. Sprinkle in: 'by Jove,' 'a spot of bother,' 'poppycock.' BAN: 'eerie'. Motif: the scent of dust.";

  it("rejects any capsule phrase in plain-register prose", () => {
    const text = "Physical trace places Dr. Reed in the tent at Late Watch, by Jove, a spot of bother.";
    expect(ticViolations(text, capsule, "plain")).toMatch(/by jove/);
  });

  it("allows a single tic in voice register but rejects repetition", () => {
    expect(ticViolations("By Jove, I saw him leave.", capsule, "voice")).toBeNull();
    expect(ticViolations("By Jove, I saw him, by Jove!", capsule, "voice")).toMatch(/by jove/);
  });

  it("accepts clean report prose", () => {
    expect(ticViolations("The dagger case was found unlocked at nine o'clock.", capsule, "plain")).toBeNull();
  });

  it("does not fire on substrings inside larger words", () => {
    // "chaps" (stock tic) inside "chapters", "egad" inside "renegade"
    expect(ticViolations("Seventeen chapters of renegade field notes.", capsule, "plain")).toBeNull();
  });
});

describe("coverageGaps", () => {
  const args = {
    characterNames: ["Dr. Evelyn Reed", "Mr. Silas Blackwood"],
    strictEntities: ["Lady Beatrice's Private Tent", "11:15 PM — Late Watch", "The Ceremonial Dagger of Set"],
  };

  it("accepts a rewrite that keeps names, places, and figures", () => {
    const gist = "Physical trace places Dr. Evelyn Reed in Lady Beatrice's Private Tent at 11:15 PM — Late Watch.";
    const description = "A pressed fern frond, unique to Reed's collecting case, lay inside the private tent — placed there during the late watch, near 11:15 PM.";
    expect(coverageGaps({ gist, description, ...args })).toBeNull();
  });

  it("flags a rewrite that drops the person", () => {
    const gist = "Physical trace places Dr. Evelyn Reed in Lady Beatrice's Private Tent at 11:15 PM — Late Watch.";
    const description = "Something was found in the tent during the late watch, around 11:15 PM.";
    expect(coverageGaps({ gist, description, ...args })).toMatch(/Evelyn Reed/);
  });

  it("flags a dropped figure", () => {
    const gist = "Lady Beatrice demanded repayment of £5,000 by month's end from Mr. Silas Blackwood.";
    const description = "She demanded Blackwood repay a considerable sum by month's end.";
    expect(coverageGaps({ gist, description, ...args })).toMatch(/5000/);
  });

  it("ignores entities the gist never mentions", () => {
    const gist = "Mr. Silas Blackwood keeps meticulous records.";
    const description = "Blackwood's ledgers are meticulous.";
    expect(coverageGaps({ gist, description, ...args })).toBeNull();
  });
});

describe("interpretiveLanguage", () => {
  it("flags interpretation of a scene", () => {
    expect(
      interpretiveLanguage("He lay slumped against the sand, appearing to have succumbed to a despairing overdose, perhaps brought on by the confined space."),
    ).toMatch(/appear/);
  });

  it("accepts a pure tableau", () => {
    expect(
      interpretiveLanguage("He lay slumped against the loose sand, a partially emptied laudanum bottle in his hand and a scribbled note on the floor beside him."),
    ).toBeNull();
  });
});

describe("stagingLanguage", () => {
  it("flags staging talk inside the true-method sentence", () => {
    expect(
      stagingLanguage("The victim was strangled with a rope, then placed in the collapsed tunnel to appear as if suffocated by a cave-in."),
    ).toMatch(/to appear/);
  });

  it("accepts a mechanism-only sentence", () => {
    expect(stagingLanguage("The victim was strangled with a thick length of camel-hair rope.")).toBeNull();
  });
});

// ---------- play-side quality machinery (atoms, unlock gating, reveal framing) ----------

import { accusationFraming } from "@/lib/generate/validators";
import { atomCovered, cardAtoms, completedCardIds, unlockDecision, type SessionState } from "@/lib/play/chat";
import { buildMysteryGraph, createRng, dealHand } from "@/lib/compile";
import { syntheticConcept } from "@/lib/compile/concept";
import type { Difficulty, InfoCard } from "@/lib/graph/types";

function buildGraph(seed: number, difficulty: Difficulty = "standard", suspectCount = 4) {
  const rng = createRng(seed);
  const hand = dealHand(rng, difficulty, suspectCount);
  const concept = { ...syntheticConcept(suspectCount, hand), methodClass: hand.methodClass };
  return buildMysteryGraph(concept, hand, { difficulty, suspectCount, seed, tone: "classic" });
}

describe("accusationFraming", () => {
  it("flags second-person accusation framing (the Gilded Lily reveal bug)", () => {
    expect(accusationFraming("Your accusation, while understandable, regrettably misses its mark.")).toMatch(/your accusation/);
    expect(accusationFraming("Not by his own hand, nor by the hand you now point.")).toMatch(/hand you/);
    expect(accusationFraming("You were right to doubt her story.")).toMatch(/right\/wrong/);
  });

  it("passes a verdict-free reveal", () => {
    expect(
      accusationFraming("Let us begin with the scene as we found it. The evidence, taken in order, converges on a single person."),
    ).toBeNull();
  });
});

describe("unlockDecision", () => {
  const base = { holder: { type: "character" as const, characterId: "char_a" }, clueIds: [], claimIds: [], gist: "g" };

  it("gates ifAskedAbout on the POLICY topics, not the card's broader tags (the means-list bug)", () => {
    const card: InfoCard = { ...base, id: "card_means", topics: ["weapon", "observations"], policy: { type: "ifAskedAbout", topics: ["weapon"] } };
    expect(unlockDecision({ card, topics: ["observations"], pressureFor: {}, challengeFor: {}, subjectOk: true })).toBe(false);
    expect(unlockDecision({ card, topics: ["weapon"], pressureFor: {}, challengeFor: {}, subjectOk: true })).toBe(true);
  });

  it("underPressure with challenge needs one pressure-2 event, not just accumulated doubt", () => {
    const card: InfoCard = {
      ...base,
      id: "card_debunk",
      topics: ["whereabouts", "secrets"],
      policy: { type: "underPressure", topics: ["whereabouts", "secrets"], threshold: 3, challenge: true },
    };
    const args = { card, topics: ["whereabouts" as const], subjectOk: true };
    expect(unlockDecision({ ...args, pressureFor: { whereabouts: 3 }, challengeFor: { whereabouts: 1 } })).toBe(false);
    expect(unlockDecision({ ...args, pressureFor: { whereabouts: 3 }, challengeFor: { whereabouts: 2 } })).toBe(true);
    expect(unlockDecision({ ...args, pressureFor: { whereabouts: 2 }, challengeFor: { whereabouts: 2 } })).toBe(false);
  });

  it("underPressure without challenge (older graphs) unlocks on the threshold alone", () => {
    const card: InfoCard = { ...base, id: "card_old", topics: ["secrets"], policy: { type: "underPressure", topics: ["secrets"], threshold: 2 } };
    expect(unlockDecision({ card, topics: ["secrets"], pressureFor: { secrets: 2 }, challengeFor: {}, subjectOk: true })).toBe(true);
  });

  it("freely still needs a topic hit — a bare hello earns nothing", () => {
    const card: InfoCard = { ...base, id: "card_account", topics: ["whereabouts", "victim"], policy: { type: "freely" } };
    expect(unlockDecision({ card, topics: [], pressureFor: {}, challengeFor: {}, subjectOk: true })).toBe(false);
  });
});

describe("atoms: the notebook records only what was said", () => {
  const { graph, roles } = buildGraph(4242);
  const liar = roles.liarIds[0];
  const debunk = graph.cards.find((c) => c.id === `card_debunk_${liar}`)!;
  const secretCard = graph.cards.find((c) => c.id === `card_secret_${liar}`)!;
  const secret = graph.secrets.find((s) => s.characterId === liar)!;

  it("a coming-clean card and a secret card are separate single atoms", () => {
    expect(cardAtoms(graph, debunk)).toHaveLength(1);
    expect(cardAtoms(graph, secretCard)).toHaveLength(1);
    expect(cardAtoms(graph, debunk)[0].notebook).not.toContain(secret.summary);
  });

  it("the whereabouts admission is covered only when place and times are actually spoken", () => {
    const atom = cardAtoms(graph, debunk)[0];
    const said = `Very well, I shall own it: ${atom.speech.replace(/^Proof that /, "")} I should have said so from the first.`;
    expect(atomCovered(graph, atom, said, liar)).toBe(true);
    expect(atomCovered(graph, atom, "I was trying to keep something private, that is all.", liar)).toBe(false);
  });

  it("the secret's substance is covered only when its content is actually spoken", () => {
    const atom = cardAtoms(graph, secretCard)[0];
    expect(atomCovered(graph, atom, `If you must know the truth of it: ${secret.summary}.`, liar)).toBe(true);
    expect(atomCovered(graph, atom, "I was merely taking the air, nothing more.", liar)).toBe(false);
  });

  it("a card counts as completed only when every atom is spoken; legacy sessions are grandfathered", () => {
    const state: SessionState = { pressure: {}, unlockedCardIds: [debunk.id], spokenAtomIds: [], playerNotes: "" };
    expect(completedCardIds(graph, state)).toEqual([]);
    state.spokenAtomIds = [cardAtoms(graph, debunk)[0].id];
    expect(completedCardIds(graph, state)).toEqual([debunk.id]);
    const legacy: SessionState = { pressure: {}, unlockedCardIds: [debunk.id], playerNotes: "" };
    expect(completedCardIds(graph, legacy)).toEqual([debunk.id]);
  });
});
