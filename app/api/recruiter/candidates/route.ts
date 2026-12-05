import { after, type NextRequest } from "next/server";
import { searchLimiter, limitOrPassThrough } from "@/lib/limiter";
import { searchCandidatesHybrid } from "@/features/recruiter/candidates-data-access";
import { getRecruiterViewer } from "@/features/recruiter/candidate-access";
import { getCurrentSession } from "@/lib/auth/current-user";
import { ApiErrors, successResponse } from "@/features/common/api/response";
import { candidateSearchSchema, parseSearchParams } from "@/features/common/api/validation";
import { recordCandidateSearchResult } from "@/lib/observability/search-health";
import { measureWorkflowRequest } from "@/lib/observability/workflow-metrics";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return measureWorkflowRequest("candidate_search", async () => {
    let status = 500;
    try {
      const response = await searchCandidates(req);
      status = response.status;
      return response;
    } finally {
      after(() => recordCandidateSearchResult(status).catch(() => console.warn("Could not record search health")));
    }
  });
}

async function searchCandidates(req: NextRequest) {
  try {
    const session = await getCurrentSession();
    const userId = session?.user?.id;
    if (!userId) return ApiErrors.unauthorized();

    const { success, limit, reset, remaining } = await limitOrPassThrough(searchLimiter, userId);
    if (!success) return ApiErrors.rateLimited(limit, remaining, reset);

    const params = new URLSearchParams(req.nextUrl.searchParams);
    const legacyCompany = params.get("company")?.trim();
    if (legacyCompany && !params.has("companyId")) params.set("companyId", legacyCompany);
    const parsed = parseSearchParams(params, candidateSearchSchema);

    if ("error" in parsed) {
      const errors = parsed.error.issues.map((e) => ({
        field: e.path.join("."),
        message: e.message,
      }));
      return ApiErrors.validationError(errors);
    }

    const { search, minYears, page, pageSize, companyId } = parsed;

    const viewer = await getRecruiterViewer(userId);
    if (!viewer) {
      return ApiErrors.forbidden("Recruiter access required");
    }

    const result = await searchCandidatesHybrid(search, page, pageSize, { minYears, companyId }, viewer, after);
    const response = successResponse(result);
    response.headers.set("Cache-Control", "private, no-store");
    return response;

  } catch (err) {
    console.error("Search Error:", err);
    return ApiErrors.serverError("Search service temporarily unavailable");
  }
}
