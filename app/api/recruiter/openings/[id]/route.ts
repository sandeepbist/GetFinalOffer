import { getCurrentUser } from "@/lib/auth/current-user";
import { ApiErrors, errorResponse, successResponse } from "@/features/common/api/response";
import { zodFieldErrors } from "@/features/common/api/validation";
import { getRecruiterViewer } from "@/features/recruiter/candidate-access";
import { openingAction, openingFields, openingId } from "@/features/recruiter/openings/contracts";
import { getOpeningShortlist, saveOpening, setOpeningArchived, updateOpeningShortlist } from "@/features/recruiter/openings/store";

type Context = { params: Promise<{ id: string }> };

async function requestScope({ params }: Context) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return { error: ApiErrors.unauthorized() };
  const viewer = await getRecruiterViewer(user.id);
  if (!viewer) return { error: ApiErrors.forbidden("Recruiter access required") };
  const id = openingId.safeParse((await params).id);
  if (!id.success) return { error: ApiErrors.notFound("Opening") };
  return { viewer, id: id.data };
}

export async function GET(_request: Request, context: Context) {
  const { viewer, id, error } = await requestScope(context);
  if (error) return error;

  const shortlist = await getOpeningShortlist(viewer, id);
  if (!shortlist) return ApiErrors.notFound("Opening");
  const response = successResponse(shortlist);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function PUT(request: Request, context: Context) {
  const { viewer, id, error } = await requestScope(context);
  if (error) return error;

  const parsed = openingFields.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));
  const saved = await saveOpening(viewer, parsed.data, id);
  return saved ? successResponse(saved) : ApiErrors.notFound("Active opening");
}

export async function PATCH(request: Request, context: Context) {
  const { viewer, id, error } = await requestScope(context);
  if (error) return error;

  const parsed = openingAction.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));
  if (parsed.data.action === "set-archived") {
    const opening = await setOpeningArchived(viewer, id, parsed.data.archived);
    return opening ? successResponse(opening) : ApiErrors.notFound("Opening");
  }
  const result = await updateOpeningShortlist(viewer, id, parsed.data);
  if (result === "unavailable") return ApiErrors.notFound("Opening or candidate");
  if (result === "archived") return errorResponse("Reopen this opening before changing its shortlist", 409, "OPENING_ARCHIVED");
  if (result === "invalid-assignee") return ApiErrors.badRequest("Choose a recruiter in your organisation");
  return successResponse();
}
