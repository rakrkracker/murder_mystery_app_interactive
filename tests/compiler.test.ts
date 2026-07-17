// Property tests: across seeds, difficulties, and suspect counts, every
// compiled mystery must pass fair-play verification — unique solution,
// reachable chain, no shortcuts, red herrings that mislead then resolve.

import { describe, expect, it } from "vitest";
import { buildMysteryGraph, createRng, dealHand } from "@/lib/compile";
import { syntheticConcept } from "@/lib/compile/concept";
import { DIFFICULTY } from "@/lib/compile/decks";
import { obtainableCards } from "@/lib/graph/graph";
import { solve } from "@/lib/solve/solver";
import type { Difficulty } from "@/lib/graph/types";

const DIFFICULTIES: Difficulty[] = ["easy", "standard", "hard"];

function build(seed: number, difficulty: Difficulty, suspectCount: number) {
  const rng = createRng(seed);
  const hand = dealHand(rng, difficulty, suspectCount);
  const concept = { ...syntheticConcept(suspectCount, hand), methodClass: hand.methodClass };
  return buildMysteryGraph(concept, hand, { difficulty, suspectCount, seed, tone: "classic" });
}

describe("mystery compiler + solver", () => {
  it("passes fair-play verification for 100 random configurations", () => {
    for (let i = 0; i < 100; i++) {
      const seed = 1_000 + i * 7919;
      const difficulty = DIFFICULTIES[i % 3];
      const suspectCount = 3 + (i % 5); // 3..7
      const { graph, roles, chainLength } = build(seed, difficulty, suspectCount);

      expect(chainLength).toBeGreaterThanOrEqual(DIFFICULTY[difficulty].chainMin);
      expect(graph.solution.steps.length).toBeGreaterThan(0);
      expect(graph.meta.killerId).not.toBe(graph.meta.victimId);
      expect(roles.liarIds.length).toBeGreaterThanOrEqual(1);

      // Full information → unique conviction of the actual killer.
      const full = solve(graph, obtainableCards(graph));
      expect(full.convicted).toBe(graph.meta.killerId);
    }
  });

  it("is deterministic for a given seed", () => {
    const a = build(42, "standard", 5);
    const b = build(42, "standard", 5);
    expect(JSON.stringify(a.graph)).toBe(JSON.stringify(b.graph));
  });

  it("varies the killer across seeds (no positional bias)", () => {
    const killers = new Set<string>();
    for (let seed = 0; seed < 20; seed++) {
      const { graph } = build(seed * 131 + 7, "standard", 5);
      const idx = graph.characters.filter((c) => !c.isVictim).findIndex((c) => c.isKiller);
      killers.add(String(idx));
    }
    expect(killers.size).toBeGreaterThanOrEqual(3);
  });

  it("dossier alone never solves the case", () => {
    for (let seed = 0; seed < 15; seed++) {
      const { graph } = build(seed * 37 + 3, "easy", 4);
      const dossier = obtainableCards(graph).filter((c) => c.holder.type === "dossier");
      const r = solve(graph, dossier);
      const v = r.verdicts[graph.meta.killerId];
      expect(v.convictable && !v.exonerated).toBe(false);
    }
  });

  it("the killer is never exonerated by any card subset (soundness spot-check)", () => {
    const { graph } = build(777, "standard", 4);
    const all = obtainableCards(graph);
    // The killer's verdict must never flip to exonerated as information grows.
    for (let k = 1; k <= all.length; k++) {
      const r = solve(graph, all.slice(0, k));
      expect(r.verdicts[graph.meta.killerId].exonerated).toBe(false);
    }
  });

  it("nothing freely visible at the start implicates the killer (turn-zero spoiler rule)", () => {
    for (let i = 0; i < 60; i++) {
      const seed = 5_000 + i * 4241;
      const difficulty = DIFFICULTIES[i % 3];
      const { graph } = build(seed, difficulty, 3 + (i % 5));
      const killerId = graph.meta.killerId;
      for (const card of graph.cards) {
        if (card.holder.type !== "dossier" || card.policy.type !== "freely") continue;
        for (const clueId of card.clueIds) {
          const clue = graph.clues.find((c) => c.id === clueId)!;
          for (const fid of clue.assertsFactIds) {
            const f = graph.facts.find((x) => x.id === fid)!;
            const implicates =
              (f.kind === "placement" && f.characterId === killerId && graph.method.opportunityWindow.includes(f.slotId)) ||
              (f.kind === "sighting" && f.subjectId === killerId && graph.method.opportunityWindow.includes(f.slotId));
            expect(implicates, `${card.id} implicates the killer at turn zero (seed ${seed})`).toBe(false);
          }
        }
        expect(card.claimIds.some((id) => graph.claims.find((c) => c.id === id)?.speakerId === killerId)).toBe(false);
      }
    }
  });

  it("motive and secret clues carry their substance in the gist", () => {
    for (let seed = 0; seed < 10; seed++) {
      const { graph } = build(seed * 613 + 11, DIFFICULTIES[seed % 3], 4);
      for (const m of graph.motives) {
        const clue = graph.clues.find((c) => c.id === `clue_motive_${m.characterId}`);
        expect(clue, `motive clue for ${m.characterId}`).toBeTruthy();
        expect(clue!.gist).toContain(m.summary);
      }
      for (const s of graph.secrets) {
        const clue = graph.clues.find((c) => c.id === `clue_secret_${s.characterId}`);
        expect(clue, `secret clue for ${s.characterId}`).toBeTruthy();
        expect(clue!.gist).toContain(s.summary);
      }
    }
  });

  it("standard/hard always carry an apparent-scene hook; staged scenes never leak the true method", () => {
    for (let seed = 0; seed < 30; seed++) {
      const difficulty = DIFFICULTIES[seed % 3];
      const { graph } = build(seed * 251 + 5, difficulty, 4);
      const sceneClue = graph.clues.find((c) => c.id === "clue_scene")!;
      if (difficulty !== "easy") {
        expect(graph.method.apparentScene, `no hook at seed ${seed} (${difficulty})`).toBeTruthy();
        expect(graph.cards.some((c) => c.id === "card_dossier_forensic")).toBe(true);
      }
      if (graph.method.class === "immediate-contact") {
        expect(graph.method.apparentScene ?? null).toBeNull();
      } else {
        // Any staged/delayed/trap scene: the opening material shows the
        // apparent state; the true mechanism never sits on turn-zero cards
        // (the forensic card carries only the contradiction).
        if (graph.method.apparentScene) {
          expect(sceneClue.gist).toContain(graph.method.apparentScene);
          expect(sceneClue.gist).not.toContain(graph.method.flavor);
        }
        const forensicClue = graph.clues.find((c) => c.id === "clue_forensic");
        if (forensicClue) expect(forensicClue.gist).not.toContain(graph.method.flavor);
      }
    }
  });

  it("every slot label is a bare clock time — no phase names", () => {
    for (let seed = 0; seed < 10; seed++) {
      const { graph } = build(seed * 97 + 1, DIFFICULTIES[seed % 3], 4);
      for (const slot of graph.slots) {
        expect(slot.label, `slot ${slot.id}: "${slot.label}"`).toMatch(/^\d{1,2}:\d{2}(?: [AP]M)?$/);
      }
    }
  });

  it("every suspect accounts for the whole evening, with an internally consistent cover story", () => {
    for (let i = 0; i < 40; i++) {
      const seed = 9_000 + i * 3571;
      const difficulty = DIFFICULTIES[i % 3];
      const { graph, roles } = build(seed, difficulty, 3 + (i % 5));
      for (const s of graph.characters.filter((c) => !c.isVictim)) {
        const claims = graph.claims.filter((c) => c.speakerId === s.id);
        expect(claims.length, `${s.id} must account for every slot (seed ${seed})`).toBe(graph.slots.length);
        for (const cl of claims) {
          const truth = graph.placements.find((p) => p.characterId === s.id && p.slotId === cl.slotId)!;
          if (cl.truthful) expect(cl.claimedLocationId).toBe(truth.locationId);
          else expect(cl.claimedLocationId).not.toBe(truth.locationId);
        }
      }
      // The killer lies exactly once — at the act slot; grounded innocents never lie.
      const killerLies = graph.claims.filter((c) => c.speakerId === graph.meta.killerId && !c.truthful);
      expect(killerLies.length, `killer lie count (seed ${seed})`).toBe(1);
      for (const s of graph.characters.filter((c) => !c.isVictim && !c.isKiller)) {
        if (roles.liarIds.includes(s.id)) continue;
        expect(graph.claims.filter((c) => c.speakerId === s.id && !c.truthful).length, `${s.id} (seed ${seed})`).toBe(0);
      }
    }
  });

  it("the means list always excludes at least one suspect", () => {
    for (let i = 0; i < 40; i++) {
      const seed = 11_000 + i * 2713;
      const suspectCount = 3 + (i % 5);
      const { graph } = build(seed, DIFFICULTIES[i % 3], suspectCount);
      expect(graph.method.meansAccessIds.length, `seed ${seed}`).toBeLessThan(suspectCount);
      expect(graph.method.meansAccessIds.length).toBeGreaterThanOrEqual(2);
    }
  });

  it("coming clean corrects whereabouts only — the secret's substance lives on a separate, challenge-gated card", () => {
    for (let i = 0; i < 30; i++) {
      const seed = 13_000 + i * 1987;
      const difficulty = DIFFICULTIES[i % 3];
      const { graph, roles } = build(seed, difficulty, 3 + (i % 5));
      for (const liar of roles.liarIds) {
        const debunk = graph.cards.find((c) => c.id === `card_debunk_${liar}`)!;
        const secret = graph.secrets.find((s) => s.characterId === liar)!;
        expect(debunk.clueIds).toEqual([`clue_debunk_${liar}`]);
        expect(debunk.gist).not.toContain(secret.summary);
        const secretCard = graph.cards.find((c) => c.id === `card_secret_${liar}`)!;
        expect(secretCard.gist).toContain(secret.summary);
      }
    }
  });

  it("every suspect holds their own secret and grievance behind difficulty-scaled, challenge-required pressure", () => {
    for (let i = 0; i < 30; i++) {
      const seed = 17_000 + i * 907;
      const difficulty = DIFFICULTIES[i % 3];
      const { graph } = build(seed, difficulty, 3 + (i % 5));
      for (const s of graph.characters.filter((c) => !c.isVictim)) {
        for (const id of [`card_secret_${s.id}`, `card_ownmotive_${s.id}`, `card_debunk_${s.id}`]) {
          const card = graph.cards.find((c) => c.id === id);
          if (!card) continue; // debunk exists only for liars
          expect(card.policy.type, `${id} (seed ${seed})`).toBe("underPressure");
          if (card.policy.type === "underPressure") {
            expect(card.policy.threshold).toBe(DIFFICULTY[difficulty].pressureThreshold);
            expect(card.policy.challenge).toBe(true);
          }
        }
        const own = graph.cards.find((c) => c.id === `card_ownmotive_${s.id}`)!;
        const motive = graph.motives.find((m) => m.characterId === s.id)!;
        expect(own.gist).toContain(motive.summary);
      }
    }
  });

  it("gists are player-safe: in-world text, no compiler meta-language or authorial guarantees", () => {
    for (let seed = 0; seed < 20; seed++) {
      const { graph } = build(seed * 419 + 13, DIFFICULTIES[seed % 3], 3 + (seed % 5));
      const texts = [
        ...graph.clues.map((c) => ({ id: c.id, text: c.gist })),
        ...graph.cards.map((c) => ({ id: c.id, text: c.gist })),
      ];
      for (const { id, text } of texts) {
        expect(text, `${id} (seed ${seed})`).not.toMatch(/critical window/i);
        expect(text, `${id} (seed ${seed})`).not.toMatch(/nothing to do with the murder/i);
      }
      // The forensic card is observations only — never the verdict.
      const forensic = graph.clues.find((c) => c.id === "clue_forensic");
      if (forensic) expect(forensic.gist).not.toMatch(/\bmurder\b/i);
    }
  });
});
