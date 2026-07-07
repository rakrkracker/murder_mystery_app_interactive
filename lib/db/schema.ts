import { sqliteTable, text, integer } from "drizzle-orm/sqlite-core";
import { sql } from "drizzle-orm";

const now = sql`(unixepoch() * 1000)`;

export const mysteries = sqliteTable("mysteries", {
  id: text("id").primaryKey(),
  title: text("title"),
  status: text("status", {
    enum: ["generating", "paused", "ready", "failed"],
  }).notNull(),
  // User parameters: setting, difficulty, suspectCount, tone, era, seed, modelSource
  params: text("params", { mode: "json" }).notNull(),
  seed: integer("seed").notNull(),
  // Resumable checkpoint: { step, concept?, graph?, prose?, styleCapsule? }
  checkpoint: text("checkpoint", { mode: "json" }),
  // Final validated information graph (null until generation completes)
  graph: text("graph", { mode: "json" }),
  bible: text("bible"),
  error: text("error"),
  createdAt: integer("created_at").notNull().default(now),
  updatedAt: integer("updated_at").notNull().default(now),
});

export const generationEvents = sqliteTable("generation_events", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  mysteryId: text("mystery_id").notNull(),
  step: text("step").notNull(),
  level: text("level", { enum: ["info", "detail", "warn", "error"] })
    .notNull()
    .default("info"),
  message: text("message").notNull(),
  createdAt: integer("created_at").notNull().default(now),
});

export const llmCalls = sqliteTable("llm_calls", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  mysteryId: text("mystery_id"),
  sessionId: text("session_id"),
  role: text("role").notNull(),
  purpose: text("purpose").notNull(),
  provider: text("provider").notNull(),
  model: text("model").notNull(),
  promptTokens: integer("prompt_tokens"),
  completionTokens: integer("completion_tokens"),
  durationMs: integer("duration_ms").notNull(),
  attempt: integer("attempt").notNull().default(1),
  ok: integer("ok", { mode: "boolean" }).notNull(),
  error: text("error"),
  createdAt: integer("created_at").notNull().default(now),
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  mysteryId: text("mystery_id").notNull(),
  status: text("status", { enum: ["active", "solved", "failed"] })
    .notNull()
    .default("active"),
  // { pressure: { [charId]: { [topic]: count } }, unlockedCardIds: string[], playerNotes: string }
  state: text("state", { mode: "json" }).notNull(),
  createdAt: integer("created_at").notNull().default(now),
  updatedAt: integer("updated_at").notNull().default(now),
});

export const chatMessages = sqliteTable("chat_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sessionId: text("session_id").notNull(),
  characterId: text("character_id").notNull(),
  sender: text("sender", { enum: ["player", "character"] }).notNull(),
  content: text("content").notNull(),
  // { deterministicPass, judgePass, retries, citedIssue? }
  guard: text("guard", { mode: "json" }),
  createdAt: integer("created_at").notNull().default(now),
});

export const revealedFacts = sqliteTable("revealed_facts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sessionId: text("session_id").notNull(),
  cardId: text("card_id").notNull(),
  characterId: text("character_id"),
  summary: text("summary").notNull(),
  createdAt: integer("created_at").notNull().default(now),
});

export const accusations = sqliteTable("accusations", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  sessionId: text("session_id").notNull(),
  accusedId: text("accused_id").notNull(),
  selectedCardIds: text("selected_card_ids", { mode: "json" }).notNull(),
  reasoning: text("reasoning"),
  // { outcome: "win"|"partial"|"loss", coveredStepIds, missingStepIds, notes }
  verdict: text("verdict", { mode: "json" }).notNull(),
  createdAt: integer("created_at").notNull().default(now),
});
