import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import db from "@/db";
import {
  gfoCandidatesTable,
  gfoCandidateSkillsTable,
  gfoSkillsLibraryTable,
  gfoCandidateInterviewProgressTable,
  gfoCandidateHiddenOrganisationsTable,
} from "@/db/schemas";
import type {
  CandidateProfileSummaryDTO,
} from "@/features/candidate/candidate-dto";
import { VerificationStatus } from "@/features/candidate/dashboard/components/VerifyCallout";
import { queueProfileSync } from "@/lib/sync-buffer";
import { queueGraphSync } from "@/lib/graph/sync";
import { SemanticCache } from "@/lib/semantic-cache";
import { requireCandidate } from "@/features/candidate/candidate-api";
import { CandidateWriteError, replaceCandidateProgress, saveCandidateProfile } from "@/features/candidate/candidate-writes";
import { removeVerificationDocs } from "@/lib/verification-storage";
import { createResumeSignedUrl } from "@/lib/resume-storage";
import { ApiErrors, successResponse } from "@/features/common/api/response";
import {
  candidateProfileSchema,
  interviewProgressEntrySchema,
  zodFieldErrors,
} from "@/features/common/api/validation";

export async function GET() {
  const { userId, error } = await requireCandidate();
  if (error) return error;

  const [candidate] = await db
    .select()
    .from(gfoCandidatesTable)
    .where(eq(gfoCandidatesTable.userId, userId));

  if (!candidate) {
    return profileResponse(null);
  }

  const [skillRows, progressRows, hiddenRows, resumeUrl] = await Promise.all([
    db
      .select({
        skillId: gfoCandidateSkillsTable.skillId,
        name: gfoSkillsLibraryTable.name,
      })
      .from(gfoCandidateSkillsTable)
      .innerJoin(
        gfoSkillsLibraryTable,
        eq(gfoCandidateSkillsTable.skillId, gfoSkillsLibraryTable.id)
      )
      .where(eq(gfoCandidateSkillsTable.candidateUserId, userId)),
    db
      .select()
      .from(gfoCandidateInterviewProgressTable)
      .where(eq(gfoCandidateInterviewProgressTable.candidateUserId, userId)),
    db
      .select({
        organisationId: gfoCandidateHiddenOrganisationsTable.organisationId,
      })
      .from(gfoCandidateHiddenOrganisationsTable)
      .where(eq(gfoCandidateHiddenOrganisationsTable.candidateUserId, userId)),
    createResumeSignedUrl(candidate.resumeUrl),
  ]);

  const summary: CandidateProfileSummaryDTO = {
    userId,
    professionalTitle: candidate.professionalTitle ?? "",
    currentRole: candidate.currentRole ?? "",
    yearsExperience: candidate.yearsExperience,
    location: candidate.location,
    bio: candidate.bio ?? "",
    verificationStatus: candidate.verificationStatus as VerificationStatus,
    // The owner sees a short-lived readable link; the stored value is the
    // private storage path, never a permanent public URL.
    resumeUrl: resumeUrl ?? "",
    skillIds: skillRows.map((r) => r.skillId),
    skills: skillRows.map((r) => r.name),
    hiddenOrganisationIds: hiddenRows.map((r) => r.organisationId),
    interviewProgress: progressRows.map((r) => ({
      id: r.id,
      companyId: r.companyId,
      position: r.position,
      roundsCleared: r.roundsCleared,
      totalRounds: r.totalRounds,
      status: r.status,
      verificationStatus: r.verificationStatus as VerificationStatus,
      dateCleared: r.dateCleared.toISOString(),
    })),
  };

  return profileResponse(summary);
}

function profileResponse(profile: CandidateProfileSummaryDTO | null) {
  const response = successResponse(profile);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

function syncProfile(userId: string) {
  queueProfileSync(userId).catch(console.error);
  queueGraphSync({ userId, reason: "candidate_profile_update" }).catch(console.error);
  SemanticCache.invalidateCandidate(userId).catch(console.error);
}

function writeError(error: unknown, message: string) {
  if (error instanceof CandidateWriteError) return ApiErrors.badRequest(error.message);
  console.error(message, error);
  return ApiErrors.serverError(message);
}

export async function POST(req: NextRequest) {
  const { userId, error } = await requireCandidate();
  if (error) return error;

  const parsed = candidateProfileSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));

  try {
    await saveCandidateProfile(userId, parsed.data);
    syncProfile(userId);
    return successResponse(undefined, "Profile created");
  } catch (error) {
    return writeError(error, "Failed to create profile");
  }
}

const progressSchema = z.object({
  action: z.literal("progress"),
  progress: z.array(interviewProgressEntrySchema).max(100),
});

export async function PATCH(req: NextRequest) {
  const { userId, error } = await requireCandidate();
  if (error) return error;

  const parsed = progressSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));

  try {
    const orphanedDocs = await replaceCandidateProgress(userId, parsed.data.progress);
    if (orphanedDocs === null) return ApiErrors.notFound("Candidate profile");
    if (orphanedDocs.length) await removeVerificationDocs(orphanedDocs).catch(console.error);
    syncProfile(userId);
    return successResponse(undefined, "Progress updated");
  } catch (error) {
    return writeError(error, "Failed to update progress");
  }
}

export async function PUT(req: NextRequest) {
  const { userId, error } = await requireCandidate();
  if (error) return error;

  const parsed = candidateProfileSchema.omit({ interviewProgress: true })
    .safeParse(await req.json().catch(() => null));
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));

  try {
    await saveCandidateProfile(userId, parsed.data);
    syncProfile(userId);
    return successResponse(undefined, "Profile updated");
  } catch (error) {
    return writeError(error, "Failed to update profile");
  }
}
