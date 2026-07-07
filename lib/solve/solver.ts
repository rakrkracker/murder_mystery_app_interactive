// The deduction engine. Given a MysteryGraph and a set of obtained cards, it
// computes what a careful player can ESTABLISH under fair-play trust rules,
// and who (if anyone) can be convicted. It is deliberately independent of the
// compiler: the compiler constructs, the solver verifies.
//
// Trust rules:
//   R1 — physical and document clues are trustworthy: their facts are established.
//   R2 — a testimony sighting is established if (a) a second, different witness
//        independently asserts a consistent sighting, or (b) the witness's own
//        placement for that slot is established (they are accounted for).
//   R3 — a suspect's own claims are never established by themselves.
// Established sightings establish the subject's placement. Fixpoint-iterated.

import type { Fact, InfoCard, MysteryGraph } from "@/lib/graph/types";

export type PlacementKnowledge = {
  characterId: string;
  slotId: string;
  locationId: string;
  viaCardIds: string[];
};

export type Exposure = {
  claimId: string;
  speakerId: string;
  slotId: string;
  claimedLocationId: string;
  actualLocationId: string;
  viaCardIds: string[];
};

export type SuspectVerdict = {
  suspectId: string;
  exonerated: boolean;
  exoneratedBy: "placement" | "means" | null;
  exonerationCardIds: string[];
  convictable: boolean;
  convictionCardIds: string[];
};

export type SolveResult = {
  establishedFactIds: Set<string>;
  placements: PlacementKnowledge[];
  exposures: Exposure[];
  verdicts: Record<string, SuspectVerdict>;
  /** The uniquely convictable suspect, or null. */
  convicted: string | null;
  forensicEstablished: boolean;
  forensicCardIds: string[];
};

