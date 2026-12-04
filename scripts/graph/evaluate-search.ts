import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import type { CandidateSummaryDTO } from "@/features/recruiter/candidates-dto";
import { GOLDEN_SET, goldenQuerySchema, type GoldenQuery } from "./golden-set";
import { FIXTURE_CANDIDATES } from "./search-fixtures";

const stages = ["live", "baseline", "graph", "rerank"] as const;
type Stage = (typeof stages)[number];

const filters = { minYears: 0, recruiterOrgId: "search-eval-no-org" };
const LIVE_POOL_SIZE = 200;
const RECALL_POOL_SIZE = 50;
const CUTOFF = 10;

export function validateJudgments(queries: GoldenQuery[], seededIds: ReadonlySet<string>): void {
  for (const { query, relevance } of queries) {
    for (const id of Object.keys(relevance)) {
      if (!seededIds.has(id)) throw new Error(`Unknown judgment ID "${id}" for "${query}"`);
    }
  }
}

function dcg(grades: number[]): number {
  return grades.reduce((sum, grade, i) => sum + (2 ** grade - 1) / Math.log2(i + 2), 0);
}

export function scoreRanking(ranking: string[], relevance: GoldenQuery["relevance"]) {
  const relevantIds = Object.keys(relevance).filter((id) => relevance[id] > 0);
  if (relevantIds.length === 0) return null;

  const ids = [...new Set(ranking)];
  const top = ids.slice(0, CUTOFF);
  const ideal = relevantIds.map((id) => relevance[id]).sort((a, b) => b - a).slice(0, CUTOFF);
  const firstRelevant = ids.findIndex((id) => Object.hasOwn(relevance, id) && relevance[id] > 0);
  const missed = relevantIds.filter((id) => !top.includes(id));

  return {
    ndcg: dcg(top.map((id) => Object.hasOwn(relevance, id) ? relevance[id] : 0)) / dcg(ideal),
    mrr: firstRelevant === -1 ? 0 : 1 / (firstRelevant + 1),
    recall: (relevantIds.length - missed.length) / relevantIds.length,
    missed,
  };
}

type Metrics = NonNullable<ReturnType<typeof scoreRanking>>;

function formatMetrics(metrics: Pick<Metrics, "ndcg" | "mrr" | "recall">): string {
  return `nDCG@10=${metrics.ndcg.toFixed(4)} MRR=${metrics.mrr.toFixed(4)} Recall@10=${metrics.recall.toFixed(4)}`;
}

function summarize(id: string, matchScore: number, matchHighlight?: string): CandidateSummaryDTO {
  const profile = FIXTURE_CANDIDATES.get(id);
  if (!profile) throw new Error(`Unexpected result outside the fixture corpus: "${id}"`);
  return { ...profile, matchScore, matchHighlight };
}

function rankLive(ids: string[]): CandidateSummaryDTO[] {
  return ids.map((id, i) => summarize(id, (ids.length - i) / ids.length));
}

function localUrl(key: string, protocols: string[], path?: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`Set ${key} to a disposable local service`);

  const url = new URL(value);
  if (!protocols.includes(url.protocol) || url.hostname !== "127.0.0.1"
      || url.search || url.hash || (path && url.pathname !== path)) {
    throw new Error(`${key} requires ${protocols.join(" or ")} on 127.0.0.1${path || ""}`);
  }
  return value;
}

async function prepareReranker(): Promise<boolean> {
  const model = process.env.RERANKER_MODEL || "Xenova/ms-marco-MiniLM-L-6-v2";
  if (!/^[\w-]+\/[\w.-]+$/.test(model)) throw new Error("RERANKER_MODEL must be a repository ID");

  const runtime = await import("@xenova/transformers").catch(() => null);
  if (!runtime) return false;
  const { env } = runtime;

  const cache = resolve(process.env.SEARCH_EVAL_MODEL_CACHE || env.cacheDir);
  const files = ["config.json", "tokenizer_config.json", "tokenizer.json", "onnx/model_quantized.onnx"];
  if (!files.every((name) => existsSync(resolve(cache, model, name)))) return false;

  // The app disables local model loading. Give its loader a filesystem path
  // for the model repository so cache misses cannot make HTTP requests.
  env.remoteHost = cache;
  env.remotePathTemplate = "{model}/";
  const { getReranker } = await import("@/lib/reranker/cross-encoder");
  return (await getReranker()) !== null;
}

