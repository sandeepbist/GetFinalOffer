import assert from "node:assert/strict";
import { test } from "node:test";
import type { CandidateSummaryDTO } from "@/features/recruiter/candidates-dto";

test("exact queries preserve punctuation and semantic hits skip expired ranks", async (t) => {
  const configuration = {
    UPSTASH_REDIS_REST_URL: "http://127.0.0.1:1",
    UPSTASH_REDIS_REST_TOKEN: "fixture",
    UPSTASH_VECTOR_REST_URL: "http://127.0.0.1:2",
    UPSTASH_VECTOR_REST_TOKEN: "fixture",
  };
  for (const [key, value] of Object.entries(configuration)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }

  const ranks = new Map<string, string>();
  const vectors: Array<{ metadata: { scope: string; cacheKey: string }; score: number }> = [];
  const filters = { recruiterOrgId: "fixture-org", minYears: 0 };
  let requestedNeighbours = 0;

  t.mock.method(globalThis, "fetch", async (input: string | URL, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    const url = new URL(input);
    if (url.port === "2") {
      if (url.pathname === "/upsert") {
        vectors.push({ metadata: body.metadata, score: 0.98 });
        return Response.json({ result: "Success" });
      }
      assert.equal(url.pathname, "/query");
      requestedNeighbours = body.topK;
      return Response.json({ result: vectors.slice(0, body.topK) });
    }

    function run([verb, key, ...values]: string[]) {
      const read = (key: string) => {
        const rank = ranks.get(key);
        return rank === undefined ? null : Buffer.from(rank).toString("base64");
      };
      switch (verb) {
        case "set":
          ranks.set(key, values[0]);
          return { result: "T0s=" };
        case "get":
          return { result: read(key) };
        case "mget":
          return { result: [key, ...values].map(read) };
        default:
          return { result: 1 };
      }
    }

    return Response.json(url.pathname === "/pipeline" ? body.map(run) : run(body));
  });

  function candidate(id: string): CandidateSummaryDTO {
    return {
      id, name: "Fixture", title: "Engineer", location: "Remote", yearsExperience: 4,
      skills: [], companyCleared: null, crossEncoderScore: 0.75,
    };
  }

  const { SemanticCache } = await import("./semantic-cache");
  await SemanticCache.set("C", filters, [candidate("c")], [1]);
  await SemanticCache.set("C++", filters, [candidate("cpp")], [1]);
  await SemanticCache.set("C#", filters, [candidate("csharp")]);
  await SemanticCache.set("设计师", filters, [candidate("designer")]);
  await SemanticCache.set("工程师", filters, [candidate("engineer")]);

  for (const [query, id] of [["C", "c"], ["  c++  ", "cpp"], ["C#", "csharp"], ["设计师", "designer"], ["工程师", "engineer"]]) {
    assert.equal((await SemanticCache.findExact(query, filters))?.[0].id, id);
  }
  assert.ok([...ranks.keys()].every(key => /:exact:[a-f0-9]{64}:[a-f0-9]{64}$/.test(key)));

  assert.equal(vectors.length, 2);
  ranks.delete(vectors[0].metadata.cacheKey);
  assert.equal((await SemanticCache.findSemantic([1], filters))?.[0].id, "cpp");
  assert.equal(requestedNeighbours, 3);
});