export function solve(g: MysteryGraph, cards: InfoCard[]): SolveResult {
  const factById = new Map(g.facts.map((f) => [f.id, f]));
  const clueById = new Map(g.clues.map((c) => [c.id, c]));
  const cardsByClue = new Map<string, string[]>();
  for (const card of cards) {
    for (const clueId of card.clueIds) {
      const list = cardsByClue.get(clueId) ?? [];
      list.push(card.id);
      cardsByClue.set(clueId, list);
    }
  }

  const inScopeClues = [...cardsByClue.keys()].map((id) => clueById.get(id)!).filter(Boolean);

  // fact id -> minimal card provenance (first derivation wins)
  const established = new Map<string, string[]>();
  const provenance = (clueId: string) => cardsByClue.get(clueId) ?? [];

  // R1: physical/document clues.
  for (const clue of inScopeClues) {
    if (clue.kind === "testimony") continue;
    for (const fid of clue.assertsFactIds) {
      if (!established.has(fid)) established.set(fid, provenance(clue.id));
    }
  }

  // Placement knowledge from established placement facts + established sightings.
  const placementKnown = (): PlacementKnowledge[] => {
    const out: PlacementKnowledge[] = [];
    for (const [fid, via] of established) {
      const f = factById.get(fid);
      if (!f) continue;
      if (f.kind === "placement") {
        out.push({ characterId: f.characterId, slotId: f.slotId, locationId: f.locationId, viaCardIds: via });
      } else if (f.kind === "sighting") {
        out.push({ characterId: f.subjectId, slotId: f.slotId, locationId: f.locationId, viaCardIds: via });
      }
    }
    return out;
  };

  // R2 fixpoint: admit testimony sightings as their preconditions establish.
  let changed = true;
  while (changed) {
    changed = false;
    const placements = placementKnown();
    for (const clue of inScopeClues) {
      if (clue.kind !== "testimony") continue;
      for (const fid of clue.assertsFactIds) {
        if (established.has(fid)) continue;
        const f = factById.get(fid);
        if (!f) continue;
        // Motive/secret testimony: accepted as information (colors the notebook,
        // never drives a verdict — verdicts only use placement/sighting/means/staging).
        if (f.kind === "motive" || f.kind === "secret") {
          established.set(fid, provenance(clue.id));
          changed = true;
          continue;
        }
        if (f.kind !== "sighting") continue;
        // (a) independent second witness, consistent sighting
        const second = inScopeClues.find(
          (other) =>
            other.id !== clue.id &&
            other.kind === "testimony" &&
            other.speakerId !== clue.speakerId &&
            other.assertsFactIds.some((ofid) => {
              const of = factById.get(ofid);
              return (
                of?.kind === "sighting" &&
                of.subjectId === f.subjectId &&
                of.slotId === f.slotId &&
                of.locationId === f.locationId
              );
            }),
        );
        // (b) the witness themselves is accounted for at that slot
        const witnessGrounded = placements.find((p) => p.characterId === f.witnessId && p.slotId === f.slotId);
        if (second || witnessGrounded) {
          const via = [...provenance(clue.id), ...(second ? provenance(second.id) : witnessGrounded!.viaCardIds)];
          established.set(fid, [...new Set(via)]);
          changed = true;
        }
      }
    }
  }

  const placements = placementKnown();
  const knownAt = (characterId: string, slotId: string) =>
    placements.find((p) => p.characterId === characterId && p.slotId === slotId);

  // Exposed lies: on-record claims contradicted by established placements.
  const claimCards = new Map<string, string[]>();
  for (const card of cards) {
    for (const claimId of card.claimIds) {
      const list = claimCards.get(claimId) ?? [];
      list.push(card.id);
      claimCards.set(claimId, list);
    }
  }
  const exposures: Exposure[] = [];
  for (const claim of g.claims) {
    const via = claimCards.get(claim.id);
    if (!via) continue; // the claim hasn't been heard yet
    const actual = knownAt(claim.speakerId, claim.slotId);
    if (actual && actual.locationId !== claim.claimedLocationId) {
      exposures.push({
        claimId: claim.id,
        speakerId: claim.speakerId,
        slotId: claim.slotId,
        claimedLocationId: claim.claimedLocationId,
        actualLocationId: actual.locationId,
        viaCardIds: [...new Set([...via, ...actual.viaCardIds])],
      });
    }
  }

  // Forensic requirement (non-immediate methods): the method window/staging
  // must be established before opportunity reasoning is available.
  const needsForensic = g.method.class !== "immediate-contact";
  const stagingEntry = [...established.entries()].find(([fid]) => factById.get(fid)?.kind === "staging");
  const forensicEstablished = !needsForensic || !!stagingEntry;
  const forensicCardIds = stagingEntry ? stagingEntry[1] : [];

  // Means knowledge.
  const meansOf = (characterId: string): { has: boolean; via: string[] } | null => {
    for (const [fid, via] of established) {
      const f = factById.get(fid) as Extract<Fact, { kind: "means-access" }> | undefined;
      if (f?.kind === "means-access" && f.characterId === characterId && f.itemId === g.method.meansItemId) {
        return { has: f.has, via };
      }
    }
    return null;
  };

  // Verdicts.
  const windowSlots = g.method.opportunityWindow;
  const oppLoc = g.method.opportunityLocationId;
  const verdicts: Record<string, SuspectVerdict> = {};
  for (const c of g.characters) {
    if (c.isVictim) continue;
    const means = meansOf(c.id);
    const atWindow = windowSlots.map((slot) => knownAt(c.id, slot));
    const excludedAll = atWindow.every((p) => p && p.locationId !== oppLoc);
    const atOpp = atWindow.find((p) => p && p.locationId === oppLoc);
    const exposure = exposures.find((e) => e.speakerId === c.id);

    const exoneratedByPlacement = excludedAll && atWindow.length > 0;
    const exoneratedByMeans = means !== null && !means.has;
    const convictable =
      !!means?.has && !!atOpp && !!exposure && forensicEstablished;

    verdicts[c.id] = {
      suspectId: c.id,
      exonerated: exoneratedByPlacement || exoneratedByMeans,
      exoneratedBy: exoneratedByPlacement ? "placement" : exoneratedByMeans ? "means" : null,
      exonerationCardIds: exoneratedByPlacement
        ? [...new Set(atWindow.flatMap((p) => p?.viaCardIds ?? []))]
        : exoneratedByMeans
          ? means!.via
          : [],
      convictable,
      convictionCardIds: convictable
        ? [...new Set([...means!.via, ...atOpp!.viaCardIds, ...exposure!.viaCardIds, ...forensicCardIds])]
        : [],
    };
  }

  const convictables = Object.values(verdicts).filter((v) => v.convictable && !v.exonerated);
  const convicted = convictables.length === 1 ? convictables[0].suspectId : null;

  return {
    establishedFactIds: new Set(established.keys()),
    placements,
    exposures,
    verdicts,
    convicted,
    forensicEstablished,
    forensicCardIds,
  };
}
