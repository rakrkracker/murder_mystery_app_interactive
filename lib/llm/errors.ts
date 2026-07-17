// Provider-error classification. Google's free-tier 429 uses the SAME generic
// text ("You exceeded your current quota, please check your plan and billing
// details") for per-minute and per-day limits — the "retry in Ns" delay and
// any per-day metric name are the only reliable discriminators. Matching on
// the generic text once turned a 26-second pacing hiccup into a 6-hour outage.

export type ProviderErrorClass =
  | { kind: "rate-limited"; retryAfterMs: number } // per-minute 429, overload 503, timeout
  | { kind: "quota-daily" } // the provider's daily window is genuinely spent
  | { kind: "fatal" }; // validation, auth, content filter — retrying won't help

const QUOTA_DEFAULT_RETRY_MS = 60_000;
const TRANSIENT_DEFAULT_RETRY_MS = 25_000;
// A quota error telling us to wait longer than this is a daily window, not a
// per-minute bucket.
const DAILY_THRESHOLD_MS = 10 * 60_000;

/** Parse "retry in 25.6s" / "try again in 12m3.4s" style delays, in ms. */
function retryDelayMs(message: string): number | null {
  const m = message.match(/(?:retry|try again) in (?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i);
  if (!m) return null;
  const [, h, min, s] = m;
  return Math.ceil(((Number(h ?? 0) * 60 + Number(min ?? 0)) * 60 + Number(s)) * 1000);
}

export function classifyProviderError(message: string): ProviderErrorClass {
  // Our own structured-output validation errors quote byte positions that
  // would false-match the 5xx pattern below.
  if (/^(schema validation failed|invalid JSON|no JSON found)/.test(message)) {
    return { kind: "fatal" };
  }
  const retryAfterMs = retryDelayMs(message);
  if (/exceeded your current quota|quota exceeded|rate.?limit|\b429\b/i.test(message)) {
    if (
      /per.?day|daily|\bTPD\b|\bRPD\b/i.test(message) ||
      (retryAfterMs !== null && retryAfterMs > DAILY_THRESHOLD_MS)
    ) {
      return { kind: "quota-daily" };
    }
    return { kind: "rate-limited", retryAfterMs: retryAfterMs ?? QUOTA_DEFAULT_RETRY_MS };
  }
  if (/high demand|overloaded|unavailable|too many requests|\b5\d\d\b|timeout|timed out|fetch failed|ECONN/i.test(message)) {
    return { kind: "rate-limited", retryAfterMs: retryAfterMs ?? TRANSIENT_DEFAULT_RETRY_MS };
  }
  return { kind: "fatal" };
}
