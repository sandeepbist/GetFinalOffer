import { Job } from "bullmq";
import { and, eq, sql } from "drizzle-orm";
import db from "@/db";
import {
  gfoCandidateSkillsTable,
  gfoCandidateResumeVersionsTable,
  gfoCandidatesTable,
  gfoSkillsLibraryTable,
  gfoGraphSyncStateTable,
} from "@/db/schemas";
import { GRAPH_SYNC_QUEUE_NAME, createWorker } from "@/lib/queue";
import { redis } from "@/lib/redis";
import { runCypherWrite } from "@/lib/graph/driver";
import { normalizeSkill, toGraphSkillKey } from "@/lib/graph/normalize-skill";
import { recordGraphOperationalMetric } from "@/lib/graph/metrics";
import type { GraphSyncJobPayload } from "@/lib/graph/sync";
import type { CandidateSkillEvidence } from "@/lib/graph/types";
import { lockCandidate } from "@/features/candidate/candidate-writes";

const EXTRACTED_SKILL_MIN_CONFIDENCE = 0.45;
const EXTRACTED_SKILL_WEIGHT = 0.7;
const indexRedis = redis.duplicate({ commandTimeout: 3000, enableOfflineQueue: false, maxRetriesPerRequest: 0 });

function mergeSkills(
  profileSkills: CandidateSkillEvidence[],
  extractedSkills: CandidateSkillEvidence[]
): CandidateSkillEvidence[] {
  const merged = new Map<string, CandidateSkillEvidence>();

  for (const skill of profileSkills) {
    merged.set(skill.normalizedName, skill);
  }

  for (const skill of extractedSkills) {
    if (skill.confidence < EXTRACTED_SKILL_MIN_CONFIDENCE) continue;

    if (!merged.has(skill.normalizedName)) {
      merged.set(skill.normalizedName, {
        ...skill,
        confidence: Math.min(1, skill.confidence * EXTRACTED_SKILL_WEIGHT),
      });
    }
  }

  return Array.from(merged.values());
}

async function fetchProfileSkills(userId: string, tx: Parameters<typeof lockCandidate>[0]): Promise<CandidateSkillEvidence[]> {
  const rows = await tx
    .select({
      skillId: gfoCandidateSkillsTable.skillId,
      name: gfoSkillsLibraryTable.name,
    })
    .from(gfoCandidateSkillsTable)
    .innerJoin(
      gfoSkillsLibraryTable,
      eq(gfoSkillsLibraryTable.id, gfoCandidateSkillsTable.skillId)
    )
    .where(eq(gfoCandidateSkillsTable.candidateUserId, userId));

  return rows.map((row) => ({
    name: row.name,
    normalizedName: normalizeSkill(row.name),
    source: "profile" as const,
    confidence: 1,
    skillId: row.skillId,
  }));
}

async function fetchExtractedSkillsFromRedis(userId: string): Promise<CandidateSkillEvidence[]> {
  const key = `candidate:extracted-skills:${userId}`;
  const raw = await redis.hgetall(key);
  const parsed: CandidateSkillEvidence[] = [];

  for (const [, value] of Object.entries(raw)) {
    try {
      const item = JSON.parse(value);
      const normalizedName = normalizeSkill(item.name || item.normalizedName || "");
      if (!normalizedName) continue;
      parsed.push({
        name: item.name || normalizedName,
        normalizedName,
        source: "extracted",
        confidence: Number(item.confidence || 0),
      });
    } catch {
      continue;
    }
  }

  return parsed;
}

async function syncCandidateToGraph(
  userId: string,
  skills: CandidateSkillEvidence[]
): Promise<number> {
  if (skills.length === 0) {
    await runCypherWrite(
      `
        MERGE (c:Candidate {userId: $userId})
        SET c.lastSyncedAt = datetime()
        WITH c
        MATCH (c)-[r:HAS_SKILL]->(:Skill)
        DELETE r
      `,
      { userId }
    );
    return 0;
  }

  const result = await runCypherWrite<{ syncedSkills: number }>(
    `
      MERGE (c:Candidate {userId: $userId})
      SET c.lastSyncedAt = datetime()
      WITH c
      UNWIND $skills AS skill
      MERGE (s:Skill {normalizedName: skill.normalizedName})
      ON CREATE SET
        s.name = skill.name,
        s.skillId = coalesce(skill.skillId, randomUUID()),
        s.createdAt = datetime(),
        s.updatedAt = datetime()
      ON MATCH SET
        s.name = coalesce(s.name, skill.name),
        s.updatedAt = datetime()
      MERGE (c)-[r:HAS_SKILL {normalizedName: skill.normalizedName}]->(s)
      SET r.source = skill.source,
          r.confidence = skill.confidence,
          r.updatedAt = datetime()
      WITH c, collect(skill.normalizedName) AS keepSkills
      MATCH (c)-[old:HAS_SKILL]->(existing:Skill)
      WHERE NOT existing.normalizedName IN keepSkills
      DELETE old
      RETURN size(keepSkills) AS syncedSkills
    `,
    {
      userId,
      skills,
    }
  );

  return Number(result[0]?.syncedSkills || 0);
}

