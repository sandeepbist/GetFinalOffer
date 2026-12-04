import type { NextRequest } from "next/server";
import { requireCandidate } from "@/features/candidate/candidate-api";
import { resumeActionSchema, type ResumeView } from "@/features/candidate/resume-contract";
import {
  completeResumeVersion, createResumeVersion, getResumeVersion, getResumeView, publicResumeStatus,
  resumePath, retryResumeVersion,
} from "@/features/candidate/resume-versions";
import { ApiErrors, errorResponse, successResponse } from "@/features/common/api/response";
import { zodFieldErrors } from "@/features/common/api/validation";
import { limitOrPassThrough, uploadLimiter } from "@/lib/limiter";
import { createResumeSignedUrl, createResumeUploadUrl, InvalidResumeFile, validateUploadedResume } from "@/lib/resume-storage";

export async function GET() {
  const { userId, error } = await requireCandidate();
  if (error) return error;
  const { path, resume, fileName } = await getResumeView(userId);
  const active = path ? { fileName, url: await createResumeSignedUrl(path) } : null;
  const response = successResponse<ResumeView>({ resume, active });
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function POST(req: NextRequest) {
  const { userId, error } = await requireCandidate();
  if (error) return error;
  const parsed = resumeActionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));
  const input = parsed.data;

  try {
    if (input.action === "upload") {
      const { success, limit, remaining, reset } = await limitOrPassThrough(uploadLimiter, userId);
      if (!success) return ApiErrors.rateLimited(limit, remaining, reset);
      const version = await createResumeVersion(userId, input);
      if (!version) return ApiErrors.notFound("Candidate profile");
      const uploadUrl = await createResumeUploadUrl(resumePath(userId, version.id));
      const response = successResponse({ id: version.id, uploadUrl }, undefined, 201);
      response.headers.set("Cache-Control", "private, no-store");
      return response;
    }

    const version = await getResumeVersion(userId, input.id);
    if (!version) return ApiErrors.notFound("Resume upload");
    if (input.action === "complete" && version.status === "uploading") {
      await validateUploadedResume(resumePath(userId, input.id), version.sizeBytes);
    }
    const changed = input.action === "retry"
      ? await retryResumeVersion(userId, input.id)
      : await completeResumeVersion(userId, input.id);
    const status = changed && publicResumeStatus(changed);
    if (!status) return errorResponse("Resume upload is no longer available", 409, "RESUME_UNAVAILABLE");
    return successResponse(status, undefined, status.status === "queued" ? 202 : 200);
  } catch (error) {
    if (error instanceof InvalidResumeFile) return ApiErrors.badRequest(error.message);
    console.error("Resume request failed", error);
    return ApiErrors.serverError("Could not update resume");
  }
}
