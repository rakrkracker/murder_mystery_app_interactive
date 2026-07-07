// Compile + verify orchestration: the only entry point the generation
// pipeline (and tests) should use.

import type { MysteryGraph } from "@/lib/graph/types";
import { verifyFairPlay } from "@/lib/solve/fairplay";
import { compileGraph, type CompileParams, type DesignedRoles } from "./compiler";
import type { Concept } from "./concept";
import { dealHand, type StructureHand } from "./decks";
import { createRng } from "./random";

export { dealHand, createRng };
export type { CompileParams, Concept, DesignedRoles, StructureHand };

export class CompileError extends Error {
  constructor(public problems: string[]) {
    super(`mystery failed fair-play verification: ${problems.join(" | ")}`);
    this.name = "CompileError";
  }
}

export type BuildResult = {
  graph: MysteryGraph;
  roles: DesignedRoles;
  chainLength: number;
};

/**
 * Compile the logical core and prove it fair. Structural randomness is seeded,
 * so a verification failure is retried with a perturbed stream (different
 * killer/role draws) before giving up.
 */
export function buildMysteryGraph(concept: Concept, hand: StructureHand, params: CompileParams): BuildResult {
  let lastProblems: string[] = [];
  for (let attempt = 0; attempt < 5; attempt++) {
    const rng = createRng(params.seed + attempt * 1_000_003);
    const { graph, roles } = compileGraph(concept, hand, params, rng);
    const report = verifyFairPlay(graph, roles);
    if (report.ok) {
      graph.solution.steps = report.steps;
      graph.solution.minimalCardIds = roles.convictionCardIds;
      return { graph, roles, chainLength: report.chainLength };
    }
    lastProblems = report.problems;
  }
  throw new CompileError(lastProblems);
}
