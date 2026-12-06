export interface ContactCreateDTO {
  candidateUserId: string;
}

export interface ContactCreateResponse {
  success: boolean;
  error?: string;
  alreadyInvited?: boolean;
}

export type ContactStatus = "pending" | "accepted" | "rejected";

export type InviteAction = Exclude<ContactStatus, "pending"> | "blocked" | "reported";

export interface RecruiterContactDTO {
  id: string;
  candidateId: string;
  candidateName: string;
  candidateTitle: string;
  emailState?: "queued" | "accepted" | "failed" | "cancelled" | null;
  status: ContactStatus;
  contactedAt: string;
}

export const RECRUITER_OUTREACH_PAGE_SIZE = 20;

export interface RecruiterOutreachPageDTO {
  contacts: RecruiterContactDTO[];
  total: number;
  counts: Record<ContactStatus, number>;
}

export interface CandidateInviteDTO {
  id: string;
  recruiterName: string;
  blocked?: boolean;
  reported?: boolean;
  organisationName: string;
  status: ContactStatus;
  contactedAt: string;
}
