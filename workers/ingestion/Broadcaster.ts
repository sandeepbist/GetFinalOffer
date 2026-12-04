import { Worker, type ConnectionOptions } from "bullmq";
import { and, eq, isNull } from "drizzle-orm";
import db from "@/db";
import {
    gfoCandidateResumeVersionsTable as resumes,
    gfoCandidateSkillsTable as candidateSkills,
    gfoSkillsLibraryTable as skills,
} from "@/db/schemas";
import { lockCandidate } from "@/features/candidate/candidate-writes";
import { resumeAttemptCondition, resumePath, type ResumeAttempt } from "@/features/candidate/resume-versions";
import { redis } from "@/lib/redis";
import { graphSyncQueue, INGESTION_QUEUE_C } from "@/lib/queue";
import { SemanticCache } from "@/lib/semantic-cache";
import { recordGraphOperationalMetric } from "@/lib/graph/metrics";
import { normalizeSkill, toGraphSkillKey } from "@/lib/graph/normalize-skill";
import { getWorkerDrainDelaySeconds } from "@/lib/worker-config";
import { RESUME_EVIDENCE_TYPE, type ExtractedSkill, type VectorizerOutput } from "./ingestion-dto";
import { publishResume } from "./resume-publication";

const SEARCH_TTL = 60 * 60 * 24 * 30;
// Keep the candidate row lock bounded when Redis is unavailable.
const searchRedis = redis.duplicate({ commandTimeout: 3000, enableOfflineQueue: false, maxRetriesPerRequest: 0 });

type SearchPublication = { userId: string } & (
    { versionId: string; attempt: number } | { legacyResumeUrl: string; extractedSkills: ExtractedSkill[] }
);

export async function syncResumeSearch(payload: SearchPublication) {
    const { userId } = payload;
    const synced = await db.transaction(async (tx) => {
        const candidate = await lockCandidate(tx, userId);
        if (!candidate) return false;
        let extractedSkills: ExtractedSkill[];
        let skillRevision = 0;
        if ("versionId" in payload) {
            if (candidate.resumeUrl !== resumePath(userId, payload.versionId)) return false;
            const [version] = await tx.select({ extractedSkills: resumes.extractedSkills, skillRevision: resumes.skillRevision }).from(resumes)
                .where(and(resumeAttemptCondition(payload), eq(resumes.status, "ready")));
            if (!version) return false;
            extractedSkills = version.extractedSkills ?? [];
            skillRevision = version.skillRevision;
        } else {
            if (candidate.resumeUrl !== payload.legacyResumeUrl) return false;
            extractedSkills = payload.extractedSkills;
        }

        const profileSkills = await tx.select({ name: skills.name }).from(candidateSkills)
            .innerJoin(skills, eq(candidateSkills.skillId, skills.id))
            .where(eq(candidateSkills.candidateUserId, userId));
        const extractedSkillKey = `candidate:extracted-skills:${userId}`;
        const registryKey = `candidate:skill-indexes:${userId}`;
        const previousKeys = await searchRedis.smembers(registryKey);
        const nextKeys = new Set<string>();
        const pipeline = searchRedis.multi().del(extractedSkillKey);

        for (const skill of extractedSkills) {
            const normalizedName = normalizeSkill(skill.name);
            if (normalizedName && skill.confidence >= 0.45) {
                pipeline.hset(extractedSkillKey, normalizedName, JSON.stringify({
                    name: skill.name, normalizedName, confidence: skill.confidence, evidenceType: RESUME_EVIDENCE_TYPE,
                }));
            }
        }
        for (const { name } of [...profileSkills, ...extractedSkills.filter((skill) => skill.confidence >= 0.45)]) {
            const key = toGraphSkillKey(name);
            if (key) nextKeys.add(`idx:skill:${key}`);
        }
        pipeline.del(registryKey);
        for (const key of previousKeys) {
            if (!nextKeys.has(key)) pipeline.srem(key, userId);
        }
        for (const key of nextKeys) pipeline.sadd(key, userId).sadd(registryKey, key);
        pipeline.expire(extractedSkillKey, SEARCH_TTL);
        const shadowKey = `candidate:shadow:${userId}`;
        const now = Date.now();
        pipeline.zadd("search:pool:all", now, userId).hset(shadowKey, {
            exp: candidate.yearsExperience,
            loc: candidate.location.toLowerCase(),
            role: candidate.professionalTitle?.toLowerCase() || "",
            indexedAt: now,
        }).expire(shadowKey, SEARCH_TTL);
        const results = await pipeline.exec();
        if (!results || results.some(([error]) => error)) throw new Error("Resume search projection failed");
        return { skillRevision };
    });
    if (!synced) return;

    const jobId = "versionId" in payload ? `graph-resume-${payload.versionId}-${synced.skillRevision}` : `graph-sync-${userId}`;
    await graphSyncQueue.add("sync-candidate-graph", { userId, reason: "resume_ingestion" }, { jobId });
    await SemanticCache.invalidateCandidate(userId);
    if ("versionId" in payload) {
        const searchableAt = new Date();
        const [version] = await db.update(resumes).set({ searchSyncedAt: searchableAt }).where(and(
            resumeAttemptCondition(payload), eq(resumes.status, "ready"),
            eq(resumes.skillRevision, synced.skillRevision), isNull(resumes.searchSyncedAt),
        )).returning({ uploadCompletedAt: resumes.uploadCompletedAt });
        if (synced.skillRevision === 0 && version?.uploadCompletedAt) {
            const elapsed = Math.max(0, searchableAt.getTime() - version.uploadCompletedAt.getTime());
            await Promise.all([
                recordGraphOperationalMetric("resume_upload_to_searchable_count"),
                recordGraphOperationalMetric("resume_upload_to_searchable_ms_sum", elapsed),
            ]).catch(() => console.warn("Could not record resume search latency"));
        }
    }
}

export const broadcasterWorker = new Worker<VectorizerOutput | ResumeAttempt>(
    INGESTION_QUEUE_C,
    async (job) => {
        const [output] = Object.values(await job.getChildrenValues<VectorizerOutput>());
        if ("versionId" in job.data) {
            if (!output) throw new Error("Resume embedding result is missing");
            return publishResume(output, job.data);
        }
        const legacy = output ?? job.data;
        if (legacy.legacyResumeUrl && await publishResume(legacy)) {
            await syncResumeSearch({ userId: legacy.userId, legacyResumeUrl: legacy.legacyResumeUrl,
                extractedSkills: legacy.extractedSkills });
            return true;
        }
        return false;
    },
    {
        connection: redis as unknown as ConnectionOptions,
        concurrency: 1,
        drainDelay: getWorkerDrainDelaySeconds() * 1000,
        maxStalledCount: 2,
        stalledInterval: 30 * 1000,
    }
);
