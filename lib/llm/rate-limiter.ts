// Per-bucket token-bucket rate limiter with a two-priority wait queue.
// Interactive chat calls jump ahead of background generation calls, so a
// running generation never makes the game feel dead.

import { rateLimitFor, type ModelRef } from "./config";

export type Priority = "interactive" | "background";

type Bucket = {
  tokens: number;
  lastRefill: number;
  rpm: number;
  dayCount: number;
  dayStart: number;
  rpd: number;
  cooldownUntil: number;
  exhaustedUntil?: number;
  waiters: { priority: Priority; resolve: () => void }[];
  draining: boolean;
};

const globalForBuckets = globalThis as unknown as { __mmBuckets?: Map<string, Bucket> };
const buckets = (globalForBuckets.__mmBuckets ??= new Map<string, Bucket>());

function bucketFor(ref: ModelRef): Bucket {
  const key = `${ref.provider}:${ref.model}`;
  let b = buckets.get(key);
  if (!b) {
    const { rpm, rpd } = rateLimitFor(ref);
    b = {
      tokens: rpm,
      lastRefill: Date.now(),
      rpm,
      dayCount: 0,
      dayStart: Date.now(),
      rpd,
      cooldownUntil: 0,
      waiters: [],
      draining: false,
    };
    buckets.set(key, b);
  }
  return b;
}

function refill(b: Bucket) {
  const now = Date.now();
  const elapsed = now - b.lastRefill;
  if (elapsed > 0) {
    b.tokens = Math.min(b.rpm, b.tokens + (elapsed / 60_000) * b.rpm);
    b.lastRefill = now;
  }
  if (now - b.dayStart > 86_400_000) {
    b.dayCount = 0;
    b.dayStart = now;
  }
}

/** Can a request be admitted right now (or soon), without consuming anything? */
export function availability(ref: ModelRef): "now" | "soon" | "exhausted" {
  const b = bucketFor(ref);
  refill(b);
  if (b.exhaustedUntil && Date.now() < b.exhaustedUntil) return "exhausted";
  if (b.dayCount >= b.rpd) return "exhausted";
  if (Date.now() < b.cooldownUntil) return "soon";
  return b.tokens >= 1 && b.waiters.length === 0 ? "now" : "soon";
}

/** Put a provider on cooldown after a 429/5xx so the chain skips it. */
export function penalize(ref: ModelRef, ms = 30_000) {
  bucketFor(ref).cooldownUntil = Date.now() + ms;
}

/**
 * Sideline a provider after a definitive quota-exceeded error. Six hours, not a
 * full day: provider quota windows reset on their own clocks (Google at
 * midnight PT), and a stale local flag would idle a healthy provider.
 */
export function exhaustDaily(ref: ModelRef, ms = 6 * 3_600_000) {
  bucketFor(ref).exhaustedUntil = Date.now() + ms;
}

function drain(b: Bucket) {
  if (b.draining) return;
  b.draining = true;
  const tick = () => {
    refill(b);
    while (b.waiters.length > 0 && b.tokens >= 1 && Date.now() >= b.cooldownUntil) {
      if (b.dayCount >= b.rpd) break;
      b.tokens -= 1;
      b.dayCount += 1;
      const next =
        b.waiters.find((w) => w.priority === "interactive") ?? b.waiters[0];
      b.waiters.splice(b.waiters.indexOf(next), 1);
      next.resolve();
    }
    if (b.waiters.length > 0) setTimeout(tick, 250);
    else b.draining = false;
  };
  tick();
}

/**
 * Acquire a request slot. Resolves when admitted; rejects immediately if the
 * daily budget is spent (caller should move to the next provider in the chain).
 */
export function acquire(ref: ModelRef, priority: Priority): Promise<void> {
  const b = bucketFor(ref);
  refill(b);
  if (b.dayCount >= b.rpd || (b.exhaustedUntil && Date.now() < b.exhaustedUntil)) {
    return Promise.reject(new Error(`daily budget exhausted for ${ref.provider}:${ref.model}`));
  }
  if (b.tokens >= 1 && b.waiters.length === 0 && Date.now() >= b.cooldownUntil) {
    b.tokens -= 1;
    b.dayCount += 1;
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    b.waiters.push({ priority, resolve });
    drain(b);
  });
}
