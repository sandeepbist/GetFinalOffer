import {
  createContact,
  getRecruiterOutreachPage as repoGetRecruiterOutreachPage,
  getCandidateInvites as repoGetCandidateInvites,
} from "./contact-repository";
import type {
  ContactCreateDTO,
  ContactCreateResponse,
  RecruiterOutreachPageDTO,
  CandidateInviteDTO,
  InviteAction,
} from "./contact-dto";

export function sendInvite(
  dto: ContactCreateDTO
): Promise<ContactCreateResponse> {
  return createContact(dto);
}

export async function getRecruiterOutreachPage(
  request: Parameters<typeof repoGetRecruiterOutreachPage>[0],
): Promise<RecruiterOutreachPageDTO> {
  const res = await repoGetRecruiterOutreachPage(request);
  if (!res.ok || !res.data) throw new Error("Could not load recruiter outreach");
  return res.data;
}

export async function getCandidateInvites(signal?: AbortSignal): Promise<CandidateInviteDTO[]> {
  const res = await repoGetCandidateInvites(signal);
  if (!res.ok || !Array.isArray(res.data)) throw new Error("Could not load recruiter invites");
  return res.data;
}

export async function respondToInvite(
  contactId: string,
  status: InviteAction
): Promise<boolean> {
  const res = await fetch("/api/contacts", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ contactId, status }),
  });
  return res.ok;
}
