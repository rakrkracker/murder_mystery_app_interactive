// The single entry point for every LLM call in the app.
// Handles: role-based provider chains, local rate limiting with priority,
// automatic fallback on 429/5xx, robust structured output (schema-in-prompt +
// salvage parse + one feedback retry per model), and per-attempt telemetry.

import { generateText } from "ai";
import { z } from "zod";
import { db, tables } from "@/lib/db";
import { chainFor, type LlmRole, type ModelRef, type ModelSource } from "./config";
import { modelFor } from "./providers";
import { acquire, availability, exhaustDaily, penalize, type Priority } from "./rate-limiter";

export type CallMeta = {
  role: LlmRole;
  purpose: string;
  mysteryId?: string;
  sessionId?: string;
  source?: ModelSource;
  priority?: Priority;
};

export type TextOpts = {
  system?: string;
  prompt: string;
  temperature?: number;
  maxOutputTokens?: number;
};

export class LlmExhaustedError extends Error {
  constructor(role: LlmRole, cause: string) {
    super(`All providers failed for role "${role}". Last error: ${cause}`);
    this.name = "LlmExhaustedError";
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

function isRetryableProviderError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|rate.?limit|quota|overloaded|unavailable|5\d\d|timeout|fetch failed|ECONN/i.test(msg);
}

async function runOnce(
  meta: CallMeta,
  ref: ModelRef,
  opts: TextOpts,
  attempt: number,
): Promise<string> {
  const startedAt = Date.now();
  try {
    const result = await generateText({
      model: modelFor(ref),
      system: opts.system,
      prompt: opts.prompt,
      temperature: opts.temperature,
      maxOutputTokens: opts.maxOutputTokens ?? 2048,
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
 * Run `fn` against each model in the role's chain until one succeeds.
 * `fn` receives the model ref and may itself make 1-2 calls (validation retry).
 */
async function withChain<T>(
  meta: CallMeta,
  fn: (ref: ModelRef, attempt: number) => Promise<T>,
): Promise<T> {
  const chain = chainFor(meta.role, meta.source ?? "auto");
  if (chain.length === 0) {
    throw new LlmExhaustedError(meta.role, "no providers configured — add an API key to .env");
  }
  let lastError = "unknown";
  let attempt = 0;
  for (const ref of chain) {
    if (availability(ref) === "exhausted") continue;
    attempt += 1;
    try {
      await acquire(ref, meta.priority ?? "background");
    } catch {
      continue; // daily budget spent → next provider
    }
    try {
      return await fn(ref, attempt);
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      if (/exceeded your current quota|billing details/i.test(lastError)) {
        exhaustDaily(ref); // definitive daily-quota error — stop trying today
      } else if (isRetryableProviderError(err)) {
        penalize(ref);
      }
      // Fall through to the next provider for any error type: a model that
      // can't produce valid output for this prompt shouldn't end the run.
    }
  }
  throw new LlmExhaustedError(meta.role, lastError);
}

export async function callText(meta: CallMeta, opts: TextOpts): Promise<string> {
  return withChain(meta, (ref, attempt) => runOnce(meta, ref, opts, attempt));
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

export type StructuredOpts<T> = TextOpts & { schema: z.ZodType<T> };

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
 * feedback retry per model before falling through to the next provider.
 * Works uniformly on every provider, including small local models.
 */
export async function callStructured<T>(meta: CallMeta, opts: StructuredOpts<T>): Promise<T> {
  const basePrompt = opts.prompt + jsonInstructions(opts.schema);
  return withChain(meta, async (ref, attempt) => {
    const first = await runOnce(meta, ref, { ...opts, prompt: basePrompt }, attempt);
    const parsed = tryParse(opts.schema, first);
    if (parsed.ok) return parsed.value;
    logCall(meta, ref, attempt, Date.now(), false, undefined, `output-validation: ${parsed.error} | raw: ${first.slice(0, 200)}`);

    const retryPrompt =
      basePrompt +
      `\n\nYOUR PREVIOUS RESPONSE FAILED VALIDATION.\nError: ${parsed.error}\n` +
      `Previous response (truncated):\n${first.slice(0, 1500)}\n\nOutput ONLY corrected JSON.`;
    const second = await runOnce(meta, ref, { ...opts, prompt: retryPrompt, temperature: 0.2 }, attempt);
    const reparsed = tryParse(opts.schema, second);
    if (reparsed.ok) return reparsed.value;
    logCall(meta, ref, attempt, Date.now(), false, undefined, `output-validation: ${reparsed.error} | raw: ${second.slice(0, 200)}`);
    throw new Error(reparsed.error);
  });
}
