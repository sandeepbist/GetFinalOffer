import { and, count, eq, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import db from "@/db";
import {
  gfoCandidatesTable as candidates,
  gfoContactDetailsTable as details,
  gfoContactsTable as contacts,
  gfoPartnerOrganisationsTable as organisations,
  gfoRecruitersTable as recruiters,
  gfoUserTable as users,
} from "@/db/schemas";
import { candidateVisibleToOrganisation } from "@/features/recruiter/candidate-access";

const organisationInviteLimit = 30;
const recruiterAccount = alias(users, "invite_recruiter");
const candidateAccount = alias(users, "invite_candidate");

export async function createRecruiterInvite(recruiterId: string, candidateId: string) {
  return db.transaction(async (tx) => {
    const [organisation] = await tx.select({ id: organisations.id })
      .from(recruiters)
      .innerJoin(organisations, eq(organisations.id, recruiters.organisationId))
      .innerJoin(recruiterAccount, eq(recruiterAccount.id, recruiters.userId))
      .where(and(eq(recruiters.userId, recruiterId), eq(recruiterAccount.role, "recruiter")))
      .for("update", { of: [organisations, recruiters] });
    if (!organisation) return "forbidden";

    const [candidate] = await tx.select({ id: candidates.userId }).from(candidates)
      .where(eq(candidates.userId, candidateId)).for("update");
    if (!candidate) return "hidden";

    const [visible] = await tx.select({ id: candidates.userId }).from(candidates)
      .where(and(eq(candidates.userId, candidateId), candidateVisibleToOrganisation(organisation.id)));
    if (!visible) return "hidden";

    const pair = and(eq(contacts.recruiterUserId, recruiterId), eq(contacts.candidateUserId, candidateId));
    const [existing] = await tx.select({ id: contacts.id, blockedAt: details.blockedAt })
      .from(contacts).leftJoin(details, eq(details.contactId, contacts.id)).where(pair);
    if (existing?.blockedAt) return "hidden";
    if (existing) return "existing";

    const [volume] = await tx.select({ sent: count() }).from(contacts).where(and(
      eq(contacts.sendingOrganisationId, organisation.id),
      sql`${contacts.contactedAt} > now() - interval '24 hours'`,
    ));
    if (volume.sent >= organisationInviteLimit) return "limited";

    const [contact] = await tx.insert(contacts).values({
      recruiterUserId: recruiterId,
      candidateUserId: candidateId,
      sendingOrganisationId: organisation.id,
      contacter: "recruiter",
    }).onConflictDoNothing({ target: [contacts.recruiterUserId, contacts.candidateUserId] })
      .returning({ id: contacts.id });
    if (!contact) return "existing";

    await tx.insert(details).values({
      contactId: contact.id, status: "pending", emailState: "queued", nextEmailAttemptAt: new Date(),
    });
    return "created";
  });
}

export async function updateCandidateInvite(candidateId: string, contactId: string, action: "accepted" | "rejected" | "blocked" | "reported") {
  return db.transaction(async (tx) => {
    const [candidate] = await tx.select({ id: candidates.userId }).from(candidates)
      .where(eq(candidates.userId, candidateId)).for("update");
    if (!candidate) return false;

    const [contact] = await tx.select({ id: contacts.id }).from(contacts).where(and(
      eq(contacts.id, contactId), eq(contacts.candidateUserId, candidateId), eq(contacts.contacter, "recruiter"),
    ));
    if (!contact) return false;

    const now = new Date();
    const change = action === "reported"
      ? { reportedAt: sql<Date>`coalesce(${details.reportedAt}, now())` }
      : action === "blocked"
        ? { blockedAt: sql<Date>`coalesce(${details.blockedAt}, now())`, status: "rejected" }
        : { status: action };
    const [updated] = await tx.update(details).set({ ...change, updatedAt: now }).where(and(
      eq(details.contactId, contact.id), action === "accepted" ? isNull(details.blockedAt) : undefined,
    )).returning({ id: details.id });
    return Boolean(updated);
  });
}

export function pendingInviteEmails() {
  return db.select({ contactId: details.contactId, candidateId: contacts.candidateUserId })
    .from(details).innerJoin(contacts, eq(contacts.id, details.contactId))
    .where(and(eq(details.emailState, "queued"), sql`${details.nextEmailAttemptAt} <= now()`))
    .orderBy(details.nextEmailAttemptAt, details.id).limit(25);
}

export function deliverInviteEmail(
  invite: { contactId: string; candidateId: string },
  send: (email: string, contactId: string) => Promise<string>,
) {
  return db.transaction(async (tx) => {
    const [candidate] = await tx.select({ id: candidates.userId }).from(candidates)
      .where(eq(candidates.userId, invite.candidateId)).for("update", { skipLocked: true });
    if (!candidate) return;
    const [row] = await tx.select({
      detailId: details.id, status: details.status, attempts: details.emailAttempts,
      blockedAt: details.blockedAt, createdAt: contacts.contactedAt,
      organisationId: recruiters.organisationId, originalOrganisationId: contacts.sendingOrganisationId,
      recruiterRole: recruiterAccount.role, address: candidateAccount.email,
    }).from(details).innerJoin(contacts, eq(contacts.id, details.contactId))
      .innerJoin(recruiters, eq(recruiters.userId, contacts.recruiterUserId))
      .innerJoin(recruiterAccount, eq(recruiterAccount.id, recruiters.userId))
      .innerJoin(candidateAccount, eq(candidateAccount.id, contacts.candidateUserId))
      .where(and(
        eq(details.contactId, invite.contactId), eq(contacts.candidateUserId, invite.candidateId),
        eq(details.emailState, "queued"), sql`${details.nextEmailAttemptAt} <= now()`,
      )).for("update", { of: details, skipLocked: true });
    if (!row) return;

    const update = (values: Partial<typeof details.$inferInsert>) =>
      tx.update(details).set({ ...values, updatedAt: new Date() }).where(eq(details.id, row.detailId));
    const [visible] = await tx.select({ id: candidates.userId }).from(candidates).where(and(
      eq(candidates.userId, invite.candidateId), candidateVisibleToOrganisation(row.organisationId),
    ));
    if (!visible || row.status !== "pending" || row.blockedAt || row.recruiterRole !== "recruiter" ||
        row.organisationId !== row.originalOrganisationId) {
      await update({ emailState: "cancelled", nextEmailAttemptAt: null });
      return "cancelled";
    }

    const now = Date.now();
    const maxAge = 20 * 60 * 60_000;
    if (now - row.createdAt.getTime() >= maxAge) {
      await update({ emailState: "failed", nextEmailAttemptAt: null });
      return "failed";
    }

    const emailAttempts = row.attempts + 1;
    let emailProviderId: string;
    try {
      emailProviderId = await send(row.address, invite.contactId);
    } catch {
      const exhausted = emailAttempts >= 5;
      await update({
        emailAttempts,
        emailState: exhausted ? "failed" : "queued",
        nextEmailAttemptAt: exhausted ? null : new Date(now + 60_000 * 2 ** (emailAttempts - 1)),
      });
      return exhausted ? "failed" : "retry";
    }
    await update({ emailAttempts, emailState: "accepted", emailProviderId, nextEmailAttemptAt: null });
    return "accepted";
  });
}
