// Role-based model routing. Every LLM call in the app declares a role;
// each role maps to an ordered chain of free providers, tried in order
// when one is rate-limited, unconfigured, or failing.

export type ProviderName = "google" | "groq" | "openrouter" | "github" | "ollama";

export type LlmRole = "creative" | "dialogue" | "judge" | "utility";

export type ModelRef = {
  provider: ProviderName;
  model: string;
};

export type ModelSource = "auto" | "local";

const OLLAMA_MODEL = process.env.OLLAMA_MODEL ?? "llama3.1:8b";

const ollama: ModelRef = { provider: "ollama", model: OLLAMA_MODEL };

// Largest free options first for quality-sensitive roles; smallest/fastest for
// judge/utility. Unconfigured providers are skipped at runtime.
// GitHub Models rate-limits PER MODEL, so several github entries in one chain
// are independent daily buckets, not retries of the same pool.
export const ROLE_CHAINS: Record<LlmRole, ModelRef[]> = {
  creative: [
    { provider: "google", model: "gemini-2.5-flash" },
    { provider: "groq", model: "llama-3.3-70b-versatile" },
    { provider: "github", model: "meta/llama-3.3-70b-instruct" },
    { provider: "openrouter", model: "qwen/qwen3-next-80b-a3b-instruct:free" },
    { provider: "github", model: "openai/gpt-4.1-mini" },
    { provider: "github", model: "openai/gpt-4o-mini" },
    ollama,
  ],
  dialogue: [
    { provider: "google", model: "gemini-2.5-flash" },
    { provider: "groq", model: "llama-3.3-70b-versatile" },
    { provider: "github", model: "meta/llama-3.3-70b-instruct" },
    { provider: "google", model: "gemini-2.5-flash-lite" },
    { provider: "github", model: "openai/gpt-4.1-mini" },
    { provider: "github", model: "openai/gpt-4o-mini" },
    { provider: "github", model: "mistral-ai/mistral-small-2503" },
    ollama,
  ],
  judge: [
    { provider: "google", model: "gemini-2.5-flash-lite" },
    { provider: "groq", model: "llama-3.1-8b-instant" },
    { provider: "github", model: "openai/gpt-4.1-nano" },
    { provider: "github", model: "openai/gpt-4o-mini" },
    { provider: "github", model: "microsoft/phi-4-mini-instruct" },
    ollama,
  ],
  utility: [
    { provider: "google", model: "gemini-2.5-flash-lite" },
    { provider: "groq", model: "llama-3.1-8b-instant" },
    { provider: "github", model: "openai/gpt-4.1-nano" },
    { provider: "github", model: "microsoft/phi-4-mini-instruct" },
    { provider: "github", model: "openai/gpt-4o-mini" },
    ollama,
  ],
};

// Conservative free-tier budgets (requests/minute, requests/day) so we queue
// locally instead of hitting provider 429s. Keyed by provider or provider:model.
export const RATE_LIMITS: Record<string, { rpm: number; rpd: number }> = {
  "google:gemini-2.5-flash": { rpm: 8, rpd: 200 },
  "google:gemini-2.5-flash-lite": { rpm: 12, rpd: 800 },
  "groq:llama-3.3-70b-versatile": { rpm: 25, rpd: 900 },
  "groq:llama-3.1-8b-instant": { rpm: 25, rpd: 9000 },
  openrouter: { rpm: 15, rpd: 45 },
  // GitHub Models: "low" tier ≈ 15 RPM / 150 RPD, "high" tier ≈ 10 RPM / 50 RPD
  // per model. Stay under both so the local queue paces instead of upstream 429s.
  "github:meta/llama-3.3-70b-instruct": { rpm: 5, rpd: 40 },
  "github:openai/gpt-4.1-mini": { rpm: 8, rpd: 120 },
  "github:openai/gpt-4.1-nano": { rpm: 8, rpd: 120 },
  "github:microsoft/phi-4-mini-instruct": { rpm: 8, rpd: 120 },
  "github:mistral-ai/mistral-small-2503": { rpm: 8, rpd: 120 },
  github: { rpm: 6, rpd: 130 },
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

/** The chain for a role, honoring the mystery's model source setting. */
export function chainFor(role: LlmRole, source: ModelSource): ModelRef[] {
  const chain = source === "local" ? [ollama] : ROLE_CHAINS[role];
  return chain.filter((ref) => isProviderConfigured(ref.provider));
}
