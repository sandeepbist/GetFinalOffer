import { and, eq, inArray, isNull, or } from "drizzle-orm";
import db from "@/db";
import {
  gfoCandidateResumeChunksTable as chunks,
  gfoCandidateResumeVersionsTable as resumes,
  gfoCandidatesTable as candidates,
} from "@/db/schemas";
import { lockCandidate } from "@/features/candidate/candidate-writes";
import { resumeAttemptCondition, resumePath, type ResumeAttempt } from "@/features/candidate/resume-versions";
import { RESUME_EVIDENCE_TYPE, type VectorizerOutput } from "./ingestion-dto";

const pending = inArray(resumes.status, ["queued", "processing"]);

export async function isResumeAttemptPending(payload: ResumeAttempt) {
  const [version] = await db.select({ id: resumes.id }).from(resumes)
    .where(and(resumeAttemptCondition(payload), pending));
  return Boolean(version);
}

export async function startResumeAttempt(payload: ResumeAttempt) {
  const [version] = await db.update(resumes).set({ status: "processing" })
    .where(and(resumeAttemptCondition(payload), pending)).returning({ sizeBytes: resumes.sizeBytes });
  if (!version) return null;
  const [profile] = await db.select({ bio: candidates.bio }).from(candidates)
    .where(eq(candidates.userId, payload.userId));
  return profile ? { ...version, ...profile } : null;
}

export function failResumeAttempt(payload: ResumeAttempt) {
  return db.update(resumes).set({ status: "failed" }).where(and(resumeAttemptCondition(payload), pending));
}

export function getUnfinishedResumes() {
  return db.select({ versionId: resumes.id, userId: resumes.candidateUserId, attempt: resumes.attempt, status: resumes.status })
    .from(resumes).where(or(pending, and(eq(resumes.status, "ready"), isNull(resumes.searchSyncedAt))));
}

export async function publishResume(output: VectorizerOutput, payload?: ResumeAttempt) {
  const { userId, vectors, rawChunks, extractedSkills, legacyResumeUrl } = output;
  if (payload && payload.userId !== userId) throw new Error("Resume owner mismatch");

  return db.transaction(async (tx) => {
    const candidate = await lockCandidate(tx, userId);
    if (!candidate) return false;
    if (payload) {
      const [version] = await tx.select({ id: resumes.id }).from(resumes)
        .where(and(resumeAttemptCondition(payload), eq(resumes.status, "processing"))).for("update");
      if (!version) return false;
    } else if (!legacyResumeUrl || legacyResumeUrl !== candidate.resumeUrl) {
      return false;
    }

    if (!rawChunks.length || vectors.length !== rawChunks.length ||
        rawChunks.some((_, index) => vectors[index]?.length !== 1536 || !vectors[index].every(Number.isFinite))) {
      throw new Error("Resume has incomplete embeddings");
    }

    await tx.delete(chunks).where(eq(chunks.candidateUserId, userId));
    await tx.insert(chunks).values(rawChunks.map((chunkContent, chunkIndex) => ({
      candidateUserId: userId, chunkContent, chunkIndex, embedding: vectors[chunkIndex],
    })));
    if (payload) {
      await tx.update(candidates).set({ resumeUrl: resumePath(userId, payload.versionId) })
        .where(eq(candidates.userId, userId));
      await tx.update(resumes).set({ status: "superseded" })
        .where(and(eq(resumes.candidateUserId, userId), eq(resumes.status, "ready")));
      await tx.update(resumes).set({
        status: "ready",
        extractedSkills: extractedSkills.map((skill) => ({ ...skill, evidenceType: RESUME_EVIDENCE_TYPE })),
      }).where(resumeAttemptCondition(payload));
    }
    return true;
  });
}
