import { telemetryRedis } from "@/lib/redis";

const windowMinutes = 10;
const keyForMinute = (minute: number, outcome: "ok" | "failed") => `search:health:${minute}:${outcome}`;
const minuteAt = (now: number) => Math.floor(now / 60_000);

export async function recordCandidateSearchResult(status: number, now = Date.now()) {
  if (status >= 300 && status < 500) return;
  const outcome = status >= 500 ? "failed" : "ok";
  const key = keyForMinute(minuteAt(now), outcome);
  const result = await telemetryRedis.multi().incr(key).expire(key, (windowMinutes + 1) * 60).exec();
  if (!result || result.some(([error]) => error)) throw new Error("Could not store search outcome");
}

export async function getCandidateSearchHealth(now = Date.now()) {
  const failed = Array.from({ length: windowMinutes }, (_, offset) => keyForMinute(minuteAt(now) - offset, "failed"));
  const ok = Array.from({ length: windowMinutes }, (_, offset) => keyForMinute(minuteAt(now) - offset, "ok"));
  const values = await telemetryRedis.mget(...failed, ...ok);
  const failures = values.slice(0, windowMinutes).reduce((total, value) => total + Number(value), 0);
  const successes = values.slice(windowMinutes).reduce((total, value) => total + Number(value), 0);
  return { failures, requests: failures + successes, windowMinutes };
}
