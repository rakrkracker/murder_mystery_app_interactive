// Player-safe projections of the graph. The full graph NEVER leaves the
// server during play — these views are the only shapes the client sees.

import type { MysteryGraph } from "@/lib/graph/types";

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
  slots: { id: string; label: string }[];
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
    slots: g.slots.map((s) => ({ id: s.id, label: s.label })),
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
