import { z } from "zod";
import {
  RECRUITER_OUTREACH_PAGE_SIZE,
  type ContactCreateDTO,
  type ContactCreateResponse,
  type RecruiterOutreachPageDTO,
  type CandidateInviteDTO,
} from "./contact-dto";
import type { ApiResponse } from "@/features/common/api/api-types";

const outreachCount = z.number().int().nonnegative();
const recruiterOutreachPageSchema = z.object({
  contacts: z.array(z.object({
    id: z.string(),
    candidateId: z.string(),
    candidateName: z.string(),
    candidateTitle: z.string(),
    emailState: z.enum(["queued", "accepted", "failed", "cancelled"]).nullish(),
    status: z.enum(["pending", "accepted", "rejected"]),
    contactedAt: z.iso.datetime(),
  })).max(RECRUITER_OUTREACH_PAGE_SIZE),
  total: outreachCount,
  counts: z.object({ pending: outreachCount, accepted: outreachCount, rejected: outreachCount }),
}) satisfies z.ZodType<RecruiterOutreachPageDTO>;

export async function createContact(
  dto: ContactCreateDTO
): Promise<ContactCreateResponse> {
  try {
    const res = await fetch("/api/contacts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dto),
    });

    const data = await res.json();
    return data as ContactCreateResponse;
  } catch (err) {
    return { success: false, error: `Network error: ${String(err)}` };
  }
}

export async function getRecruiterOutreachPage({ page, signal }: {
  page: number;
  signal: AbortSignal;
}): Promise<ApiResponse<RecruiterOutreachPageDTO>> {
  try {
    const res = await fetch(`/api/contacts?type=recruiter&page=${page}`, { signal });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        statusText: res.statusText,
        error: await res.text(),
      };
    }
    const data = recruiterOutreachPageSchema.parse(await res.json());
    return { ok: true, status: 200, statusText: "OK", data };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      statusText: "Internal Server Error",
      error: String(err),
    };
  }
}

export async function getCandidateInvites(signal?: AbortSignal): Promise<
  ApiResponse<CandidateInviteDTO[]>
> {
  try {
    const res = await fetch("/api/contacts?type=candidate", { signal });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        statusText: res.statusText,
        error: await res.text(),
      };
    }
    const data = await res.json();
    return { ok: true, status: 200, statusText: "OK", data };
  } catch (err) {
    return {
      ok: false,
      status: 500,
      statusText: "Internal Server Error",
      error: String(err),
    };
  }
}
