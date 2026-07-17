import { NextResponse } from "next/server";
import { generateText } from "ai";
import { isProviderConfigured, ROLE_MODELS, type ModelRef, type ProviderName } from "@/lib/llm/config";
import { modelFor } from "@/lib/llm/providers";

export const dynamic = "force-dynamic";

type ProviderHealth = {
  provider: ProviderName;
  model: string;
  configured: boolean;
  ok: boolean;
  latencyMs: number | null;
  error: string | null;
};

async function probe(ref: ModelRef): Promise<ProviderHealth> {
  const base: ProviderHealth = {
    provider: ref.provider,
    model: ref.model,
    configured: isProviderConfigured(ref.provider),
    ok: false,
    latencyMs: null,
    error: null,
  };
  if (!base.configured) return { ...base, error: "not configured" };
  const start = Date.now();
  try {
    await generateText({
      model: modelFor(ref),
      prompt: "Reply with exactly: OK",
      maxOutputTokens: 500,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(20_000),
    });
    return { ...base, ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    return {
      ...base,
      latencyMs: Date.now() - start,
      error: (err instanceof Error ? err.message : String(err)).slice(0, 300),
    };
  }
}

export async function GET() {
  // Probe each distinct pinned model.
  const seen = new Map<string, ModelRef>();
  for (const ref of Object.values(ROLE_MODELS)) {
    seen.set(`${ref.provider}:${ref.model}`, ref);
  }
  const results = await Promise.all([...seen.values()].map(probe));
  // No fallbacks: every pinned model must be healthy for the app to be healthy.
  const allOk = results.length > 0 && results.every((r) => r.ok);
  return NextResponse.json({ ok: allOk, providers: results }, { status: allOk ? 200 : 503 });
}
