import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import { scoreRanking, validateJudgments } from "./evaluate-search";
import { GOLDEN_SET, goldenQuerySchema } from "./golden-set";
import { FIXTURE_CANDIDATES, PROFILES } from "./search-fixtures";

test("golden judgments resolve to the synthetic profiles", () => {
  const queries = z.array(goldenQuerySchema).parse(GOLDEN_SET);
  const ids = new Set(FIXTURE_CANDIDATES.keys());
  validateJudgments(queries, ids);
  assert.ok(queries.every(({ relevance }) => Object.values(relevance).some((grade) => grade > 0)));
  assert.deepEqual(PROFILES["eval-sparse-node"].chunks, []);
  assert.match(PROFILES["eval-career-switch"].bio, /Former music teacher/);
  assert.throws(
    () => validateJudgments([{ query: "stale grade", relevance: { "missing-id": 3 } }], ids),
    /Unknown judgment ID "missing-id"/
  );
});

test("graded misses count as zero, duplicates cannot inflate scores, unjudged queries have no score", () => {
  const grades = { relevant: 3, adjacent: 1 };
  assert.deepEqual(scoreRanking(["irrelevant"], grades), {
    ndcg: 0, mrr: 0, recall: 0, missed: ["relevant", "adjacent"],
  });
  assert.deepEqual(scoreRanking(["relevant", "relevant", "adjacent"], grades), {
    ndcg: 1, mrr: 1, recall: 1, missed: [],
  });
  const belowCutoff = [...Array.from({ length: 10 }, (_, i) => `irrelevant-${i}`), "relevant"];
  assert.deepEqual(scoreRanking(belowCutoff, grades), {
    ndcg: 0, mrr: 1 / 11, recall: 0, missed: ["relevant", "adjacent"],
  });
  assert.equal(scoreRanking([], { irrelevant: 0 }), null);
});
