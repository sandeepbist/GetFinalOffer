import { and, eq, inArray, notInArray } from "drizzle-orm";
import db from "@/db";
import {
  gfoCandidateHiddenOrganisationsTable as hiddenOrganisations,
  gfoCandidateInterviewProgressTable as interviews,
  gfoCandidatesTable as candidates,
  gfoCandidateSkillsTable as candidateSkills,
  gfoPartnerOrganisationsTable as organisations,
  gfoSkillsLibraryTable as skills,
  gfoVerificationDocumentsTable as documents,
  gfoVerificationRequestsTable as requests,
} from "@/db/schemas";
import type { CandidateProfileInput, InterviewProgressEntryInput } from "@/features/common/api/validation";

export class CandidateWriteError extends Error {}

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export async function lockCandidate(tx: Transaction, userId: string) {
  const [candidate] = await tx.select().from(candidates)
    .where(eq(candidates.userId, userId)).for("update");
  return candidate;
}

async function writeInterviews(
  tx: Transaction, userId: string, entries: InterviewProgressEntryInput[], replace: boolean,
) {
  const ids = new Set(entries.map((entry) => entry.id));
  if (ids.size !== entries.length) throw new CandidateWriteError("Duplicate interview IDs");

  const owned = eq(interviews.candidateUserId, userId);
  const existing = await tx.select().from(interviews).where(owned).for("update");
  const byId = new Map(existing.map((entry) => [entry.id, entry]));

  for (const { id, companyId, position, roundsCleared, totalRounds, status, dateCleared } of entries) {
    const values = { companyId, position, roundsCleared, totalRounds, status, dateCleared: new Date(dateCleared) };
    const current = byId.get(id);
    if (!current) {
      const [inserted] = await tx.insert(interviews).values({ id, candidateUserId: userId, ...values })
        .onConflictDoNothing({ target: interviews.id }).returning({ id: interviews.id });
      if (!inserted) throw new CandidateWriteError("Interview ID is unavailable");
    } else if (
      current.companyId !== companyId || current.position !== position ||
      current.roundsCleared !== roundsCleared || current.totalRounds !== totalRounds ||
      current.status !== status || current.dateCleared.getTime() !== values.dateCleared.getTime()
    ) {
      await tx.update(interviews).set({
        ...values, verificationStatus: "unverified", verificationRequestedAt: null, updatedAt: new Date(),
      }).where(and(owned, eq(interviews.id, id)));
    }
  }

  const removed = replace ? existing.filter((entry) => !ids.has(entry.id)).map((entry) => entry.id) : [];
  if (!removed.length) return [];

  const requestScope = and(eq(requests.scope, "candidate_interview"),
    eq(requests.requestedByUserId, userId), inArray(requests.targetId, removed));
  const orphanedDocs = await tx.select({ path: documents.storagePath }).from(documents)
    .innerJoin(requests, eq(requests.id, documents.verificationRequestId)).where(requestScope);
  await tx.delete(requests).where(requestScope);
  await tx.delete(interviews).where(and(owned, inArray(interviews.id, removed)));
  return orphanedDocs.map(({ path }) => path);
}

export async function saveCandidateProfile(
  userId: string,
  { skillIds, interviewProgress, ...profile }: Omit<CandidateProfileInput, "interviewProgress"> &
    Partial<Pick<CandidateProfileInput, "interviewProgress">>,
) {
  await db.transaction(async (tx) => {
    await tx.insert(candidates).values({ userId, ...profile, resumeUrl: "" })
      .onConflictDoUpdate({ target: candidates.userId, set: { ...profile, updatedAt: new Date() } });

    const ids = [...new Set(skillIds)];
    if (ids.length) {
      const found = await tx.select({ id: skills.id }).from(skills).where(inArray(skills.id, ids));
      if (found.length !== ids.length) throw new CandidateWriteError("Unknown skill ID");
    }

    const owned = eq(candidateSkills.candidateUserId, userId);
    await tx.delete(candidateSkills).where(ids.length ? and(owned, notInArray(candidateSkills.skillId, ids)) : owned);
    const existing = await tx.select({ id: candidateSkills.skillId }).from(candidateSkills).where(owned);
    const existingIds = new Set(existing.map(({ id }) => id));
    const additions = ids.filter((id) => !existingIds.has(id));
    if (additions.length) {
      await tx.insert(candidateSkills).values(additions.map((skillId) => ({ candidateUserId: userId, skillId })));
    }

    if (interviewProgress?.length) await writeInterviews(tx, userId, interviewProgress, false);
  });
}

export async function replaceCandidateProgress(userId: string, entries: InterviewProgressEntryInput[]) {
  return db.transaction(async (tx) => {
    if (!await lockCandidate(tx, userId)) return null;
    return writeInterviews(tx, userId, entries, true);
  });
}

export async function replaceHiddenOrganisations(userId: string, ids: string[]) {
  return db.transaction(async (tx) => {
    if (!await lockCandidate(tx, userId)) return null;
    const uniqueIds = [...new Set(ids)];
    const found = uniqueIds.length
      ? await tx.select({ id: organisations.id }).from(organisations).where(inArray(organisations.id, uniqueIds))
      : [];
    if (found.length !== uniqueIds.length) throw new CandidateWriteError("Unknown organisation ID");
    const previous = await tx.delete(hiddenOrganisations)
      .where(eq(hiddenOrganisations.candidateUserId, userId))
      .returning({ organisationId: hiddenOrganisations.organisationId });
    if (found.length) {
      await tx.insert(hiddenOrganisations).values(found.map(({ id }) => ({ candidateUserId: userId, organisationId: id })));
    }
    const revealed = previous.filter(({ organisationId }) => !uniqueIds.includes(organisationId));
    if (revealed.length) {
      await tx.update(candidates).set({ updatedAt: new Date() }).where(eq(candidates.userId, userId));
    }
    return revealed;
  });
}
