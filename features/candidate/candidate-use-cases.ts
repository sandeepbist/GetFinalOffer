import apiAdapter from "@/features/common/api/api-local-adapter";
import type {
  CandidateProfileSummaryDTO,
  InterviewProgressEntryDTO,
  UpdateCandidateProfileDTO,
  VerificationRequestDTO,
  VerificationResponseDTO,
} from "./candidate-dto";
import type { CompanyDTO } from "./dashboard/components/SingleCompanySelect";
import type { SkillDTO } from "./dashboard/components/SkillMultiSelect";
import { getCandidateFullById as repoGet } from "./candidate-repository";
import {
  RESUME_MIME, resumeFileSchema, resumeStatusSchema, resumeUploadSchema, resumeViewSchema,
} from "./resume-contract";

export async function getCandidateProfile(signal?: AbortSignal): Promise<CandidateProfileSummaryDTO | null> {
  const res = await apiAdapter.get<CandidateProfileSummaryDTO | null>("/candidate", undefined, { signal });
  if (!res.ok || res.data === undefined) throw new Error("Could not load candidate profile");
  return res.data;
}

export function getCandidateFullById(id: string) {
  return repoGet(id);
}

export async function updateCandidateProfile(dto: UpdateCandidateProfileDTO): Promise<boolean> {
  const res = await apiAdapter.put("/candidate", dto);
  return res.ok;
}

export async function saveInterviewProgress(
  entries: InterviewProgressEntryDTO[]
): Promise<boolean> {
  const res = await apiAdapter.patch("/candidate", {
    action: "progress",
    progress: entries,
  });
  return res.ok;
}

export async function getCandidateResume(signal: AbortSignal) {
  const res = await apiAdapter.get<unknown>("/candidate/resume", undefined, { signal });
  if (!res.ok) throw new Error("Could not load resume status");
  return resumeViewSchema.parse(res.data);
}

export async function uploadCandidateResume(file: File) {
  const parsed = resumeFileSchema.safeParse({ name: file.name, size: file.size, type: file.type || RESUME_MIME });
  if (!parsed.success) throw new Error(parsed.error.issues[0]?.message || "Choose a PDF file");

  const res = await apiAdapter.post<unknown>("/candidate/resume", { action: "upload", ...parsed.data });
  if (!res.ok) throw new Error(typeof res.error === "string" ? res.error : "Could not start resume upload");
  const { id, uploadUrl } = resumeUploadSchema.parse(res.data);

  const uploaded = await fetch(uploadUrl, {
    method: "PUT",
    credentials: "omit",
    headers: { "Content-Type": RESUME_MIME, "x-upsert": "false", "Cache-Control": "no-store" },
    body: file,
  });
  if (!uploaded.ok) throw new Error("Could not upload PDF. Choose the file to try again.");
  return id;
}

export async function updateCandidateResume(action: "complete" | "retry", id: string) {
  const res = await apiAdapter.post<unknown>("/candidate/resume", { action, id });
  if (!res.ok) throw new Error(typeof res.error === "string" ? res.error : "Could not update resume");
  return resumeStatusSchema.parse(res.data);
}

export async function getAllCompanies({ requireSuccess = false } = {}): Promise<CompanyDTO[]> {
  const res = await apiAdapter.get<CompanyDTO[]>("/companies");
  if (res.ok && Array.isArray(res.data)) return res.data;
  if (requireSuccess) throw new Error("Could not load companies");
  return [];
}

export async function getAllSkills(): Promise<SkillDTO[]> {
  const res = await apiAdapter.get<SkillDTO[]>("/skills");
  if (!res.ok || !Array.isArray(res.data)) throw new Error("Could not load skills");
  return res.data;
}

export async function requestCandidateVerification(
  payload: VerificationRequestDTO
): Promise<boolean> {
  const form = new FormData();

  form.append("action", payload.action);
  form.append("subject", payload.subject);
  form.append("notes", payload.notes);
  payload.files.forEach((f) => form.append("files", f));

  if (payload.action === "interview") {
    form.append("interviewProgressId", payload.interviewProgressId);
  }

  const res = await apiAdapter.post<VerificationResponseDTO>(
    "/verification/candidate",
    form
  );

  return res.ok && res.data?.success === true;
}
