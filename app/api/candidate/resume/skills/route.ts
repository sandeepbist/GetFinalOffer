import { z } from "zod";
import type { NextRequest } from "next/server";
import { requireCandidate } from "@/features/candidate/candidate-api";
import { correctExtractedResumeSkill, listExtractedResumeSkills } from "@/features/candidate/resume-skill-corrections";
import { ApiErrors, successResponse } from "@/features/common/api/response";
import { zodFieldErrors } from "@/features/common/api/validation";

const versionIdSchema = z.uuid();
const correctionSchema = z.object({
  versionId: versionIdSchema,
  skillName: z.string().trim().min(1).max(120),
  replacementSkillId: z.string().min(1).max(128).nullable(),
}).strict();

export async function GET(request: NextRequest) {
  const { userId, error } = await requireCandidate();
  if (error) return error;
  const versionId = versionIdSchema.safeParse(request.nextUrl.searchParams.get("versionId"));
  if (!versionId.success) return ApiErrors.badRequest("Invalid resume version");
  const response = successResponse(await listExtractedResumeSkills(userId, versionId.data));
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export async function PATCH(request: Request) {
  const { userId, error } = await requireCandidate();
  if (error) return error;
  const parsed = correctionSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));

  const result = await correctExtractedResumeSkill(userId, parsed.data);
  if (result === "unknown-skill") return ApiErrors.badRequest("Choose a skill from the list");
  if (result === "unavailable") return ApiErrors.notFound("Extracted skill");
  return successResponse();
}
