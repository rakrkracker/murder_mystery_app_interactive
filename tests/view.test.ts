// The reconstructed-timeline projection: starts with only the two dossier
// anchors, grows from unlocked account cards, and can NEVER surface the
// killer's true movements (their claims yes — their placements never).

import { describe, expect, it } from "vitest";
import { buildMysteryGraph, createRng, dealHand } from "@/lib/compile";
import { syntheticConcept } from "@/lib/compile/concept";
import { sessionTimeline } from "@/lib/play/view";
import type { Difficulty } from "@/lib/graph/types";

function build(seed: number, difficulty: Difficulty, suspectCount: number) {
  const rng = createRng(seed);
  const hand = dealHand(rng, difficulty, suspectCount);
  const concept = { ...syntheticConcept(suspectCount, hand), methodClass: hand.methodClass };
  return buildMysteryGraph(concept, hand, { difficulty, suspectCount, seed, tone: "classic" });
}

describe("sessionTimeline", () => {
  it("starts with only the death and discovery anchors", () => {
    const { graph } = build(101, "standard", 4);
    const tl = sessionTimeline(graph, []);
    const entries = tl.flatMap((s) => s.entries);
    expect(entries).toHaveLength(2);
    expect(entries.every((e) => e.kind === "anchor")).toBe(true);
    expect(tl.some((s) => s.id === graph.meta.murderSlotId)).toBe(true);
    expect(tl.some((s) => s.id === graph.meta.discoverySlotId)).toBe(true);
  });

  it("adds a suspect's claims once their account card unlocks — attributed, using CLAIMED locations", () => {
    const { graph } = build(202, "standard", 4);
    const killerId = graph.meta.killerId;
    const killer = graph.characters.find((c) => c.id === killerId)!;
    const tl = sessionTimeline(graph, [`card_account_${killerId}`]);
    const claimEntries = tl.flatMap((s) => s.entries).filter((e) => e.kind === "claim");
    expect(claimEntries.length).toBeGreaterThan(0);
    expect(claimEntries.every((e) => e.text.includes(killer.name))).toBe(true);
    // The killer's lie must be shown as claimed (quiet spot), never their true
    // placement (the opportunity location).
    const oppName = graph.locations.find((l) => l.id === graph.method.opportunityLocationId)!.name;
    const lie = graph.claims.find((c) => c.speakerId === killerId && !c.truthful)!;
    const claimedName = graph.locations.find((l) => l.id === lie.claimedLocationId)!.name;
    const lieSlot = tl.find((s) => s.id === lie.slotId)!;
    const killerEntry = lieSlot.entries.find((e) => e.kind === "claim" && e.text.includes(killer.name))!;
    expect(killerEntry.text).toContain(claimedName);
    expect(killerEntry.text).not.toContain(oppName);
  });

  it("flips a debunked liar to their admitted whereabouts", () => {
    const { graph, roles } = build(303, "standard", 4);
    const liar = roles.liarIds[0];
    const liarName = graph.characters.find((c) => c.id === liar)!.name;
    const tl = sessionTimeline(graph, [`card_account_${liar}`, `card_debunk_${liar}`]);
    const entries = tl.flatMap((s) => s.entries).filter((e) => e.text.includes(liarName));
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.every((e) => e.kind === "admission")).toBe(true);
    // Admissions show where they really were (the away spot), not the cover story.
    const real = graph.placements.find((p) => p.characterId === liar && p.slotId === graph.method.opportunityWindow[0])!;
    const realName = graph.locations.find((l) => l.id === real.locationId)!.name;
    expect(entries.some((e) => e.text.includes(realName))).toBe(true);
  });
});
