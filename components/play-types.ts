// Shared client-side types for the play experience (chat, accusation, reveal).

export type Message = {
  id: number;
  characterId: string;
  sender: "player" | "character";
  content: string;
};

export type NotebookEntry = {
  id: number;
  cardId: string;
  characterId: string | null;
  summary: string;
};

export type Progress = {
  exonerated: number;
  suspects: number;
  convictionReady: boolean;
};

export type TimelineEntry = { kind: "anchor" | "claim" | "admission"; text: string };
export type TimelineSlot = { id: string; time: string; entries: TimelineEntry[] };

export type SessionData = {
  status: "active" | "solved" | "failed";
  messages: Message[];
  notebook: NotebookEntry[];
  progress: Progress | null;
  timeline: TimelineSlot[] | null;
  reveal?: RevealData | null;
};

export type RevealData = {
  outcome: "win" | "partial" | "loss";
  headline: string;
  detail: string;
  missingStepTexts: string[];
  reveal: string;
  accusedName: string;
  killerName: string;
};
