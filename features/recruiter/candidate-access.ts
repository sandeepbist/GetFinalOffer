import { and, eq, exists, inArray, isNull, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "@/db";
import {
  gfoCandidateHiddenOrganisationsTable,
  gfoCandidatesTable,
  gfoContactDetailsTable,
  gfoContactsTable,
  gfoRecruitersTable,
  gfoUserTable,
} from "@/db/schemas";

const recruiterUser = alias(gfoUserTable, "recruiter_user");

export async function getRecruiterViewer(userId: string) {
  const rows = await db
    .select({
      userId: gfoRecruitersTable.userId,
      organisationId: gfoRecruitersTable.organisationId,
    })
    .from(gfoRecruitersTable)
    .innerJoin(recruiterUser, eq(recruiterUser.id, gfoRecruitersTable.userId))
    .where(and(eq(recruiterUser.id, userId), eq(recruiterUser.role, "recruiter")));
  return rows.at(0);
}

export type RecruiterViewer = NonNullable<Awaited<ReturnType<typeof getRecruiterViewer>>>;

function recruiterMembership(viewer: RecruiterViewer) {
  return and(
    eq(gfoRecruitersTable.userId, viewer.userId),
    eq(gfoRecruitersTable.organisationId, viewer.organisationId),
    eq(recruiterUser.role, "recruiter"),
  );
}

export function recruiterMembershipExists(viewer: RecruiterViewer) {
  return exists(db.select({ id: gfoRecruitersTable.userId })
    .from(gfoRecruitersTable)
    .innerJoin(recruiterUser, eq(recruiterUser.id, gfoRecruitersTable.userId))
    .where(recruiterMembership(viewer)));
}

export function candidateVisibleToOrganisation(organisationId: string) {
  return and(
    eq(gfoCandidatesTable.discoverable, true),
    notExists(
      db.select({ id: gfoCandidateHiddenOrganisationsTable.id })
        .from(gfoCandidateHiddenOrganisationsTable)
        .where(and(
          eq(gfoCandidateHiddenOrganisationsTable.candidateUserId, gfoCandidatesTable.userId),
          eq(gfoCandidateHiddenOrganisationsTable.organisationId, organisationId),
        )),
    ),
  );
}

export async function getVisibleCandidateContactDetails(
  viewer: RecruiterViewer,
  candidateIds: string[],
) {
  if (candidateIds.length === 0) return [];

  const acceptedInvite = exists(
    db.select({ id: gfoContactsTable.id })
      .from(gfoContactsTable)
      .innerJoin(gfoContactDetailsTable, eq(gfoContactDetailsTable.contactId, gfoContactsTable.id))
      .where(and(
        eq(gfoContactsTable.recruiterUserId, viewer.userId),
        eq(gfoContactsTable.candidateUserId, gfoCandidatesTable.userId),
        eq(gfoContactsTable.contacter, "recruiter"),
        eq(gfoContactDetailsTable.status, "accepted"),
        isNull(gfoContactDetailsTable.blockedAt),
      ))
  );

  return db
    .select({
      id: gfoCandidatesTable.userId,
      preferences: {
        targetRoles: gfoCandidatesTable.targetRoles,
        workPreference: gfoCandidatesTable.workPreference,
        availability: gfoCandidatesTable.availability,
      },
      email: sql<string>`case when ${acceptedInvite} then ${gfoUserTable.email} else '' end`,
      resumeUrl: sql<string>`case when ${acceptedInvite} then ${gfoCandidatesTable.resumeUrl} else '' end`,
    })
    .from(gfoCandidatesTable)
    .innerJoin(gfoUserTable, eq(gfoUserTable.id, gfoCandidatesTable.userId))
    .innerJoin(gfoRecruitersTable, eq(gfoRecruitersTable.userId, viewer.userId))
    .innerJoin(recruiterUser, eq(recruiterUser.id, gfoRecruitersTable.userId))
    .where(and(
      inArray(gfoCandidatesTable.userId, candidateIds),
      recruiterMembership(viewer),
      candidateVisibleToOrganisation(viewer.organisationId),
    ));
}
