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
});
