// Provider-error classification: the "retry in Ns" delay and per-day metric
// names are the only reliable discriminators — Google's free-tier 429 uses the
// same generic "billing details" text for per-minute and per-day limits.

import { describe, expect, it } from "vitest";
import { classifyProviderError } from "@/lib/llm/errors";

// Verbatim from llm_calls telemetry, 2026-07-08.
const GOOGLE_RPM_429 =
  "You exceeded your current quota, please check your plan and billing details. " +
  "For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits. " +
  "To monitor your current usage, head to: https://ai.dev/rate-limit. \n" +
  "* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 5, model: gemini-2.5-flash\n" +
  "Please retry in 25.656006887s.";

describe("classifyProviderError", () => {
  it("treats a per-minute Google 429 as rate-limited with the provider's retry delay", () => {
    const cls = classifyProviderError(GOOGLE_RPM_429);
    expect(cls).toEqual({ kind: "rate-limited", retryAfterMs: 25657 });
  });

  it("treats a quota error with an hours-long retry delay as daily exhaustion", () => {
    const cls = classifyProviderError(
      GOOGLE_RPM_429.replace("Please retry in 25.656006887s.", "Please retry in 39493s."),
    );
    expect(cls).toEqual({ kind: "quota-daily" });
  });

  it("treats Google's daily 429 as daily exhaustion despite its ~59s retry hint", () => {
    // Verbatim shape from 2026-07-08 22:46: the message alone says "retry in
    // 58.9s" (a generic backoff hint, NOT the window reset); the quotaId in
    // the appended response body is the only per-day signal.
    const message =
      "You exceeded your current quota, please check your plan and billing details. \n" +
      "* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-2.5-flash\n" +
      "Please retry in 58.928062105s.";
    const body =
      '{"error":{"code":429,"status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure",' +
      '"violations":[{"quotaId":"GenerateRequestsPerDayPerProjectPerModel-FreeTier","quotaValue":"20"}]}]}}';
    expect(classifyProviderError(`${message}\n${body}`)).toEqual({ kind: "quota-daily" });
    // Without the body the hint wins — degraded but safe (a few futile retries).
    expect(classifyProviderError(message).kind).toBe("rate-limited");
  });

  it("treats a per-day quota metric as daily exhaustion even without a delay", () => {
    const cls = classifyProviderError(
      "You exceeded your current quota, please check your plan and billing details. " +
        "quotaId: GenerateRequestsPerDayPerProjectPerModel-FreeTier",
    );
    expect(cls).toEqual({ kind: "quota-daily" });
  });

  it("treats Groq per-day token limits as daily exhaustion", () => {
    const cls = classifyProviderError(
      "Rate limit reached for model `llama-3.3-70b-versatile` in organization `org_x` " +
        "service tier on_demand on tokens per day (TPD): Limit 100000. Please try again in 12m3.408s.",
    );
    expect(cls).toEqual({ kind: "quota-daily" });
  });

  it("parses Groq's 'try again in Ns' short delays as rate-limited", () => {
    const cls = classifyProviderError(
      "Rate limit reached for model `llama-3.3-70b-versatile` in organization `org_x`. Please try again in 2.578s.",
    );
    expect(cls).toEqual({ kind: "rate-limited", retryAfterMs: 2578 });
  });

  it("treats overload/timeout errors as rate-limited with a default delay", () => {
    for (const msg of [
      "This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again shortly.",
      "The operation was aborted due to timeout",
      "Too Many Requests",
      "Cannot connect to API: read ECONNRESET",
    ]) {
      const cls = classifyProviderError(msg);
      expect(cls.kind, msg).toBe("rate-limited");
      if (cls.kind === "rate-limited") expect(cls.retryAfterMs).toBeGreaterThan(0);
    }
  });

  it("treats validation and content-filter errors as fatal", () => {
    for (const msg of [
      "schema validation failed: ok: Invalid input: expected boolean, received undefined",
      // Byte positions must not false-match the 5xx pattern.
      "invalid JSON: Unexpected non-whitespace character after JSON at position 512 (line 3 column 1)",
      "no JSON found in output",
      "The response was filtered due to the prompt triggering Azure OpenAI's content management policy.",
      "Provider returned error",
    ]) {
      expect(classifyProviderError(msg), msg).toEqual({ kind: "fatal" });
    }
  });
});
