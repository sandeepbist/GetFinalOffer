import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import db from "@/db";
import { gfoPartnerOrganisationsTable } from "@/db/schemas";
import { requireCandidate } from "@/features/candidate/candidate-api";
import { CandidateWriteError, replaceHiddenOrganisations } from "@/features/candidate/candidate-writes";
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

const visibilitySchema = z.object({ hiddenOrganisationIds: z.array(z.string().min(1).max(128)) });

export async function POST(req: NextRequest) {
  const { userId, error } = await requireCandidate();
  if (error) return error;
  const parsed = visibilitySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return ApiErrors.badRequest("hiddenOrganisationIds must be an array of organisation IDs");

  try {
    const revealed = await replaceHiddenOrganisations(userId, parsed.data.hiddenOrganisationIds);
    if (!revealed) return ApiErrors.badRequest("Create your candidate profile before hiding organisations");
    await Promise.all(revealed.map(({ organisationId }) =>
      SemanticCache.invalidateOrganisation(organisationId).catch(console.error)));
    return successResponse();
  } catch (error) {
    if (error instanceof CandidateWriteError) return ApiErrors.badRequest(error.message);
    console.error("Failed to save visibility settings", error);
    return ApiErrors.serverError("Failed to save visibility settings");
  }
}
