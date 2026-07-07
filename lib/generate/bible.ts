// Deterministic bible assembly. Every fact comes straight from the graph;
// prose sections (briefing, reveal) were validated during generation.

import type { MysteryGraph } from "@/lib/graph/types";
import { fixArticles } from "@/lib/text";

export function assembleBible(g: MysteryGraph): string {
  const name = (id: string) => g.characters.find((c) => c.id === id)?.name ?? id;
  const locName = (id: string) => g.locations.find((l) => l.id === id)?.name ?? id;
  const killer = g.characters.find((c) => c.isKiller)!;
  const victim = g.characters.find((c) => c.isVictim)!;
  const suspects = g.characters.filter((c) => !c.isVictim);
  const meansItem = g.items.find((i) => i.id === g.method.meansItemId)!;

  const timelineTable = [
    `| Time | ${g.characters.map((c) => c.name).join(" | ")} |`,
    `|---|${g.characters.map(() => "---").join("|")}|`,
    ...g.slots.map(
      (slot) =>
        `| ${slot.label} | ${g.characters
          .map((c) => locName(g.placements.find((p) => p.characterId === c.id && p.slotId === slot.id)!.locationId))
          .join(" | ")} |`,
    ),
  ].join("\n");

  const policyLabel = (card: (typeof g.cards)[number]) => {
    switch (card.policy.type) {
      case "freely":
        return "volunteered";
      case "ifAskedAbout":
        return `if asked about: ${card.policy.topics.join(", ")}`;
      case "underPressure":
        return `under pressure (${card.policy.threshold}+) on: ${card.policy.topics.join(", ")}`;
      case "never":
        return "never revealed";
    }
  };
  const holderLabel = (card: (typeof g.cards)[number]) =>
    card.holder.type === "dossier" ? "Initial dossier" : name(card.holder.characterId);

  return fixArticles(`# ${g.meta.title} — Mystery Bible

> **FULL SPOILERS.** Setting: ${g.meta.setting.place}, ${g.meta.setting.era} · Tone: ${g.meta.tone} · Difficulty: ${g.meta.difficulty} · Suspects: ${g.meta.suspectCount} · Seed: ${g.meta.seed}

## The Truth

**${killer.name}** killed **${victim.name}**. ${g.method.flavor}

- Method class: ${g.method.class}${g.method.stagedNarrative ? ` (staged as: ${g.method.stagedNarrative})` : ""}
- Means: ${meansItem.name} (kept in the ${locName(meansItem.locationId ?? "")})
- Acted at the ${locName(g.method.opportunityLocationId)}; body found in the ${locName(g.meta.murderLocationId)}
- Motive: ${g.motives.find((m) => m.characterId === killer.id)?.summary}
- Structure dealt: ${g.meta.structureHand.murderStructure} / twist: ${g.meta.structureHand.twist}

## Case Briefing (player-facing)

${g.prose?.briefing ?? "_not yet written_"}

## The Victim

**${victim.name}**, ${victim.role}. ${victim.bio}

${g.prose?.victimProfile ?? ""}

## The Cast

${suspects
  .map((c) => {
    const motive = g.motives.find((m) => m.characterId === c.id);
    const secret = g.secrets.find((s) => s.characterId === c.id);
    return `### ${c.name} — ${c.role}${c.isKiller ? "  ⟵ THE KILLER" : ""}

- Relationship to victim: ${c.relationshipToVictim}
- Motive: ${motive?.summary}
- Secret: ${secret?.summary}
- Personality: ${c.personality}
- Voice: ${c.voiceSheet}
- Bio: ${c.bio}`;
  })
  .join("\n\n")}

## The World

${g.locations.map((l) => `- **${l.name}** — ${l.description || l.hint}`).join("\n")}

Items: ${g.items.map((i) => `**${i.name}** (${i.kind}) — ${i.description}`).join("; ")}

## True Timeline

${timelineTable}

Murder window: ${g.method.opportunityWindow.map((s) => g.slots.find((x) => x.id === s)?.label).join(", ")} at the ${locName(g.method.opportunityLocationId)}.

## On-Record Accounts (claims)

${g.claims
  .map(
    (c) =>
      `- ${name(c.speakerId)} claims: ${locName(c.claimedLocationId)} at ${g.slots.find((s) => s.id === c.slotId)?.label} — ${
        c.truthful ? "TRUE" : "**LIE**"
      }${c.lieReasonSecretId ? " (covering their secret)" : c.truthful ? "" : " (covering the murder)"}`,
  )
  .join("\n")}

## Information Cards

| Card | Held by | Revealed | Content |
|---|---|---|---|
${g.cards.map((c) => `| ${c.id} | ${holderLabel(c)} | ${policyLabel(c)} | ${c.gist.replace(/\|/g, "/")} |`).join("\n")}

## Red Herrings

${g.redHerrings
  .map(
    (rh) =>
      `- **${name(rh.suspectId)}** — ${rh.summary}\n  - Supported by: ${rh.supportCardIds.join(", ")}\n  - Debunked by: ${rh.debunkCardIds.join(", ")}`,
  )
  .join("\n")}

## Solution — the deduction chain (${g.solution.minimalCardIds.length} cards minimum)

${g.solution.steps.map((s, i) => `${i + 1}. **[${s.kind}]** ${s.text}\n   _requires: ${s.requiredCardIds.join(", ")}_`).join("\n")}

## Reveal Narrative

${g.prose?.revealNarrative ?? "_not yet written_"}
`);
}
