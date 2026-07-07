import { NextResponse } from "next/server";
import { generateText } from "ai";
import { isProviderConfigured, ROLE_CHAINS, type ModelRef, type ProviderName } from "@/lib/llm/config";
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
  // One representative model per provider, drawn from the role chains.
  const seen = new Map<ProviderName, ModelRef>();
  for (const chain of Object.values(ROLE_CHAINS)) {
    for (const ref of chain) {
      if (!seen.has(ref.provider)) seen.set(ref.provider, ref);
    }
  }
  const results = await Promise.all([...seen.values()].map(probe));
  const anyOk = results.some((r) => r.ok);
  return NextResponse.json({ ok: anyOk, providers: results }, { status: anyOk ? 200 : 503 });
}