async function syncCandidateSkillIndexes(
  userId: string,
  skills: CandidateSkillEvidence[]
): Promise<void> {
  const registryKey = `candidate:skill-indexes:${userId}`;
  const prevSkillKeys = new Set(await indexRedis.smembers(registryKey));
  const nextSkillKeys = new Set<string>();

  for (const skill of skills) {
    const key = toGraphSkillKey(skill.normalizedName || skill.name);
    if (!key) continue;
    nextSkillKeys.add(`idx:skill:${key}`);
  }

  const pipeline = indexRedis.multi();

  for (const skillKey of nextSkillKeys) {
    pipeline.sadd(skillKey, userId);
  }

  for (const staleKey of prevSkillKeys) {
    if (!nextSkillKeys.has(staleKey)) {
      pipeline.srem(staleKey, userId);
    }
  }

  pipeline.del(registryKey);
  if (nextSkillKeys.size > 0) {
    for (const skillKey of nextSkillKeys) {
      pipeline.sadd(registryKey, skillKey);
    }
  }

  const results = await pipeline.exec();
  if (!results || results.some(([error]) => error)) throw new Error("Candidate skill index sync failed");
}

export async function graphSyncProcessor(job: Job<GraphSyncJobPayload>) {
  const { userId } = job.data;
  const result = await db.transaction(async (tx) => {
    // Graph jobs can run on different replicas. Read after taking the lock so
    // old queued jobs always project the current published resume.
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${'candidate-graph:' + userId}, 0))`);
    const [profile] = await tx.select({
      resumeUrl: gfoCandidatesTable.resumeUrl,
      extractedSkills: gfoCandidateResumeVersionsTable.extractedSkills,
    }).from(gfoCandidatesTable).leftJoin(gfoCandidateResumeVersionsTable, and(
      eq(gfoCandidateResumeVersionsTable.candidateUserId, userId),
      eq(gfoCandidateResumeVersionsTable.status, "ready"),
    )).where(eq(gfoCandidatesTable.userId, userId));
    if (!profile) return null;

    const profileSkills = await fetchProfileSkills(userId, tx);
    const extracted = profile.extractedSkills?.map((skill): CandidateSkillEvidence => ({
      name: skill.name,
      normalizedName: normalizeSkill(skill.name),
      source: "extracted",
      confidence: skill.confidence,
    })) ?? await fetchExtractedSkillsFromRedis(userId);
    const merged = mergeSkills(profileSkills, extracted);
    const syncedSkills = await syncCandidateToGraph(userId, merged);

    const candidate = await lockCandidate(tx, userId);
    if (candidate?.resumeUrl !== profile.resumeUrl) return null;
    await syncCandidateSkillIndexes(userId, merged);

    await tx.insert(gfoGraphSyncStateTable).values({
      candidateUserId: userId,
      lastSyncedAt: new Date(),
      lastError: null,
      retryCount: 0,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: gfoGraphSyncStateTable.candidateUserId,
      set: {
        lastSyncedAt: new Date(),
        lastError: null,
        retryCount: 0,
        updatedAt: new Date(),
      },
    });
    return { userId, syncedSkills };
  });
  if (!result) return;

  await recordGraphOperationalMetric("graph_sync_success_count", 1);
  await recordGraphOperationalMetric("graph_synced_skill_count", result.syncedSkills);

  return result;
}

export const graphSyncWorker = createWorker(
  GRAPH_SYNC_QUEUE_NAME,
  graphSyncProcessor,
  1
);

graphSyncWorker.on("failed", async (job, error) => {
  const userId = job?.data?.userId || "";
  if (userId) {
    await db
      .insert(gfoGraphSyncStateTable)
      .values({
        candidateUserId: userId,
        lastError: error.message,
        retryCount: 1,
        updatedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: gfoGraphSyncStateTable.candidateUserId,
        set: {
          lastError: error.message,
          retryCount: (job?.attemptsMade || 0) + 1,
          updatedAt: new Date(),
        },
      });
  }

  await recordGraphOperationalMetric("graph_sync_failure_count", 1);
});
