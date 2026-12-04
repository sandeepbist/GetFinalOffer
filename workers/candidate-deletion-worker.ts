import { and, eq, isNull, lte, or, sql } from "drizzle-orm";
import db from "@/db";
import { gfoCandidateDeletionJobsTable as deletions, gfoSearchLogsTable as searchLogs } from "@/db/schemas";
import { isGraphConfigured } from "@/lib/graph/config";
import { getNeo4jDriver, runCypherWrite } from "@/lib/graph/driver";
import { broadcasterQueue, graphSyncQueue, vectorizerQueue } from "@/lib/queue";
import { redis } from "@/lib/redis";
import { SemanticCache } from "@/lib/semantic-cache";
import { supabase } from "@/lib/supabase";
import { SYNC_POOL_KEY } from "@/lib/sync-buffer";
import { extractorQueue } from "./ingestion/queue-alerts";

type Bucket = "Resume" | "Verifications";
type Deletion = typeof deletions.$inferSelect;
const pageSize = 100;
let running = false;

async function listPaths(bucket: Bucket, folder: string, prefix: string) {
  const paths: string[] = [];
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await supabase.storage.from(bucket).list(folder, {
      offset, limit: pageSize, sortBy: { column: "name", order: "asc" }, search: prefix || undefined,
    });
    if (error) throw new Error("File listing failed");
    for (const file of data) {
      if (file.id && file.name.startsWith(prefix)) paths.push(folder ? `${folder}/${file.name}` : file.name);
    }
    if (data.length < pageSize) return paths;
  }
}

async function removeFiles(bucket: Bucket, paths: string[]) {
  const unique = [...new Set(paths)];
  for (let index = 0; index < unique.length; index += pageSize) {
    const { error } = await supabase.storage.from(bucket).remove(unique.slice(index, index + pageSize));
    if (error) throw new Error("File deletion failed");
  }
}

async function purgeCandidateFiles(candidateId: string, job: Deletion) {
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL || !process.env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error("Storage credentials are missing");
  }

  const legacy = (await listPaths("Resume", "", candidateId + "-"))
    .filter((path) => /^\d{13}-/.test(path.slice(candidateId.length + 1)));
  const versioned = await listPaths("Resume", "versions/" + encodeURIComponent(candidateId), "");
  const verification = await listPaths("Verifications", "profile/" + candidateId, "");
  for (const id of job.interviewIds) {
    verification.push(...await listPaths("Verifications", "interview/" + id, ""));
  }
  await removeFiles("Resume", [...job.resumePaths, ...legacy, ...versioned]);
  await removeFiles("Verifications", [...job.verificationPaths, ...verification]);
}

function belongsToCandidate(data: unknown, candidateId: string): boolean {
  if (typeof data !== "object" || !data) return false;
  if ("userId" in data && data.userId === candidateId) return true;
  if ("originalEvent" in data) return belongsToCandidate(data.originalEvent, candidateId);
  if ("metadata" in data && typeof data.metadata === "object" && data.metadata) {
    return "candidateId" in data.metadata && data.metadata.candidateId === candidateId;
  }
  return false;
}

async function purgeQueueJobs(candidateId: string) {
  const queues = [broadcasterQueue, vectorizerQueue, extractorQueue, graphSyncQueue];
  for (const queue of queues) {
    const prefix = queue.toKey("");
    let cursor = "0";
    do {
      const [next, keys] = await redis.scan(cursor, "MATCH", queue.toKey("*"), "COUNT", pageSize, "TYPE", "hash");
      cursor = next;
      for (const key of keys) {
        const id = key.slice(prefix.length);
        if (id.includes(":") || !await redis.hexists(key, "data")) continue;
        const job = await queue.getJob(id);
        if (!job) continue;
        const matches = belongsToCandidate(job.data, candidateId) || belongsToCandidate(job.returnvalue, candidateId);
        const legacyParent = !job.data?.userId && (queue === broadcasterQueue || queue === vectorizerQueue);
        if (matches || (legacyParent && Object.values(await job.getChildrenValues()).some((value) => belongsToCandidate(value, candidateId)))) {
          await job.remove({ removeChildren: true });
        }
      }
    } while (cursor !== "0");
  }
}

async function purgeCandidateRedis(candidateId: string) {
  let cursor = "0";
  do {
    const [next, keys] = await redis.scan(cursor, "MATCH", "idx:skill:*", "COUNT", 100);
    cursor = next;
    const pipeline = redis.pipeline();
    for (const key of keys) pipeline.srem(key, candidateId);
    const results = await pipeline.exec();
    if (!results || results.some(([error]) => error)) throw new Error("Skill membership deletion failed");
  } while (cursor !== "0");

  for (const key of ["analytics:buffer", "analytics:dlq"]) {
    const matches: string[] = [];
    for (let offset = 0; ; offset += pageSize) {
      const events = await redis.lrange(key, offset, offset + pageSize - 1);
      for (const serialized of events) {
        try {
          if (belongsToCandidate(JSON.parse(serialized), candidateId)) matches.push(serialized);
        } catch {
          continue;
        }
      }
      if (events.length < pageSize) break;
    }
    for (const event of matches) await redis.lrem(key, 0, event);
  }

  await redis.zrem("search:pool:all", candidateId);
  await redis.srem(SYNC_POOL_KEY, candidateId);
  await redis.del(`candidate:shadow:${candidateId}`, `candidate:extracted-skills:${candidateId}`,
    `candidate:skill-indexes:${candidateId}`);
  await SemanticCache.invalidateCandidate(candidateId);
}

export async function processCandidateDeletions() {
  if (running) return;
  running = true;
  try {
    for (let batch = 0; batch < 3; batch += 1) {
      const processed = await db.transaction(async (tx) => {
        const [job] = await tx.select().from(deletions)
          .where(and(isNull(deletions.completedAt), lte(deletions.nextAttemptAt, new Date())))
          .orderBy(deletions.nextAttemptAt).limit(1).for("update", { skipLocked: true });
        if (!job?.candidateId) return false;

        const candidateId = job.candidateId;
        try {
          await purgeCandidateFiles(candidateId, job);
          await purgeQueueJobs(candidateId);
          await purgeCandidateRedis(candidateId);
          if (isGraphConfigured()) {
            if (!await getNeo4jDriver()) throw new Error("Graph driver unavailable");
            await runCypherWrite("MATCH (c:Candidate {userId: $userId}) DETACH DELETE c", { userId: candidateId });
          }
          await tx.delete(searchLogs).where(or(
            eq(searchLogs.recruiterUserId, candidateId),
            sql`${searchLogs.metadata} ->> 'candidateId' = ${candidateId}`,
          ));
          await tx.update(deletions).set({
            candidateId: null, resumePaths: [], verificationPaths: [], interviewIds: [],
            completedAt: new Date(),
          }).where(eq(deletions.id, job.id));
        } catch {
          const attempts = job.attempts + 1;
          const minutes = Math.min(360, 5 * 2 ** Math.min(attempts - 1, 7));
          await tx.update(deletions).set({
            attempts, nextAttemptAt: new Date(Date.now() + minutes * 60_000),
          }).where(eq(deletions.id, job.id));
          console.warn("Candidate cleanup will retry", { receipt: job.id, attempts });
        }
        return true;
      });
      if (!processed) break;
    }
  } finally {
    running = false;
  }
}