async function runEvaluation(queries: GoldenQuery[], withGraph: boolean): Promise<void> {
  const { default: db } = await import("@/db");
  const { SearchEngine } = await import("@/lib/search-engine");
  const { applyGraphScoresToCandidates, expandGraphQuery } = await import("@/features/graph/graph-data-access");
  const { getGraphBlendWeight, getGraphTopK } = await import("@/lib/graph/config");
  const rerankerReady = await prepareReranker();
  const { crossEncoderRerank } = await import("@/lib/reranker/cross-encoder");

  const totals: Record<Stage, Metrics[]> = { live: [], baseline: [], graph: [], rerank: [] };
  let judged = 0;
  console.log("Synthetic fixtures. Embedding and full hybrid RPC ranking unavailable. SQL scores cover the text arm.");

  for (const golden of queries) {
    const { query, keywords, relevance } = golden;
    console.log(`\n${query}`);
    if (!Object.values(relevance).some((grade) => grade > 0)) {
      console.log("  unjudged (no positive grades)");
      continue;
    }
    judged++;

    function report(stage: Stage, candidates: CandidateSummaryDTO[], source = ""): void {
      const metrics = scoreRanking(candidates.map(({ id }) => id), relevance);
      if (!metrics) return;
      totals[stage].push(metrics);
      console.log(`  ${stage} ${formatMetrics(metrics)} (${candidates.length} results${source})`);
      if (metrics.missed.length) console.log(`    missed at 10: ${metrics.missed.join(", ")}`);
    }

    const { ids: liveIds } = await SearchEngine.searchLive(query, filters, 1, LIVE_POOL_SIZE);
    const live = rankLive(liveIds);
    report("live", live);

    let baseline = live;
    if (!live.length) {
      const text = keywords?.map((term) => `"${term.replaceAll('"', "")}"`).join(" OR ") ?? query;
      const { rows } = await db.$client.query<{ candidate_id: string; match_score: number; match_content: string }>(
        "select * from match_candidates_hybrid(null::vector, $1, 0.32, $2, $3, $4)",
        [text, RECALL_POOL_SIZE, filters.minYears, [filters.recruiterOrgId]]
      );
      baseline = rows.map((row) => summarize(row.candidate_id, row.match_score, row.match_content));
    }
    report("baseline", baseline, live.length ? ", Redis live" : ", SQL text fallback");

    let rerankInput = baseline;
    let rerankSource = "baseline input";
    if (withGraph) {
      const expansion = await expandGraphQuery(query, keywords ?? []);
      if (expansion.fallbackUsed || expansion.expandedSkills.length === 0) {
        console.log("  graph unavailable (no expansion or graph fallback)");
      } else {
        const { ids: expandedIds } = await SearchEngine.searchByExpandedSkills(
          expansion.expandedSkills.map((skill) => skill.normalizedSkill), filters, 1, LIVE_POOL_SIZE
        );
        const combinedIds = [...new Set([...liveIds, ...expandedIds])];
        const pool = combinedIds.length ? rankLive(combinedIds) : baseline.map((c) => ({ ...c }));
        const scores = Object.fromEntries(pool.map(({ id, matchScore }) => [id, matchScore ?? 0]));
        rerankInput = applyGraphScoresToCandidates(
          pool, expansion, scores, "on", getGraphTopK(), getGraphBlendWeight(), "search-eval"
        );
        rerankSource = "graph input";
        const source = combinedIds.length ? "Redis live + expanded" : "SQL text fallback";
        report("graph", rerankInput, `, ${source}`);
      }
    } else {
      console.log("  graph unavailable (fixture Neo4j URL unset)");
    }

    if (!rerankerReady) {
      console.log("  rerank unavailable (local model missing or failed to initialize)");
    } else if (!rerankInput.length) {
      report("rerank", [], `, empty ${rerankSource}`);
    } else {
      const ranked = await crossEncoderRerank(query, rerankInput, 5_000);
      if (ranked.some(({ crossEncoderScore }) => !Number.isFinite(crossEncoderScore))) {
        console.log("  rerank unavailable (inference fell back to input order)");
      } else {
        report("rerank", ranked, `, ${rerankSource}`);
      }
    }
  }

  console.log("\nAggregate");
  for (const stage of stages) {
    const metrics = totals[stage];
    if (!metrics.length) {
      console.log(`  ${stage} unavailable (0/${judged} judged queries scored)`);
      continue;
    }
    const mean = (key: "ndcg" | "mrr" | "recall") =>
      metrics.reduce((sum, row) => sum + row[key], 0) / metrics.length;
    console.log(`  ${stage} ${formatMetrics({ ndcg: mean("ndcg"), mrr: mean("mrr"), recall: mean("recall") })} (${metrics.length}/${judged} judged queries scored)`);
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { file: { type: "string" }, help: { type: "boolean", short: "h" } },
    args: process.argv.slice(2).filter((arg, index) => index !== 0 || arg !== "--"),
  });
  if (values.help) {
    console.log("Usage: pnpm graph:evaluate [--file judged-queries.json]. See docs/search-evaluation.md.");
    return;
  }
  const input: unknown = values.file ? JSON.parse(readFileSync(values.file, "utf8")) : GOLDEN_SET;
  const queries = z.array(goldenQuerySchema).min(1).parse(input);
  const ids = new Set(FIXTURE_CANDIDATES.keys());
  validateJudgments(queries, ids);

  process.env.DATABASE_URL = localUrl("SEARCH_EVAL_DATABASE_URL", ["postgresql:", "postgres:"], "/getoffer_search_eval");
  process.env.REDIS_URL = localUrl("SEARCH_EVAL_REDIS_URL", ["redis:"]);
  const withGraph = Boolean(process.env.SEARCH_EVAL_NEO4J_URI);
  if (withGraph) {
    process.env.NEO4J_URI = localUrl("SEARCH_EVAL_NEO4J_URI", ["bolt:"]);
    process.env.NEO4J_USERNAME = "neo4j";
    process.env.NEO4J_PASSWORD = process.env.SEARCH_EVAL_NEO4J_PASSWORD || "search-eval-password";
    process.env.NEO4J_DATABASE = "neo4j";
    process.env.GRAPH_BREAKER_TIMEOUT_MS ??= "10000";
  }

  const { default: db } = await import("@/db");
  const { closeNeo4jDriver } = await import("@/lib/graph/driver");
  const { redis } = await import("@/lib/redis");
  redis.options.retryStrategy = () => null;
  redis.options.commandTimeout = 5_000;

  try {
    const { seedFixtureGraph, seedSearchFixtures } = await import("./seed-search-fixtures");
    const seededIds = await seedSearchFixtures();
    validateJudgments(queries, seededIds);
    if (withGraph) await seedFixtureGraph();
    await runEvaluation(queries, withGraph);
  } finally {
    redis.disconnect();
    await Promise.all([db.$client.end(), closeNeo4jDriver()]);
  }
}

if (require.main === module) {
  void main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
