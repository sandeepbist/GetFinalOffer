import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";

const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token } = process.env;
const redis = url && token ? new Redis({ url, token }) : undefined;

export const searchLimiter = redis && new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(20, "1 m"),
  analytics: true,
  prefix: "@upstash/ratelimit/search",
});

export const uploadLimiter = redis && new Ratelimit({
  redis,
  limiter: Ratelimit.slidingWindow(5, "1 h"),
  analytics: true,
  prefix: "@upstash/ratelimit/upload",
});

export interface LimitResult {
  success: boolean;
  limit: number;
  remaining: number;
  reset: number;
}

const ALLOW_ALL: LimitResult = {
  success: true,
  limit: 0,
  remaining: Number.MAX_SAFE_INTEGER,
  reset: 0,
};

/**
 * Rate-limit a request, failing open when the limiter backend is unavailable.
 * A limiter outage must not take the endpoint down with it.
 */
export async function limitOrPassThrough(
  limiter: Ratelimit | undefined,
  identifier: string
): Promise<LimitResult> {
  if (!limiter) return ALLOW_ALL;

  try {
    return await limiter.limit(identifier);
  } catch (error) {
    console.warn("Rate limiter unavailable, allowing request", error);
    return ALLOW_ALL;
  }
}
