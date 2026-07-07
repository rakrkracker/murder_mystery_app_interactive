// Typed accessors and integrity checks over a MysteryGraph.

import type {
  CharacterNode,
  Clue,
  Fact,
  InfoCard,
  MysteryGraph,
  Placement,
} from "./types";

export function generateEntityId(prefix: string, label: string): string {
  const slug = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `${prefix}_${slug}`;
}

export function characterById(g: MysteryGraph, id: string): CharacterNode {
  const c = g.characters.find((c) => c.id === id);
  if (!c) throw new Error(`unknown character ${id}`);
  return c;
}

export function suspects(g: MysteryGraph): CharacterNode[] {
  return g.characters.filter((c) => !c.isVictim);
}

export function victim(g: MysteryGraph): CharacterNode {
  const v = g.characters.find((c) => c.isVictim);
  if (!v) throw new Error("graph has no victim");
  return v;
}

export function killer(g: MysteryGraph): CharacterNode {
  const k = g.characters.find((c) => c.isKiller);
  if (!k) throw new Error("graph has no killer");
  return k;
}

export function factById(g: MysteryGraph, id: string): Fact {
  const f = g.facts.find((f) => f.id === id);
  if (!f) throw new Error(`unknown fact ${id}`);
  return f;
}

export function clueById(g: MysteryGraph, id: string): Clue {
  const c = g.clues.find((c) => c.id === id);
  if (!c) throw new Error(`unknown clue ${id}`);
  return c;
}

export function cardById(g: MysteryGraph, id: string): InfoCard {
  const c = g.cards.find((c) => c.id === id);
  if (!c) throw new Error(`unknown card ${id}`);
  return c;
}

export function placementOf(g: MysteryGraph, characterId: string, slotId: string): Placement {
  const p = g.placements.find((p) => p.characterId === characterId && p.slotId === slotId);
  if (!p) throw new Error(`no placement for ${characterId} at ${slotId}`);
  return p;
}

/** Cards obtainable in v1 play: dossier + character cards not gated behind `never`. */
export function obtainableCards(g: MysteryGraph): InfoCard[] {
  return g.cards.filter((c) => c.policy.type !== "never");
}

/** Every ID cross-reference in the graph must resolve. Throws on the first break. */
export function assertIntegrity(g: MysteryGraph): void {
  const charIds = new Set(g.characters.map((c) => c.id));
  const locIds = new Set(g.locations.map((l) => l.id));
  const slotIds = new Set(g.slots.map((s) => s.id));
  const itemIds = new Set(g.items.map((i) => i.id));
  const factIds = new Set(g.facts.map((f) => f.id));
  const clueIds = new Set(g.clues.map((c) => c.id));
  const claimIds = new Set(g.claims.map((c) => c.id));
  const cardIds = new Set(g.cards.map((c) => c.id));

  const req = (ok: boolean, msg: string) => {
    if (!ok) throw new Error(`graph integrity: ${msg}`);
  };

  req(charIds.has(g.meta.victimId), `victim ${g.meta.victimId}`);
  req(charIds.has(g.meta.killerId), `killer ${g.meta.killerId}`);
  req(slotIds.has(g.meta.murderSlotId), `murder slot ${g.meta.murderSlotId}`);
  req(locIds.has(g.meta.murderLocationId), `murder location ${g.meta.murderLocationId}`);
  req(itemIds.has(g.method.meansItemId), `means item ${g.method.meansItemId}`);
  req(locIds.has(g.method.opportunityLocationId), `opportunity location`);
  for (const s of g.method.opportunityWindow) req(slotIds.has(s), `window slot ${s}`);
  for (const id of g.method.meansAccessIds) req(charIds.has(id), `means access ${id}`);

  for (const p of g.placements) {
    req(charIds.has(p.characterId), `placement char ${p.characterId}`);
    req(slotIds.has(p.slotId), `placement slot ${p.slotId}`);
    req(locIds.has(p.locationId), `placement loc ${p.locationId}`);
  }
  for (const f of g.facts) {
    if (f.kind === "placement")
      req(charIds.has(f.characterId) && slotIds.has(f.slotId) && locIds.has(f.locationId), `fact ${f.id}`);
    if (f.kind === "sighting")
      req(
        charIds.has(f.witnessId) && charIds.has(f.subjectId) && slotIds.has(f.slotId) && locIds.has(f.locationId),
        `fact ${f.id}`,
      );
    if (f.kind === "means-access") req(charIds.has(f.characterId) && itemIds.has(f.itemId), `fact ${f.id}`);
    if (f.kind === "motive") req(charIds.has(f.characterId), `fact ${f.id}`);
    if (f.kind === "secret") req(charIds.has(f.characterId), `fact ${f.id}`);
  }
  for (const c of g.claims) {
    req(charIds.has(c.speakerId) && slotIds.has(c.slotId) && locIds.has(c.claimedLocationId), `claim ${c.id}`);
  }
  for (const c of g.clues) {
    for (const fid of c.assertsFactIds) req(factIds.has(fid), `clue ${c.id} fact ${fid}`);
    if (c.kind === "testimony") req(!!c.speakerId && charIds.has(c.speakerId), `clue ${c.id} speaker`);
  }
  for (const card of g.cards) {
    for (const cid of card.clueIds) req(clueIds.has(cid), `card ${card.id} clue ${cid}`);
    for (const cid of card.claimIds) req(claimIds.has(cid), `card ${card.id} claim ${cid}`);
    if (card.holder.type === "character") req(charIds.has(card.holder.characterId), `card ${card.id} holder`);
  }
  for (const rh of g.redHerrings) {
    req(charIds.has(rh.suspectId), `red herring ${rh.id}`);
    for (const id of [...rh.supportCardIds, ...rh.debunkCardIds]) req(cardIds.has(id), `red herring card ${id}`);
  }
  for (const step of g.solution.steps) {
    req(charIds.has(step.subjectId), `solution step ${step.id}`);
    for (const id of step.requiredCardIds) req(cardIds.has(id), `solution step card ${id}`);
  }
  for (const id of g.solution.minimalCardIds) req(cardIds.has(id), `minimal card ${id}`);

  // Exactly one victim, exactly one killer, killer ≠ victim.
  req(g.characters.filter((c) => c.isVictim).length === 1, "exactly one victim");
  req(g.characters.filter((c) => c.isKiller).length === 1, "exactly one killer");
  req(g.meta.killerId !== g.meta.victimId, "killer is not the victim");

  // Complete placement grid: every character × slot.
  for (const c of g.characters) {
    for (const s of g.slots) {
      req(
        g.placements.some((p) => p.characterId === c.id && p.slotId === s.id),
        `missing placement ${c.id}@${s.id}`,
      );
    }
  }

  // Truth discipline: physical/document clues assert only true facts.
  for (const clue of g.clues) {
    if (clue.kind !== "testimony") {
      for (const fid of clue.assertsFactIds) {
        const f = g.facts.find((f) => f.id === fid);
        req(!!f && f.isTrue, `non-testimony clue ${clue.id} asserts false fact`);
      }
    }
  }
}
