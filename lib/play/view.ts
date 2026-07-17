// Player-safe projections of the graph. The full graph NEVER leaves the
// server during play — these views are the only shapes the client sees.

import type { MysteryGraph } from "@/lib/graph/types";
import { fixArticles } from "@/lib/text";

export type PlayerSuspect = {
  id: string;
  name: string;
  role: string;
  relationshipToVictim: string;
  demeanor: string;
};

export type PlayerDossierEntry = {
  cardId: string;
  gist: string;
  details: string[];
};

export type PlayerView = {
  title: string;
  setting: { place: string; era: string; atmosphere: string };
  tone: string;
  difficulty: string;
  briefing: string;
  victim: { name: string; role: string; profile: string };
  suspects: PlayerSuspect[];
  locations: { id: string; name: string; description: string }[];
  dossier: PlayerDossierEntry[];
};

export function playerView(g: MysteryGraph): PlayerView {
  const victim = g.characters.find((c) => c.isVictim)!;
  return {
    title: g.meta.title,
    setting: g.meta.setting,
    tone: g.meta.tone,
    difficulty: g.meta.difficulty,
    briefing: g.prose?.briefing ?? "",
    victim: { name: victim.name, role: victim.role, profile: g.prose?.victimProfile ?? victim.bio },
    suspects: g.characters
      .filter((c) => !c.isVictim)
      .map((c) => ({
        id: c.id,
        name: c.name,
        role: c.role,
        relationshipToVictim: c.relationshipToVictim,
        demeanor: c.demeanor,
      })),
    locations: g.locations.map((l) => ({ id: l.id, name: l.name, description: l.description })),
    dossier: g.cards
      .filter((c) => c.holder.type === "dossier" && c.policy.type === "freely")
      .map((card) => ({
        cardId: card.id,
        gist: card.gist,
        details: card.clueIds.map((id) => {
          const clue = g.clues.find((c) => c.id === id)!;
          return clue.description || clue.gist;
        }),
      })),
  };
}

export type TimelineEntry = { kind: "anchor" | "claim" | "admission"; text: string };
export type TimelineSlot = { id: string; time: string; entries: TimelineEntry[] };

/**
 * The detective's reconstructed timeline. Nothing is known up front except the
 * two anchors public from the dossier (estimated death, discovery); suspects'
 * claimed whereabouts appear only once their account cards unlock — attributed
 * testimony, possibly lies. True placements are read ONLY for characters whose
 * coming-clean card is unlocked (their admitted truth); the killer has no such
 * card, so their real movements can never surface here.
 */
export function sessionTimeline(g: MysteryGraph, unlockedCardIds: string[]): TimelineSlot[] {
  const unlocked = new Set(unlockedCardIds);
  const locName = (id: string) => g.locations.find((l) => l.id === id)?.name ?? id;
  const bySlot = new Map<string, TimelineEntry[]>();
  const push = (slotId: string, e: TimelineEntry) => {
    if (!bySlot.has(slotId)) bySlot.set(slotId, []);
    bySlot.get(slotId)!.push({ ...e, text: fixArticles(e.text) });
  };

  push(g.meta.murderSlotId, { kind: "anchor", text: "Death, by the examiner's estimate" });
  push(g.meta.discoverySlotId, { kind: "anchor", text: `Body discovered in the ${locName(g.meta.murderLocationId)}` });

  for (const c of g.characters) {
    if (c.isVictim) continue;
    if (unlocked.has(`card_debunk_${c.id}`)) {
      for (const cl of g.claims.filter((x) => x.speakerId === c.id)) {
        const real = g.placements.find((p) => p.characterId === c.id && p.slotId === cl.slotId);
        if (real) push(cl.slotId, { kind: "admission", text: `${locName(real.locationId)} — ${c.name}, revising their earlier account` });
      }
      continue;
    }
    if (!unlocked.has(`card_account_${c.id}`)) continue;
    for (const cl of g.claims.filter((x) => x.speakerId === c.id)) {
      push(cl.slotId, { kind: "claim", text: `${locName(cl.claimedLocationId)} — per ${c.name}` });
    }
  }

  // Split guards graphs compiled before labels became bare clock times
  // ("11:00 PM — Desert Dreams and Disquiet" → "11:00 PM").
  return g.slots.filter((s) => bySlot.has(s.id)).map((s) => ({ id: s.id, time: s.label.split("—")[0].trim(), entries: bySlot.get(s.id)! }));
}
