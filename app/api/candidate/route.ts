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
import { supabase } from "@/lib/supabase";
import { enqueueResumeIngestionFlow } from "@/lib/queue";
import { queueProfileSync } from "@/lib/sync-buffer";
import { queueGraphSync } from "@/lib/graph/sync";
import { SemanticCache } from "@/lib/semantic-cache";
import { requireCandidate } from "@/features/candidate/candidate-api";
import { CandidateWriteError, replaceCandidateProgress, saveCandidateProfile } from "@/features/candidate/candidate-writes";
import { removeVerificationDocs } from "@/lib/verification-storage";
import { createResumeSignedUrl } from "@/lib/resume-storage";
import { ApiErrors, successResponse } from "@/features/common/api/response";
import { validateFile } from "@/features/common/api/file-validation";
import {
  candidateProfileSchema,
  candidateProfileUpdateSchema,
  interviewProgressEntrySchema,
  zodFieldErrors,
} from "@/features/common/api/validation";

async function handleResumeUpload(userId: string, file: File) {
  const filename = `${userId}-${Date.now()}-${file.name.replace(
    /[^a-zA-Z0-9.-]/g,
    ""
  )}`;
  const { error: uploadError } = await supabase.storage
    .from("Resume")
    .upload(filename, file, { cacheControl: "3600", upsert: false });

  if (uploadError) throw new Error(`Storage Error: ${uploadError.message}`);

  // Store the bare storage path; readable links are minted per request via
  // createResumeSignedUrl so no long-lived public URL ever exists. The whole
  // extraction -> vectorization -> broadcast chain is enqueued as one atomic
  // BullMQ flow.
  return filename;
}

export async function GET() {
  const { userId, error } = await requireCandidate();
  if (error) return error;

  const [candidate] = await db
    .select()
    .from(gfoCandidatesTable)
    .where(eq(gfoCandidatesTable.userId, userId));

  if (!candidate) {
    return successResponse(null);
  }

  const skillRows = await db
    .select({
      skillId: gfoCandidateSkillsTable.skillId,
      name: gfoSkillsLibraryTable.name,
    })
    .from(gfoCandidateSkillsTable)
    .innerJoin(
      gfoSkillsLibraryTable,
      eq(gfoCandidateSkillsTable.skillId, gfoSkillsLibraryTable.id)
    )
    .where(eq(gfoCandidateSkillsTable.candidateUserId, userId));

  const progressRows = await db
    .select()
    .from(gfoCandidateInterviewProgressTable)
    .where(eq(gfoCandidateInterviewProgressTable.candidateUserId, userId));

  const hiddenRows = await db
    .select({
      organisationId: gfoCandidateHiddenOrganisationsTable.organisationId,
    })
    .from(gfoCandidateHiddenOrganisationsTable)
    .where(eq(gfoCandidateHiddenOrganisationsTable.candidateUserId, userId));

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
    resumeUrl: (await createResumeSignedUrl(candidate.resumeUrl)) ?? candidate.resumeUrl,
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

  return successResponse(summary);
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

  const form = await req.formData().catch(() => null);
  if (!form) return ApiErrors.badRequest("Request body must be multipart form data");
  let rawProfile: unknown;
  try {
    rawProfile = JSON.parse(form.get("profile")?.toString() || "{}");
  } catch {
    return ApiErrors.badRequest("profile must be valid JSON");
  }
  const parsed = candidateProfileSchema.safeParse(rawProfile);
  if (!parsed.success) return ApiErrors.validationError(zodFieldErrors(parsed.error));

  const resumeFile = form.get("resume");
  if (!(resumeFile instanceof File)) return ApiErrors.badRequest("Resume file is required");
  const validation = await validateFile(resumeFile);
  if (!validation.valid) return ApiErrors.badRequest(validation.error || "Invalid file");

  try {
    const resumeUrl = await handleResumeUpload(userId, resumeFile);
    try {
      await saveCandidateProfile(userId, parsed.data, resumeUrl);
    } catch (error) {
      await supabase.storage.from("Resume").remove([resumeUrl]).catch(console.error);
      throw error;
    }
    syncProfile(userId);
    await enqueueResumeIngestionFlow({ userId, resumeUrl, bio: parsed.data.bio });
    return successResponse(undefined, "Profile created. Resume processing in background.");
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

  if (req.headers.get("content-type")?.includes("multipart/form-data")) {
    try {
      const form = await req.formData();
      const file = form.get("resume");
      if (!(file instanceof File)) return ApiErrors.badRequest("Resume file is required");
      const validation = await validateFile(file);
      if (!validation.valid) return ApiErrors.badRequest(validation.error || "Invalid file");
      const [candidate] = await db.select().from(gfoCandidatesTable).where(eq(gfoCandidatesTable.userId, userId));
      if (!candidate) return ApiErrors.notFound("Candidate profile");
      const resumeUrl = await handleResumeUpload(userId, file);
      await db.update(gfoCandidatesTable).set({ resumeUrl }).where(eq(gfoCandidatesTable.userId, userId));
      await enqueueResumeIngestionFlow({ userId, resumeUrl, bio: candidate.bio || "" });
      return successResponse({ resumeUrl }, "Resume uploaded successfully");
    } catch (error) {
      return writeError(error, "Failed to upload resume");
    }
  }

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

  const parsed = candidateProfileUpdateSchema.omit({ resumeUrl: true, interviewProgress: true })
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
