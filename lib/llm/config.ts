// Role-based model routing. Every LLM call in the app declares a role; each
// role is PINNED to exactly one model — no fallback chains. A provider failure
// surfaces as a descriptive error (generation pauses with a Resume affordance;
// chat returns a retryable error) instead of silently degrading output quality
// on a weaker model.

export type ProviderName = "google" | "groq" | "openrouter" | "github" | "ollama";

export type LlmRole = "creative" | "dialogue" | "judge" | "utility";

export type ModelRef = {
  provider: ProviderName;
  model: string;
};

export type ModelSource = "auto" | "local";

const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "llama3.1:8b";

const ollama: ModelRef = { provider: "ollama", model: OLLAMA_MODEL };

// One model per role (user decisions, 2026-07-08/09). Google free tier is 20
// requests/DAY per model — flash's budget ≈ exactly one generation, so creative
// keeps the best free prose at a 1-mystery/day ceiling, and the interactive
// stack lives on Groq, whose free tier actually supports a full game
// (llama-3.3-70b ~1k req + 100k tokens/day; llama-3.1-8b-instant ~14k req/day).
export const ROLE_MODELS: Record<LlmRole, ModelRef> = {
  creative: { provider: "google", model: "gemini-2.5-flash" },
  dialogue: { provider: "groq", model: "llama-3.3-70b-versatile" },
  judge: { provider: "groq", model: "llama-3.1-8b-instant" },
  utility: { provider: "groq", model: "llama-3.1-8b-instant" },
};

// Escape hatch: pin an individual purpose (CallMeta.purpose) to a different
// model without touching its whole role.
// The two concept-stage micro-rewrites (one field each, schema-in-prompt) run
// on Groq 70b: flash's 18-call daily budget is spent by a generation's core
// creative prose, and losing a coherence fix to that budget ships the exact
// defect the fix exists for (observed live, 2026-07-13).
export const PURPOSE_MODELS: Partial<Record<string, ModelRef>> = {
  "motive-fix": { provider: "groq", model: "llama-3.3-70b-versatile" },
  "concept-note-text": { provider: "groq", model: "llama-3.3-70b-versatile" },
};

// Conservative free-tier budgets (requests/minute, requests/day) so we queue
// locally instead of hitting provider 429s. Keyed by provider or provider:model.
// Budgets must stay STRICTLY below the provider's true limits so the local
// queue paces/refuses callers before the provider does, with headroom for the
// structured-output validation retry, which does not re-acquire a slot.
// Google free tier for 2.5-flash, observed in live 429s (2026-07-08): 5 RPM
// AND 20 requests/DAY — a single generation (~17-20 creative calls) is the
// whole daily budget. Resets midnight Pacific.
// gemini-2.5-flash-lite is ALSO 20/day (live 429, 2026-07-08) — kept only as a
// per-purpose escape hatch, budgeted accordingly. Groq RPM budgets are set by
// its token-per-minute caps, not its generous request counts: 70b = 12k TPM
// (~6 chat replies/min); 8b-instant = 6k TPM and a judge prompt runs ~2.7k
// tokens (live 429, 2026-07-09), so ~4-5 judge/tag calls/min is the true pace.
export const RATE_LIMITS: Record<string, { rpm: number; rpd: number }> = {
  "google:gemini-2.5-flash": { rpm: 4, rpd: 18 },
  "google:gemini-2.5-flash-lite": { rpm: 8, rpd: 18 },
  "groq:llama-3.3-70b-versatile": { rpm: 6, rpd: 800 },
  "groq:llama-3.1-8b-instant": { rpm: 5, rpd: 10000 },
  ollama: { rpm: 9999, rpd: 999999 },
};

export function rateLimitFor(ref: ModelRef): { rpm: number; rpd: number } {
  return (
    RATE_LIMITS[`${ref.provider}:${ref.model}`] ??
    RATE_LIMITS[ref.provider] ?? { rpm: 5, rpd: 100 }
  );
}

export function isProviderConfigured(provider: ProviderName): boolean {
  switch (provider) {
    case "google":
      return !!process.env.GOOGLE_GENERATIVE_AI_API_KEY;
    case "groq":
      return !!process.env.GROQ_API_KEY;
    case "openrouter":
      return !!process.env.OPENROUTER_API_KEY;
    case "github":
      return !!process.env.GITHUB_TOKEN;
    case "ollama":
      return !!process.env.OLLAMA_BASE_URL;
  }
}

/** The single pinned model for a call, honoring the mystery's model source. */
export function modelForRole(role: LlmRole, purpose: string, source: ModelSource): ModelRef {
  if (source === "local") return ollama;
  return PURPOSE_MODELS[purpose] ?? ROLE_MODELS[role];
}
