import { eq } from "drizzle-orm";
import db from "@/db";
import { gfoCandidatesTable, gfoPartnerOrganisationsTable } from "@/db/schemas";
import { requireCandidate } from "@/features/candidate/candidate-api";
import { lockCandidate } from "@/features/candidate/candidate-writes";
import { discoveryPreferencesSchema } from "@/features/candidate/discovery-preferences";
import { ApiErrors, successResponse } from "@/features/common/api/response";
import { zodFieldErrors } from "@/features/common/api/validation";
import { SemanticCache } from "@/lib/semantic-cache";

const fields = {
  discoverable: gfoCandidatesTable.discoverable,
  targetRoles: gfoCandidatesTable.targetRoles,
  workPreference: gfoCandidatesTable.workPreference,
  availability: gfoCandidatesTable.availability,
};

export async function GET() {
  const { userId, error } = await requireCandidate();
  if (error) return error;

  const [preferences] = await db.select(fields).from(gfoCandidatesTable)
    .where(eq(gfoCandidatesTable.userId, userId));
  if (!preferences) return ApiErrors.notFound("Candidate profile");

  const response = successResponse(preferences);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function PUT(request: Request) {
  const { userId, error } = await requireCandidate();
  if (error) return error;

  const parsed = discoveryPreferencesSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));

  const result = await db.transaction(async (tx) => {
    const previous = await lockCandidate(tx, userId);
    if (!previous) return null;
    const [preferences] = await tx.update(gfoCandidatesTable).set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(gfoCandidatesTable.userId, userId)).returning(fields);
    return { preferences, revealed: !previous.discoverable && preferences.discoverable };
  });
  if (!result) return ApiErrors.notFound("Candidate profile");

  if (result.revealed) {
    try {
      const organisations = await db.select({ id: gfoPartnerOrganisationsTable.id })
        .from(gfoPartnerOrganisationsTable);
      await Promise.all(organisations.map(({ id }) => SemanticCache.invalidateOrganisation(id)));
    } catch (error) {
      console.warn("Could not refresh discovery rankings", error);
    }
  }
  const response = successResponse(result.preferences);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
