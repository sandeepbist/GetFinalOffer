import assert from "node:assert/strict";
import { test } from "node:test";

test("search and upload skip Redis when rate limiting is unconfigured", async (t) => {
  const { UPSTASH_REDIS_REST_URL: url, UPSTASH_REDIS_REST_TOKEN: token } = process.env;
  t.after(() => {
    if (url === undefined) delete process.env.UPSTASH_REDIS_REST_URL;
    else process.env.UPSTASH_REDIS_REST_URL = url;
    if (token === undefined) delete process.env.UPSTASH_REDIS_REST_TOKEN;
    else process.env.UPSTASH_REDIS_REST_TOKEN = token;
  });
  delete process.env.UPSTASH_REDIS_REST_URL;
  delete process.env.UPSTASH_REDIS_REST_TOKEN;

  const fetch = t.mock.method(globalThis, "fetch", async () => {
    throw new Error("Unexpected rate-limit request");
  });
  const { limitOrPassThrough, searchLimiter, uploadLimiter } = await import("./limiter");
  assert.equal((await limitOrPassThrough(searchLimiter, "recruiter")).success, true);
  assert.equal((await limitOrPassThrough(uploadLimiter, "candidate")).success, true);
  assert.equal(fetch.mock.callCount(), 0);
});
