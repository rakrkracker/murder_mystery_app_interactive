// Fair-play verification: proves the compiled graph is uniquely solvable,
// reachable through v1 play, shortcut-free, and that red herrings mislead
// then resolve. Also derives the human-readable solution steps.

import type { MysteryGraph, SolutionStep } from "@/lib/graph/types";
import { assertIntegrity, obtainableCards } from "@/lib/graph/graph";
import type { DesignedRoles } from "@/lib/compile/compiler";
import { DIFFICULTY } from "@/lib/compile/decks";
import { solve } from "./solver";
import { fixArticles } from "@/lib/text";

export type FairPlayReport = {
  ok: boolean;
  problems: string[];
  chainLength: number;
  steps: SolutionStep[];
};

function subsetsUpTo<T>(arr: T[], maxSize: number): T[][] {
  const out: T[][] = [];
  const recurse = (start: number, current: T[]) => {
    if (current.length > 0) out.push([...current]);
    if (current.length >= maxSize) return;
    for (let i = start; i < arr.length; i++) {
      current.push(arr[i]);
      recurse(i + 1, current);
      current.pop();
    }
  };
  recurse(0, []);
  return out;
}

export function verifyFairPlay(g: MysteryGraph, roles: DesignedRoles): FairPlayReport {
  const problems: string[] = [];
  const cfg = DIFFICULTY[g.meta.difficulty];
  const killerId = roles.killerId;
  const name = (id: string) => g.characters.find((c) => c.id === id)?.name ?? id;
  const cardById = new Map(g.cards.map((c) => [c.id, c]));

  try {
    assertIntegrity(g);
  } catch (e) {
    problems.push(e instanceof Error ? e.message : String(e));
  }

  const obtainable = obtainableCards(g);

  // 1. Unique solution at full information.
  const full = solve(g, obtainable);
  if (full.convicted !== killerId) {
    problems.push(
      `full information does not uniquely convict the killer (got ${full.convicted ?? "nobody"})`,
    );
  }
  for (const c of g.characters) {
    if (c.isVictim || c.id === killerId) continue;
    if (!full.verdicts[c.id]?.exonerated) {
      problems.push(`innocent ${name(c.id)} is not exonerated at full information`);
    }
  }
  if (full.verdicts[killerId]?.exonerated) {
    problems.push(`the killer is exonerated at full information`);
  }

  // 2. The designed conviction chain works on its own.
  const chainCards = roles.convictionCardIds.map((id) => cardById.get(id)!).filter(Boolean);
  const chainSolve = solve(g, chainCards);
  const chainVerdict = chainSolve.verdicts[killerId];
  if (!chainVerdict?.convictable || chainVerdict.exonerated) {
    problems.push(`designed conviction chain does not convict the killer`);
  }
  const chainLength = roles.convictionCardIds.length;
  if (chainLength < cfg.chainMin) {
    problems.push(`conviction chain too short: ${chainLength} < ${cfg.chainMin}`);
  }

  // 3. No shortcut: no smaller subset of killer-relevant cards convicts.
  const relevant = obtainable.filter((card) => {
    if (roles.convictionCardIds.includes(card.id)) return true;
    const clues = card.clueIds.map((id) => g.clues.find((c) => c.id === id)!);
    const aboutKiller = clues.some((clue) =>
      clue.assertsFactIds.some((fid) => {
        const f = g.facts.find((f) => f.id === fid)!;
        return (
          (f.kind === "placement" && f.characterId === killerId) ||
          (f.kind === "sighting" && f.subjectId === killerId) ||
          (f.kind === "means-access" && f.characterId === killerId) ||
          f.kind === "staging"
        );
      }),
    );
    const killerClaims = card.claimIds.some((id) => g.claims.find((c) => c.id === id)?.speakerId === killerId);
    return aboutKiller || killerClaims;
  });
  for (const subset of subsetsUpTo(relevant, cfg.chainMin - 1)) {
    const r = solve(g, subset);
    const v = r.verdicts[killerId];
    if (v?.convictable && !v.exonerated) {
      problems.push(
        `shortcut: cards [${subset.map((c) => c.id).join(", ")}] (${subset.length} < ${cfg.chainMin}) convict the killer`,
      );
      break;
    }
  }

  // 4. Reachability of essential cards.
  const essential = new Set<string>([
    ...roles.convictionCardIds,
    ...Object.values(roles.exonerationCards).flat(),
    ...g.redHerrings.flatMap((rh) => [...rh.supportCardIds, ...rh.debunkCardIds]),
  ]);
  for (const id of essential) {
    const card = cardById.get(id);
    if (!card) problems.push(`essential card ${id} missing`);
    else if (card.policy.type === "never") problems.push(`essential card ${id} is unobtainable`);
  }

  // 5. No turn-zero spoiler: nothing freely visible at the start (dossier +
  // freely) may place the killer inside the opportunity window, report a
  // sighting of them there, or carry their claims — that evidence must be
  // earned in play or the case is pre-solved before the first question.
  for (const card of g.cards) {
    if (card.holder.type !== "dossier" || card.policy.type !== "freely") continue;
    const clues = card.clueIds.map((id) => g.clues.find((c) => c.id === id)!).filter(Boolean);
    const implicates = clues.some((clue) =>
      clue.assertsFactIds.some((fid) => {
        const f = g.facts.find((f) => f.id === fid)!;
        return (
          (f.kind === "placement" && f.characterId === killerId && g.method.opportunityWindow.includes(f.slotId)) ||
          (f.kind === "sighting" && f.subjectId === killerId && g.method.opportunityWindow.includes(f.slotId))
        );
      }),
    );
    const killerClaims = card.claimIds.some((id) => g.claims.find((c) => c.id === id)?.speakerId === killerId);
    if (implicates || killerClaims) {
      problems.push(`turn-zero spoiler: freely-visible dossier card ${card.id} implicates the killer before play begins`);
    }
  }

  // 6. Red herrings mislead, then resolve.
  const dossier = obtainable.filter((c) => c.holder.type === "dossier");
  for (const rh of g.redHerrings) {
    const support = rh.supportCardIds.map((id) => cardById.get(id)!).filter(Boolean);
    const debunk = rh.debunkCardIds.map((id) => cardById.get(id)!).filter(Boolean);
    const during = solve(g, [...dossier, ...support]);
    if (during.verdicts[rh.suspectId]?.exonerated) {
      problems.push(`red herring on ${name(rh.suspectId)} never misleads (already exonerated by its own support)`);
    }
    const after = solve(g, [...dossier, ...support, ...debunk]);
    if (!after.verdicts[rh.suspectId]?.exonerated) {
      problems.push(`red herring on ${name(rh.suspectId)} cannot be debunked`);
    }
  }

  const steps = problems.length === 0 ? buildSolutionSteps(g, roles) : [];
  return { ok: problems.length === 0, problems, chainLength, steps };
}

