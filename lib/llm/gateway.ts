// The single entry point for every LLM call in the app.
// Handles: one pinned model per role (NO fallback chains — failures surface as
// descriptive errors), local rate limiting with priority, pacing (background
// calls wait out short provider 429/503s on the same pinned model), robust
// structured output (schema-in-prompt + salvage parse + one feedback retry),
// and per-attempt telemetry.

import { APICallError, generateText } from "ai";
import { z } from "zod";
import { db, tables } from "@/lib/db";
import { isProviderConfigured, modelForRole, type LlmRole, type ModelRef, type ModelSource } from "./config";
import { classifyProviderError } from "./errors";
import { modelFor } from "./providers";
import { acquire, exhaustDaily, penalize, type Priority } from "./rate-limiter";

export type CallMeta = {
  role: LlmRole;
  purpose: string;
  mysteryId?: string;
  sessionId?: string;
  source?: ModelSource;
  priority?: Priority;
};

export type ChatTurnMessage = { role: "user" | "assistant"; content: string };

export type TextOpts = {
  system?: string;
  /** Plain text prompt. Provide either `prompt` or `messages`, not both. */
  prompt?: string;
  /** Multi-turn conversation. Provide either `prompt` or `messages`, not both. */
  messages?: ChatTurnMessage[];
  temperature?: number;
  maxOutputTokens?: number;
  stopSequences?: string[];
};

export class LlmCallError extends Error {
  constructor(
    public readonly role: LlmRole,
    public readonly ref: ModelRef,
    cause: string,
  ) {
    super(`LLM call failed (${role} → ${ref.provider}:${ref.model}): ${cause}`);
    this.name = "LlmCallError";
  }
}

type Usage = { inputTokens?: number; outputTokens?: number };

function logCall(
  meta: CallMeta,
  ref: ModelRef,
  attempt: number,
  startedAt: number,
  ok: boolean,
  usage?: Usage,
  error?: string,
) {
  try {
    db()
      .insert(tables.llmCalls)
      .values({
        mysteryId: meta.mysteryId ?? null,
        sessionId: meta.sessionId ?? null,
        role: meta.role,
        purpose: meta.purpose,
        provider: ref.provider,
        model: ref.model,
        promptTokens: usage?.inputTokens ?? null,
        completionTokens: usage?.outputTokens ?? null,
        durationMs: Date.now() - startedAt,
        attempt,
        ok,
        error: error ? error.slice(0, 500) : null,
      })
      .run();
  } catch {
    // Telemetry must never break a call.
  }
}

