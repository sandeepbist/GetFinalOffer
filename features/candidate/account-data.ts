import { and, eq, inArray, or, sql } from "drizzle-orm";
import db from "@/db";
import {
  gfoAdminDecisionsTable as adminDecisions,
  gfoCandidateDeletionJobsTable as deletionJobs,
  gfoCandidateHiddenOrganisationsTable as hiddenOrganisations,
  gfoCandidateInterviewProgressTable as interviews,
  gfoCandidateResumeVersionsTable as resumes,
  gfoCandidateSkillsTable as userSkills,
  gfoCandidatesTable as candidates,
  gfoContactDetailsTable as contactDetails,
  gfoContactsTable as contacts,
  gfoRecruiterInvitesTable as orgInvites,
  gfoSearchLogsTable as searchLogs,
  gfoSkillsLibraryTable as skillNames,
  gfoUserTable as users,
  gfoVerificationDocumentsTable as docs,
  gfoVerificationRequestsTable as verifications,
  gfoVerificationTable as authTokens,
} from "@/db/schemas";
import { getResumeStoragePath } from "@/lib/resume-storage";
import { resumePath } from "./resume-versions";
import { lockCandidate } from "./candidate-writes";

type Transaction = Parameters<typeof lockCandidate>[0];

function readVerificationFiles(tx: Transaction, userId: string) {
  return tx.select({
    path: docs.storagePath,
    name: docs.originalFileName,
    requestId: docs.verificationRequestId,
  }).from(docs).innerJoin(verifications, eq(verifications.id, docs.verificationRequestId))
    .where(and(eq(verifications.requestedByUserId, userId), eq(docs.storageBucket, "Verifications")));
}

function readResumeVersions(tx: Transaction, userId: string) {
  return tx.select({
    id: resumes.id, fileName: resumes.fileName, status: resumes.status, extractedSkills: resumes.extractedSkills,
  }).from(resumes).where(eq(resumes.candidateUserId, userId));
}

export function getCandidateExport(userId: string) {
  return db.transaction(async (tx) => {
    const [account] = await tx.select({
      id: users.id, name: users.name, email: users.email, emailVerified: users.emailVerified,
      image: users.image, createdAt: users.createdAt,
    }).from(users).where(and(eq(users.id, userId), eq(users.role, "candidate")));
    if (!account) return null;

    const [[profile], skills, progress, hidden, requests, files, versions, invites] = await Promise.all([
      tx.select().from(candidates).where(eq(candidates.userId, userId)),
      tx.select({ id: userSkills.skillId, name: skillNames.name }).from(userSkills)
        .innerJoin(skillNames, eq(skillNames.id, userSkills.skillId)).where(eq(userSkills.candidateUserId, userId)),
      tx.select().from(interviews).where(eq(interviews.candidateUserId, userId)),
      tx.select({ organisationId: hiddenOrganisations.organisationId }).from(hiddenOrganisations)
        .where(eq(hiddenOrganisations.candidateUserId, userId)),
      tx.select({
        id: verifications.id, scope: verifications.scope, subject: verifications.subject,
        notes: verifications.notes, status: verifications.status, requestedAt: verifications.requestedAt,
        reviewedAt: verifications.reviewedAt, decisionNote: verifications.decisionNote,
      }).from(verifications).where(eq(verifications.requestedByUserId, userId)),
      readVerificationFiles(tx, userId),
      readResumeVersions(tx, userId),
      tx.select({
        id: contacts.id, contactedAt: contacts.contactedAt, status: contactDetails.status,
        reportedAt: contactDetails.reportedAt, blockedAt: contactDetails.blockedAt,
      }).from(contacts).leftJoin(contactDetails, eq(contactDetails.contactId, contacts.id))
        .where(eq(contacts.candidateUserId, userId)),
    ]);

    const legacyPath = profile && getResumeStoragePath(profile.resumeUrl);
    const resumeFiles = versions.map(({ id, fileName }) => ({ path: resumePath(userId, id), name: fileName }));
    if (legacyPath && !resumeFiles.some(({ path }) => path === legacyPath)) {
      resumeFiles.push({ path: legacyPath, name: "Current resume.pdf" });
    }
    const candidateProfile = profile ? {
      professionalTitle: profile.professionalTitle, currentRole: profile.currentRole,
      yearsExperience: profile.yearsExperience, location: profile.location, bio: profile.bio,
      verificationStatus: profile.verificationStatus, discoverable: profile.discoverable,
      targetRoles: profile.targetRoles, workPreference: profile.workPreference, availability: profile.availability,
    } : null;
    return { account, candidateProfile, skills, progress, hiddenOrganisations: hidden, requests, files, versions, resumeFiles, invites };
  }, { isolationLevel: "repeatable read", accessMode: "read only" });
}

export function requestCandidateDeletion(userId: string) {
  return db.transaction(async (tx) => {
    const profile = await lockCandidate(tx, userId);
    const [account] = await tx.select({ email: users.email }).from(users)
      .where(and(eq(users.id, userId), eq(users.role, "candidate"))).for("update");
    if (!account) return null;

    const [files, versions, interviewRows, requests] = await Promise.all([
      readVerificationFiles(tx, userId),
      readResumeVersions(tx, userId),
      tx.select({ id: interviews.id }).from(interviews).where(eq(interviews.candidateUserId, userId)),
      tx.select({ id: verifications.id }).from(verifications).where(eq(verifications.requestedByUserId, userId)),
    ]);
    const resumePaths = versions.map(({ id }) => resumePath(userId, id));
    const active = profile && getResumeStoragePath(profile.resumeUrl);
    if (active && !resumePaths.includes(active)) resumePaths.push(active);

    const [job] = await tx.insert(deletionJobs).values({
      candidateId: userId,
      resumePaths,
      verificationPaths: files.map(({ path }) => path),
      interviewIds: interviewRows.map(({ id }) => id),
      // A previously issued upload URL can remain usable for two hours.
      nextAttemptAt: new Date(Date.now() + 130 * 60_000),
    }).returning({ receipt: deletionJobs.id });

    await tx.delete(contacts).where(or(eq(contacts.candidateUserId, userId), eq(contacts.recruiterUserId, userId)));
    await tx.delete(searchLogs).where(or(
      eq(searchLogs.recruiterUserId, userId),
      sql`${searchLogs.metadata} ->> 'candidateId' = ${userId}`,
    ));
    if (requests.length) {
      await tx.delete(adminDecisions).where(and(
        eq(adminDecisions.targetType, "verification_request"),
        inArray(adminDecisions.targetId, requests.map(({ id }) => id)),
      ));
    }
    await tx.delete(authTokens).where(or(eq(authTokens.value, userId), eq(authTokens.identifier, account.email)));
    await tx.delete(orgInvites).where(eq(orgInvites.email, account.email.toLowerCase()));
    await tx.delete(users).where(eq(users.id, userId));
    return job;
  });
}
