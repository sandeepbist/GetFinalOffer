import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import db from "@/db";
import {
  gfoPartnerOrganisationsTable,
  gfoRecruiterInvitesTable,
  gfoRecruitersTable,
  gfoUserTable,
} from "@/db/schemas";
import { getCurrentSession } from "@/lib/auth/current-user";
import { hashRecruiterInvite, matchesOrganisationDomain, recruiterInviteCode } from "@/lib/auth/recruiter-invite";
import { ApiErrors, errorResponse, successResponse } from "@/features/common/api/response";

const bodySchema = z.object({ inviteCode: recruiterInviteCode }).strict();

export async function POST(request: Request) {
  try {
    const session = await getCurrentSession();
    if (!session) return ApiErrors.unauthorized();

    const parsed = bodySchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return ApiErrors.badRequest("Enter a valid organisation invite code");

    const tokenHash = hashRecruiterInvite(parsed.data.inviteCode);
    const result = await db.transaction(async (tx) => {
      // Serialize redemptions for this account, even when separate invites are submitted.
      const [user] = await tx.select().from(gfoUserTable)
        .where(eq(gfoUserTable.id, session.user.id)).for("update");
      if (!user || !user.emailVerified) return "unverified";
      if (user.role !== "candidate" && user.role !== "recruiter") return "invalid";

      const [membership] = await tx.select({ organisationId: gfoRecruitersTable.organisationId })
        .from(gfoRecruitersTable).where(eq(gfoRecruitersTable.userId, user.id));
      if (membership && user.role === "recruiter") return "member";

      const [invite] = await tx.select({
        organisationId: gfoRecruiterInvitesTable.organisationId,
        email: gfoRecruiterInvitesTable.email,
        domain: gfoPartnerOrganisationsTable.domain,
      }).from(gfoRecruiterInvitesTable)
        .innerJoin(gfoPartnerOrganisationsTable, eq(gfoPartnerOrganisationsTable.id, gfoRecruiterInvitesTable.organisationId))
        .where(eq(gfoRecruiterInvitesTable.tokenHash, tokenHash))
        .for("share", { of: gfoPartnerOrganisationsTable });

      if (!invite || invite.email !== user.email.toLowerCase() ||
          (membership && membership.organisationId !== invite.organisationId) ||
          !matchesOrganisationDomain(user.email, invite.domain)) return "invalid";

      const [redeemed] = await tx.update(gfoRecruiterInvitesTable)
        .set({ redeemedAt: sql`now()` })
        .where(and(
          eq(gfoRecruiterInvitesTable.tokenHash, tokenHash),
          isNull(gfoRecruiterInvitesTable.redeemedAt),
          gt(gfoRecruiterInvitesTable.expiresAt, sql`now()`),
        )).returning({ organisationId: gfoRecruiterInvitesTable.organisationId });
      if (!redeemed) return "invalid";

      if (!membership) {
        await tx.insert(gfoRecruitersTable).values({
          userId: user.id,
          organisationId: redeemed.organisationId,
        });
      }
      await tx.update(gfoUserTable).set({ role: "recruiter", updatedAt: new Date() })
        .where(eq(gfoUserTable.id, user.id));
      return "joined";
    });

    if (result === "unverified") return ApiErrors.forbidden("Verify your work email before joining");
    if (result === "invalid") return ApiErrors.forbidden("This invite is invalid, expired, or already used");
    if (result === "member") return errorResponse("You already have a recruiter membership", 409);
    return successResponse();
  } catch (error) {
    console.error("Recruiter onboarding failed:", error);
    return ApiErrors.serverError();
  }
}
