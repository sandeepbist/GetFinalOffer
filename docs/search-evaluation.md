# Run the synthetic search evaluation

The [golden set](../scripts/graph/golden-set.ts) judges 13 recruiter queries against
12 synthetic profiles with stable `eval-*` user IDs. It includes a backend developer
with skills and no resume chunks, a backend engineer with an earlier teaching
career, and a distractor from an unrelated field.

## Start disposable services

Start empty local PostgreSQL and Redis instances. Add Neo4j to measure graph
expansion and scoring. Run these commands from the repository root.

```sh
docker run --rm -d --init --name search-eval-pg -p 127.0.0.1:15432:5432 \
  --tmpfs /var/lib/postgresql/data:size=256m \
  -e POSTGRES_PASSWORD=search-eval -e POSTGRES_DB=getoffer_search_eval pgvector/pgvector:pg16
docker run --rm -d --init --name search-eval-redis -p 127.0.0.1:16379:6379 \
  --tmpfs /data:size=16m redis:7-alpine redis-server --save '' --appendonly no
docker run --rm -d --init --name search-eval-neo4j -p 127.0.0.1:17687:7687 \
  --tmpfs /data:size=512m --tmpfs /logs:size=32m \
  -e NEO4J_AUTH=neo4j/search-eval-password -e NEO4J_db_tx__log_preallocate=false \
  -e NEO4J_dbms_usage__report_enabled=false \
  -e NEO4J_server_memory_heap_initial__size=128m -e NEO4J_server_memory_heap_max__size=256m \
  -e NEO4J_server_memory_pagecache_size=64m neo4j:5-community
```

Wait for PostgreSQL to accept connections and Neo4j to start Bolt. Then run the evaluation.

```sh
SEARCH_EVAL_DATABASE_URL=postgresql://postgres:search-eval@127.0.0.1:15432/getoffer_search_eval \
SEARCH_EVAL_REDIS_URL=redis://127.0.0.1:16379 \
SEARCH_EVAL_NEO4J_URI=bolt://127.0.0.1:17687 \
pnpm graph:evaluate
```

Omit `SEARCH_EVAL_NEO4J_URI` for a run without Neo4j. For reranking, use an existing
Transformers.js model cache. Set `SEARCH_EVAL_MODEL_CACHE` if the cache is outside
the package default. The cache must contain the model directory, for example
`Xenova/ms-marco-MiniLM-L-6-v2`. The evaluation uses local files and reports
reranking as unavailable when the model is absent.

Use `--file queries.json` to change the query set. Each entry needs a `query` and a
`relevance` map from fixture user ID to an integer grade from 0 to 3. Add `keywords`
to supply fixed query terms for the SQL text arm and graph hints. The evaluator
applies the tracked Drizzle migrations and checks the judgments against the
candidate IDs returned by the PostgreSQL seed.

Remove the disposable services after each run. Omit the Neo4j name if you skipped it.

```sh
docker rm -f search-eval-pg search-eval-redis search-eval-neo4j
```

Run the focused checks with `node --import tsx --test scripts/graph/evaluate-search.test.ts`.

## Read the results

- **Live** calls `SearchEngine.searchLive` against the fixture Redis index. A multiword query often misses because the live lookup uses the entire normalized query as one skill key.
- **Baseline** uses the live results when present. When Redis misses, it calls the migrated `match_candidates_hybrid` function with a null embedding. This measures the Postgres text arm.
- **Graph** runs the app's Neo4j expansion on a subset of the version 3 taxonomy, fetches the expanded skills from Redis, and applies the app's score blend. As in the app, live or expanded Redis hits take precedence over SQL fallback.
- **Rerank** calls the app's cross-encoder with complete fixture summaries. It takes the graph order when available and the baseline order otherwise. The run loads the model before scoring and uses a five-second inference timeout.

nDCG@10 weights higher grades and earlier ranks. MRR uses the first relevant
result anywhere in the retrieved pool. Recall@10 uses all positively graded
IDs as the denominator. A successful stage that returns no relevant result
scores zero and prints the missed IDs. Each aggregate states how many judged
queries contributed to it. Graph averages include queries with expansion data.
Compare per-query scores when stage coverage differs. The evaluation gives
Neo4j up to ten seconds for cold graph queries.

The run covers fixture skill indexing, text recall, graph ranking, and
cross-encoder inference. Embeddings, full text-plus-vector fusion, the LLM
strategist and evaluator, and production retrieval quality remain unmeasured.
