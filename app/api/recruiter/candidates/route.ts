import { NextRequest } from "next/server";
import { searchLimiter, limitOrPassThrough } from "@/lib/limiter";
import { searchCandidatesHybrid } from "@/features/recruiter/candidates-data-access";
import { getRecruiterViewer } from "@/features/recruiter/candidate-access";
import { getCurrentUserId } from "@/lib/auth/current-user";
import { ApiErrors, successResponse } from "@/features/common/api/response";
import { candidateSearchSchema, parseSearchParams } from "@/features/common/api/validation";
import { measureWorkflowRequest } from "@/lib/observability/workflow-metrics";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return measureWorkflowRequest("candidate_search", () => searchCandidates(req));
}

async function searchCandidates(req: NextRequest) {
  let userId: string;
  try {
    userId = await getCurrentUserId();
  } catch {
    return ApiErrors.unauthorized();
  }

  const { success, limit, reset, remaining } = await limitOrPassThrough(searchLimiter, userId);
  if (!success) {
    return ApiErrors.rateLimited(limit, remaining, reset);
  }

  try {
    const parsed = parseSearchParams(req.nextUrl.searchParams, candidateSearchSchema);

    if ("error" in parsed) {
      const errors = parsed.error.issues.map((e) => ({
        field: e.path.join("."),
        message: e.message,
      }));
      return ApiErrors.validationError(errors);
    }

    const { search, minYears, page, pageSize, companyId: parsedCompanyId } = parsed;
    const companyId = parsedCompanyId ?? req.nextUrl.searchParams.get("company") ?? undefined;

    const viewer = await getRecruiterViewer(userId);
    if (!viewer) {
      return ApiErrors.forbidden("Recruiter access required");
    }

    const result = await searchCandidatesHybrid(search, page, pageSize, { minYears, companyId }, viewer);
    const response = successResponse(result);
    response.headers.set("Cache-Control", "private, no-store");
    return response;

  } catch (err) {
    console.error("Search Error:", err);
    return ApiErrors.serverError("Search service temporarily unavailable");
  }
}
