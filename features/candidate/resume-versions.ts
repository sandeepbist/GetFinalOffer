import { and, desc, eq, inArray, lt, notInArray } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "@/db";
import { gfoCandidateResumeVersionsTable as resumes, gfoCandidatesTable as candidates } from "@/db/schemas";
import { lockCandidate } from "./candidate-writes";
import type { ResumeStatus } from "./resume-contract";

export type ResumeVersion = typeof resumes.$inferSelect;
export type ResumeAttempt = { userId: string; versionId: string; attempt: number };

export function resumePath(userId: string, versionId: string) {
  return `versions/${encodeURIComponent(userId)}/${versionId}.pdf`;
}

export function resumeAttemptCondition({ userId, versionId, attempt }: ResumeAttempt) {
  return and(eq(resumes.candidateUserId, userId), eq(resumes.id, versionId), eq(resumes.attempt, attempt));
}

export async function createResumeVersion(userId: string, file: { name: string; size: number }) {
  return db.transaction(async (tx) => {
    if (!await lockCandidate(tx, userId)) return null;
    const [latest] = await tx.select({ version: resumes.version }).from(resumes)
      .where(eq(resumes.candidateUserId, userId)).orderBy(desc(resumes.version)).limit(1);
    const [created] = await tx.insert(resumes).values({
      candidateUserId: userId, version: (latest?.version ?? 0) + 1, fileName: file.name, sizeBytes: file.size,
    }).returning();
    return created;
  });
}

export async function getResumeVersion(userId: string, id: string) {
  const [version] = await db.select().from(resumes).where(and(eq(resumes.candidateUserId, userId), eq(resumes.id, id)));
  return version;
}

export async function completeResumeVersion(userId: string, id: string) {
  return db.transaction(async (tx) => {
    if (!await lockCandidate(tx, userId)) return null;
    const owned = eq(resumes.candidateUserId, userId);
    const match = and(owned, eq(resumes.id, id));
    const [version] = await tx.select().from(resumes).where(match).for("update");
    if (!version || version.status !== "uploading") return version;
    await tx.update(resumes).set({ status: "superseded" }).where(and(
      owned, lt(resumes.version, version.version), inArray(resumes.status, ["uploading", "queued", "processing", "failed"]),
    ));
    const [queued] = await tx.update(resumes).set({ status: "queued", uploadCompletedAt: new Date() }).where(match).returning();
    return queued;
  });
}

export async function retryResumeVersion(userId: string, id: string) {
  return db.transaction(async (tx) => {
    if (!await lockCandidate(tx, userId)) return null;
    const match = and(eq(resumes.candidateUserId, userId), eq(resumes.id, id));
    const [version] = await tx.select().from(resumes).where(match).for("update");
    if (!version || version.status !== "failed") return version;
    const [queued] = await tx.update(resumes).set({ status: "queued", attempt: version.attempt + 1 })
      .where(match).returning();
    return queued;
  });
}

export function publicResumeStatus(version: Pick<ResumeVersion, "id" | "status" | "fileName">): ResumeStatus | null {
  const { id, status, fileName } = version;
  return status === "uploading" || status === "superseded" ? null : { id, status, fileName };
}

export async function getResumeView(userId: string) {
  const ready = alias(resumes, "ready_resume");
  const [profile] = await db.select({
    path: candidates.resumeUrl,
    fileName: ready.fileName,
    version: { id: resumes.id, status: resumes.status, fileName: resumes.fileName },
  })
    .from(candidates).leftJoin(resumes, and(
      eq(candidates.userId, resumes.candidateUserId), notInArray(resumes.status, ["uploading", "superseded"]),
    )).leftJoin(ready, and(eq(candidates.userId, ready.candidateUserId), eq(ready.status, "ready")))
    .where(eq(candidates.userId, userId)).orderBy(desc(resumes.version)).limit(1);
  return {
    path: profile?.path ?? "",
    fileName: profile?.fileName ?? null,
    resume: profile?.version ? publicResumeStatus(profile.version) : null,
  };
}
