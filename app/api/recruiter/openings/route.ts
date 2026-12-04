import { getCurrentUser } from "@/lib/auth/current-user";
import { ApiErrors, successResponse } from "@/features/common/api/response";
import { zodFieldErrors } from "@/features/common/api/validation";
import { getRecruiterViewer } from "@/features/recruiter/candidate-access";
import { openingFields } from "@/features/recruiter/openings/contracts";
import { listOpenings, saveOpening } from "@/features/recruiter/openings/store";

export async function GET() {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return ApiErrors.unauthorized();
  const viewer = await getRecruiterViewer(user.id);
  if (!viewer) return ApiErrors.forbidden("Recruiter access required");
  const response = successResponse(await listOpenings(viewer));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function POST(request: Request) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return ApiErrors.unauthorized();
  const viewer = await getRecruiterViewer(user.id);
  if (!viewer) return ApiErrors.forbidden("Recruiter access required");

  const parsed = openingFields.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));
  return successResponse(await saveOpening(viewer, parsed.data), undefined, 201);
}
