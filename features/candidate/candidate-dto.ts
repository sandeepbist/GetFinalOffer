import type { RecruiterPreferences } from "./discovery-preferences";
import { VerificationStatus } from "./dashboard/components/VerifyCallout";

export interface InterviewProgressEntryDTO {
  id: string;
  companyId: string;
  position: string;
  roundsCleared: number;
  totalRounds: number;
  status: string;
  verificationStatus: VerificationStatus;
  dateCleared: string;
}

export interface CandidateProfileSummaryDTO {
  userId: string;
  professionalTitle: string;
  currentRole: string;
  yearsExperience: number;
  location: string;
  bio: string;
  resumeUrl: string;
  skillIds: string[];
  skills: string[];
  hiddenOrganisationIds?: string[];
  preferences?: RecruiterPreferences;
  interviewProgress: InterviewProgressEntryDTO[];
  verificationStatus: VerificationStatus;
}

export interface CandidateFullProfileDTO {
  user: {
    name: string;
    email: string;
    image: string;
  };
  profile: CandidateProfileSummaryDTO;
}

export type UpdateCandidateProfileDTO = {
  professionalTitle: string;
  currentRole: string;
  yearsExperience: number;
  location: string;
  bio: string;
  skillIds: string[];
};

export interface VerificationBaseDTO {
  subject: string;
  notes: string;
  files: File[];
}

export interface VerificationProfileRequestDTO extends VerificationBaseDTO {
  action: "profile";
}

export interface VerificationInterviewRequestDTO extends VerificationBaseDTO {
  action: "interview";
  interviewProgressId: string;
}

export type VerificationRequestDTO =
  | VerificationProfileRequestDTO
  | VerificationInterviewRequestDTO;

export interface VerificationResponseDTO {
  success: boolean;
  error?: string;
}
