import { NextRequest, NextResponse } from "next/server";
import { eq, inArray } from "drizzle-orm";
import db from "@/db";
import {
  gfoPartnerOrganisationsTable,
  gfoCandidateHiddenOrganisationsTable,
  gfoCandidatesTable,
} from "@/db/schemas";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { SemanticCache } from "@/lib/semantic-cache";
import { ApiErrors, successResponse } from "@/features/common/api/response";

/**
 * Public directory of partner organisations. Only the display fields are
 * exposed; POST /api/recruiter validates work domains server-side,
 * so clients never need it here and it must not be enumerable.
 */
export async function GET() {
  const organisations = await db
    .select({
      id: gfoPartnerOrganisationsTable.id,
      name: gfoPartnerOrganisationsTable.name,
      description: gfoPartnerOrganisationsTable.description,
      teamSize: gfoPartnerOrganisationsTable.teamSize,
      website: gfoPartnerOrganisationsTable.website,
    })
    .from(gfoPartnerOrganisationsTable)
    .orderBy(gfoPartnerOrganisationsTable.name);
  return NextResponse.json(organisations);
}

export async function POST(req: NextRequest) {
  let userId: string;
  try {
    userId = await getCurrentUserId();
  } catch {
    return ApiErrors.unauthorized();
  }

  const body = (await req.json()) as { hiddenOrganisationIds?: unknown };
  const rawIds = Array.isArray(body.hiddenOrganisationIds) ? body.hiddenOrganisationIds : null;
  if (!rawIds || rawIds.some((id) => typeof id !== "string")) {
    return ApiErrors.badRequest("hiddenOrganisationIds must be an array of organisation IDs");
  }
  const hiddenOrganisationIds = Array.from(new Set(rawIds as string[]));

  // Only ids of real partner organisations can be hidden; anything else would
  // violate the foreign key at insert time and surface as a 500.
  let existingIds: string[] = [];
  if (hiddenOrganisationIds.length > 0) {
    const rows = await db
      .select({ id: gfoPartnerOrganisationsTable.id })
      .from(gfoPartnerOrganisationsTable)
      .where(inArray(gfoPartnerOrganisationsTable.id, hiddenOrganisationIds));
    existingIds = rows.map((r) => r.id);
  }

  const removed = await db.transaction(async (tx) => {
    const [candidate] = await tx
      .select({ id: gfoCandidatesTable.userId })
      .from(gfoCandidatesTable)
      .where(eq(gfoCandidatesTable.userId, userId))
      .for("update");
    if (!candidate) return null;

    const previous = await tx
      .delete(gfoCandidateHiddenOrganisationsTable)
      .where(eq(gfoCandidateHiddenOrganisationsTable.candidateUserId, userId))
      .returning({ organisationId: gfoCandidateHiddenOrganisationsTable.organisationId });

    if (existingIds.length > 0) {
      await tx.insert(gfoCandidateHiddenOrganisationsTable).values(
        existingIds.map((orgId) => ({
          candidateUserId: userId,
          organisationId: orgId,
        })),
      );
    }

    return previous.filter(({ organisationId }) => !existingIds.includes(organisationId));
  });

  if (!removed) {
    return ApiErrors.badRequest("Create your candidate profile before hiding organisations");
  }

  // Previous rankings may have omitted a candidate who becomes visible again.
  await Promise.all(removed.map(({ organisationId }) => SemanticCache.invalidateOrganisation(organisationId)));
  return successResponse();
}