/** Fire-and-forget theater event so a waiting generation never looks frozen. */
function emitWaitEvent(meta: CallMeta, message: string) {
  if (!meta.mysteryId) return;
  try {
    db()
      .insert(tables.generationEvents)
      .values({ mysteryId: meta.mysteryId, step: "llm", message, level: "detail" })
      .run();
  } catch {
    // Telemetry must never break a call.
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Classification text: the SDK message plus the raw provider body. Google's
 * daily 429 carries a generic ~59s retry hint in the message — only the
 * body's quotaId ("…PerDay…" vs "…PerMinute…") tells the windows apart.
 */
function errorTextOf(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err);
  return APICallError.isInstance(err) && err.responseBody ? `${msg}\n${err.responseBody}` : msg;
}

const MAX_RATE_LIMIT_WAITS = 3;
const MAX_RATE_LIMIT_WAIT_TOTAL_MS = 4 * 60_000;

async function runOnce(
  meta: CallMeta,
  ref: ModelRef,
  opts: TextOpts,
  attempt: number,
): Promise<string> {
  const startedAt = Date.now();
  try {
    if (!opts.prompt && !opts.messages) throw new Error("TextOpts needs prompt or messages");
    const result = await generateText({
      model: modelFor(ref),
      system: opts.system,
      prompt: opts.messages ?? opts.prompt!,
      temperature: opts.temperature,
      maxOutputTokens: opts.maxOutputTokens ?? 2048,
      stopSequences: opts.stopSequences,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(90_000),
      providerOptions: {
        // Gemini 2.5 thinks by default and thinking tokens count against
        // maxOutputTokens — long thoughts truncate the JSON. We want fast,
        // budget-friendly completions, not deliberation.
        google: { thinkingConfig: { thinkingBudget: 0 } },
      },
    });
    logCall(meta, ref, attempt, startedAt, true, result.usage);
    return result.text;
  } catch (err) {
    logCall(meta, ref, attempt, startedAt, false, undefined, err instanceof Error ? err.message : String(err));
    throw err;
  }
}

/**
 * runOnce plus pacing: background callers wait out short provider rate limits
 * on the SAME pinned model (pacing, not a fallback chain); interactive callers
 * fail fast so chat can return its retryable 503. Anything the wait budget
 * can't absorb still surfaces as an error → checkpoint pause + Resume.
 */
async function runPaced(
  meta: CallMeta,
  ref: ModelRef,
  opts: TextOpts,
  attempt: number,
): Promise<string> {
  let waitedMs = 0;
  for (let waits = 0; ; waits++) {
    try {
      return await runOnce(meta, ref, opts, attempt);
    } catch (err) {
      const cls = classifyProviderError(errorTextOf(err));
      if (
        cls.kind !== "rate-limited" ||
        (meta.priority ?? "background") !== "background" ||
        waits >= MAX_RATE_LIMIT_WAITS ||
        waitedMs + cls.retryAfterMs > MAX_RATE_LIMIT_WAIT_TOTAL_MS
      ) {
        throw err;
      }
      const delayMs = cls.retryAfterMs + 1_000 + Math.random() * 2_000;
      penalize(ref, delayMs); // concurrent callers back off in sync
      emitWaitEvent(meta, `Rate limit from ${ref.provider}:${ref.model} — retrying in ${Math.round(delayMs / 1000)}s.`);
      await sleep(delayMs);
      waitedMs += delayMs;
      // Each provider attempt spends a local slot, or the pacing math drifts.
      await acquire(ref, meta.priority ?? "background");
    }
  }
}

/**
 * Run `fn` against the role's single pinned model. `fn` may itself make 1-2
 * calls (validation retry). Any failure is surfaced as a descriptive
 * LlmCallError — there is deliberately no fallback to another model.
 */
async function withModel<T>(
  meta: CallMeta,
  fn: (ref: ModelRef, attempt: number) => Promise<T>,
): Promise<T> {
  const ref = modelForRole(meta.role, meta.purpose, meta.source ?? "auto");
  if (!isProviderConfigured(ref.provider)) {
    throw new LlmCallError(meta.role, ref, `provider "${ref.provider}" is not configured — add its API key to .env`);
  }
  try {
    await acquire(ref, meta.priority ?? "background");
  } catch (err) {
    throw new LlmCallError(meta.role, ref, err instanceof Error ? err.message : String(err));
  }
  try {
    return await fn(ref, 1);
  } catch (err) {
    const cause = err instanceof Error ? err.message : String(err);
    const cls = classifyProviderError(errorTextOf(err));
    if (cls.kind === "quota-daily") {
      exhaustDaily(ref); // the provider's daily window is spent — fail fast until it resets
    } else if (cls.kind === "rate-limited") {
      // Brief cooldown so a burst of callers doesn't pile on.
      penalize(ref, Math.min(cls.retryAfterMs, 60_000));
    }
    throw new LlmCallError(meta.role, ref, cause);
  }
}

export async function callText(meta: CallMeta, opts: TextOpts): Promise<string> {
  return withModel(meta, (ref, attempt) => runPaced(meta, ref, opts, attempt));
}

// ---------- structured output ----------

/** Extract the first plausible JSON value from model output (fences, prose, etc.). */
export function salvageJson(text: string): string | null {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1] : text;
  for (const [open, close] of [
    ["{", "}"],
    ["[", "]"],
  ] as const) {
    const start = candidate.indexOf(open);
    const end = candidate.lastIndexOf(close);
    if (start !== -1 && end > start) return candidate.slice(start, end + 1);
  }
  return null;
}

export type StructuredOpts<T> = TextOpts & { prompt: string; messages?: never; schema: z.ZodType<T> };

function jsonInstructions<T>(schema: z.ZodType<T>): string {
  const jsonSchema = JSON.stringify(z.toJSONSchema(schema as z.ZodType));
  return (
    `\n\nRespond with ONLY a single JSON value that conforms to this JSON Schema — ` +
    `no markdown fences, no commentary, no trailing text:\n${jsonSchema}`
  );
}

function tryParse<T>(schema: z.ZodType<T>, raw: string): { ok: true; value: T } | { ok: false; error: string } {
  const salvaged = salvageJson(raw);
  if (!salvaged) return { ok: false, error: "no JSON found in output" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(salvaged);
  } catch (e) {
    return { ok: false, error: `invalid JSON: ${e instanceof Error ? e.message : String(e)}` };
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    const issues = result.error.issues
      .slice(0, 5)
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    return { ok: false, error: `schema validation failed: ${issues}` };
  }
  return { ok: true, value: result.data };
}

/**
 * Structured call: schema embedded in the prompt, salvage parse, and one
 * feedback retry on the pinned model. Works uniformly on every provider,
 * including small local models.
 */
export async function callStructured<T>(meta: CallMeta, opts: StructuredOpts<T>): Promise<T> {
  const basePrompt = opts.prompt + jsonInstructions(opts.schema);
  return withModel(meta, async (ref, attempt) => {
    const first = await runPaced(meta, ref, { ...opts, prompt: basePrompt }, attempt);
    const parsed = tryParse(opts.schema, first);
    if (parsed.ok) return parsed.value;
    logCall(meta, ref, attempt, Date.now(), false, undefined, `output-validation: ${parsed.error} | raw: ${first.slice(0, 200)}`);

    const retryPrompt =
      basePrompt +
      `\n\nYOUR PREVIOUS RESPONSE FAILED VALIDATION.\nError: ${parsed.error}\n` +
      `Previous response (truncated):\n${first.slice(0, 1500)}\n\nOutput ONLY corrected JSON.`;
    const second = await runPaced(meta, ref, { ...opts, prompt: retryPrompt, temperature: 0.2 }, attempt);
    const reparsed = tryParse(opts.schema, second);
    if (reparsed.ok) return reparsed.value;
    logCall(meta, ref, attempt, Date.now(), false, undefined, `output-validation: ${reparsed.error} | raw: ${second.slice(0, 200)}`);
    throw new Error(reparsed.error);
  });
}