export function buildSolutionSteps(g: MysteryGraph, roles: DesignedRoles): SolutionStep[] {
  const name = (id: string) => g.characters.find((c) => c.id === id)?.name ?? id;
  const locName = (id: string) => g.locations.find((l) => l.id === id)?.name ?? id;
  const slotLabel = (id: string) => g.slots.find((s) => s.id === id)?.label ?? id;
  const item = g.items.find((i) => i.id === g.method.meansItemId)!;
  // Step texts are player-visible (reveal, accusation verdict): speak in clock
  // times, not in compiler terms like "the critical window".
  const w = g.method.opportunityWindow;
  const lastW = g.slots.find((s) => s.id === w[w.length - 1]);
  const afterW = g.slots.find((s) => s.index === (lastW?.index ?? g.slots.length - 2) + 1) ?? g.slots[g.slots.length - 1];
  const windowSpan = `from ${slotLabel(w[0])} until ${afterW.label}`;
  const steps: SolutionStep[] = [];
  let n = 0;
  const add = (kind: SolutionStep["kind"], subjectId: string, text: string, requiredCardIds: string[]) =>
    steps.push({ id: `step_${++n}`, kind, subjectId, text: fixArticles(text), requiredCardIds: [...new Set(requiredCardIds)] });

  const forensicCard = g.cards.find((c) => c.id === "card_dossier_forensic");
  if (forensicCard) {
    add(
      "opportunity",
      g.meta.victimId,
      `Read the examiner's findings for what they mean: ${
        g.facts.find((f) => f.kind === "staging")?.kind === "staging"
          ? (g.facts.find((f) => f.kind === "staging") as Extract<(typeof g.facts)[number], { kind: "staging" }>).detail
          : "the scene is not what it first appeared"
      }.`,
      [forensicCard.id],
    );
  }

  add(
    "means",
    roles.killerId,
    `Establish who could have handled the ${item.name}: only ${g.method.meansAccessIds.map(name).join(", ")}.`,
    ["card_means_list"],
  );

  for (const [innocentId, cards] of Object.entries(roles.exonerationCards)) {
    const via = roles.liarIds.includes(innocentId)
      ? `their real whereabouts, once they come clean, put them at the ${locName(
          g.placements.find((p) => p.characterId === innocentId && p.slotId === g.method.opportunityWindow[0])!.locationId,
        )} — nowhere near the ${locName(g.method.opportunityLocationId)}`
      : cards.includes("card_means_list")
        ? `they never had access to the ${item.name}`
        : `hard evidence places them elsewhere ${windowSpan}`;
    add("exonerate", innocentId, `Clear ${name(innocentId)}: ${via}.`, cards);
  }

  for (const rh of g.redHerrings) {
    add(
      "debunk",
      rh.suspectId,
      `Resolve the false trail around ${name(rh.suspectId)}: ${rh.summary}`,
      [...rh.supportCardIds, ...rh.debunkCardIds],
    );
  }

  const oppCards = roles.convictionCardIds.filter(
    (id) => id !== "card_means_list" && id !== `card_account_${roles.killerId}` && id !== "card_dossier_forensic",
  );
  add(
    "opportunity",
    roles.killerId,
    `Place ${name(roles.killerId)} at the ${locName(g.method.opportunityLocationId)} at ${slotLabel(
      roles.killerActSlotId,
    )} — the very place and hour in question.`,
    oppCards,
  );

  add(
    "expose-lie",
    roles.killerId,
    `${name(roles.killerId)} claims to have been at the ${locName(
      g.claims.find((c) => c.speakerId === roles.killerId && !c.truthful)!.claimedLocationId,
    )} — contradicted by the evidence above. Alone among the suspects, their account cannot be reconciled.`,
    [`card_account_${roles.killerId}`, ...oppCards],
  );

  add(
    "conviction",
    roles.killerId,
    `Means, opportunity, and a broken alibi converge on ${name(roles.killerId)} — no other suspect survives all three tests.`,
    roles.convictionCardIds,
  );

  return steps;
}
