import type { NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { ApiErrors, successResponse } from "@/features/common/api/response";
import { zodFieldErrors } from "@/features/common/api/validation";
import { getRecruiterViewer } from "@/features/recruiter/candidate-access";
import { savedSearchCriteria, savedSearchDigest, savedSearchId } from "@/features/recruiter/saved-searches/contracts";
import { createSavedSearch, listSavedSearches, removeSavedSearch, setSavedSearchDigest } from "@/features/recruiter/saved-searches/store";

async function requireViewer() {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return { error: ApiErrors.unauthorized() };
  const viewer = await getRecruiterViewer(user.id);
  return viewer ? { viewer } : { error: ApiErrors.forbidden("Recruiter access required") };
}

export async function GET() {
  const { viewer, error } = await requireViewer();
  if (error) return error;
  const response = successResponse(await listSavedSearches(viewer));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function POST(request: Request) {
  const { viewer, error } = await requireViewer();
  if (error) return error;
  const parsed = savedSearchCriteria.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));

  const result = await createSavedSearch(viewer, parsed.data);
  if (result.reason === "forbidden") return ApiErrors.forbidden("Recruiter access required");
  if (result.reason === "invalid-company") return ApiErrors.badRequest("Unknown company filter");
  if (result.reason === "limit") return ApiErrors.badRequest("You can save up to 10 searches");
  return successResponse(result.saved);
}

export async function PATCH(request: Request) {
  const { viewer, error } = await requireViewer();
  if (error) return error;
  const parsed = savedSearchDigest.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));
  const result = await setSavedSearchDigest(viewer, parsed.data.id, parsed.data.enabled);
  if (result.reason === "unavailable") return ApiErrors.notFound("Saved search");
  if (result.reason === "unverified") return ApiErrors.forbidden("Verify your work email to receive digests");
  return successResponse(result.saved);
}

export async function DELETE(request: NextRequest) {
  const { viewer, error } = await requireViewer();
  if (error) return error;
  const id = savedSearchId.safeParse(request.nextUrl.searchParams.get("id"));
  if (!id.success) return ApiErrors.badRequest("Invalid saved search ID");
  await removeSavedSearch(viewer, id.data);
  return successResponse();
}
