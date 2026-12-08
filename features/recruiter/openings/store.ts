import { and, asc, desc, eq, isNull, sql } from "drizzle-orm";
import db from "@/db";
import {
  gfoCandidatesTable as candidates,
  gfoJobOpeningsTable as openings,
  gfoOpeningShortlistTable as shortlist,
  gfoRecruitersTable as recruiters,
  gfoUserTable as users,
} from "@/db/schemas";
import { candidateVisibleToOrganisation, type RecruiterViewer } from "@/features/recruiter/candidate-access";
import type { OpeningFields, ShortlistAction } from "./contracts";

const openingScope = (viewer: RecruiterViewer, id: string) =>
  and(eq(openings.id, id), eq(openings.organisationId, viewer.organisationId));

export const listOpenings = (viewer: RecruiterViewer) =>
  db.select({
    id: openings.id,
    title: openings.title,
    requirements: openings.requirements,
    archivedAt: openings.archivedAt,
  })
    .from(openings).where(eq(openings.organisationId, viewer.organisationId))
    .orderBy(desc(openings.createdAt), asc(openings.id));

export type Opening = Awaited<ReturnType<typeof listOpenings>>[number];

export async function saveOpening(viewer: RecruiterViewer, fields: OpeningFields, id?: string) {
  const values = id
    ? await db.update(openings).set(fields)
      .where(and(openingScope(viewer, id), isNull(openings.archivedAt))).returning({ id: openings.id })
    : await db.insert(openings).values({ ...fields, organisationId: viewer.organisationId }).returning({ id: openings.id });
  return values[0];
}

export async function setOpeningArchived(viewer: RecruiterViewer, id: string, archived: boolean) {
  const [opening] = await db.update(openings)
    .set({ archivedAt: archived ? sql`coalesce(${openings.archivedAt}, now())` : null })
    .where(openingScope(viewer, id))
    .returning({ id: openings.id, archivedAt: openings.archivedAt });
  return opening;
}

export async function getOpeningShortlist(viewer: RecruiterViewer, id: string) {
  const [opening] = await db.select({ id: openings.id }).from(openings).where(openingScope(viewer, id));
  if (!opening) return null;

  const [entries, teammates] = await Promise.all([
    db.select({
      id: shortlist.candidateId,
      name: users.name,
      title: candidates.professionalTitle,
      status: shortlist.status,
      assigneeId: shortlist.assigneeId,
    }).from(shortlist)
      .innerJoin(openings, eq(openings.id, shortlist.openingId))
      .innerJoin(candidates, eq(candidates.userId, shortlist.candidateId))
      .innerJoin(users, eq(users.id, candidates.userId))
      .where(and(openingScope(viewer, id), candidateVisibleToOrganisation(viewer.organisationId)))
      .orderBy(desc(shortlist.updatedAt), asc(shortlist.candidateId)),
    db.select({ id: recruiters.userId, name: users.name })
      .from(recruiters).innerJoin(users, eq(users.id, recruiters.userId))
      .where(and(eq(recruiters.organisationId, viewer.organisationId), eq(users.role, "recruiter")))
      .orderBy(users.name, recruiters.userId),
  ]);
  const availableAssignees = new Set(teammates.map(({ id }) => id));
  return {
    entries: entries.map((entry) => ({
      ...entry,
      assigneeId: entry.assigneeId && availableAssignees.has(entry.assigneeId) ? entry.assigneeId : null,
    })),
    teammates,
  };
}

export function updateOpeningShortlist(viewer: RecruiterViewer, id: string, input: ShortlistAction) {
  return db.transaction(async (tx) => {
    const [opening] = await tx.select({ archivedAt: openings.archivedAt }).from(openings)
      .where(openingScope(viewer, id)).for("share");
    if (!opening) return "unavailable";
    if (opening.archivedAt) return "archived";

    const entry = and(eq(shortlist.openingId, id), eq(shortlist.candidateId, input.candidateId));
    if (input.action === "remove") {
      await tx.delete(shortlist).where(entry);
      return "saved";
    }

    const [candidate] = await tx.select({ id: candidates.userId }).from(candidates)
      .where(eq(candidates.userId, input.candidateId)).for("update");
    if (!candidate) return "unavailable";
    const [visible] = await tx.select({ id: candidates.userId }).from(candidates)
      .where(and(eq(candidates.userId, candidate.id), candidateVisibleToOrganisation(viewer.organisationId)));
    if (!visible) return "unavailable";

    if (input.action === "add") {
      await tx.insert(shortlist).values({ openingId: id, candidateId: candidate.id }).onConflictDoNothing();
      return "saved";
    }

    if (input.assigneeId) {
      const [assignee] = await tx.select({ id: recruiters.userId })
        .from(recruiters).innerJoin(users, eq(users.id, recruiters.userId)).where(and(
          eq(recruiters.userId, input.assigneeId),
          eq(recruiters.organisationId, viewer.organisationId),
          eq(users.role, "recruiter"),
        )).for("share", { of: [recruiters, users] });
      if (!assignee) return "invalid-assignee";
    }

    const [updated] = await tx.update(shortlist)
      .set({ status: input.status, assigneeId: input.assigneeId, updatedAt: new Date() })
      .where(entry).returning({ id: shortlist.candidateId });
    return updated ? "saved" : "unavailable";
  });
}
