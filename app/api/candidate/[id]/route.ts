import { NextRequest, NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";
import db from "@/db";
import {
  gfoCandidatesTable,
  gfoCandidateSkillsTable, gfoSkillsLibraryTable,
  gfoCandidateInterviewProgressTable,
  gfoUserTable,
} from "@/db/schemas";
import type {
  CandidateFullProfileDTO,
  CandidateProfileSummaryDTO,
} from "@/features/candidate/candidate-dto";
import { VerificationStatus } from "@/features/candidate/dashboard/components/VerifyCallout";
import { getCurrentUser } from "@/lib/auth/current-user";
import { recruiterResumeDownloadUrl } from "@/lib/resume-storage";
import {
  candidateVisibleToOrganisation,
  getRecruiterViewer,
  getVisibleCandidateContactDetails,
} from "@/features/recruiter/candidate-access";

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  let user;
  try {
    user = await getCurrentUser();
    if (user.role !== "recruiter") {
      return NextResponse.json(
        { error: "Recruiter access required" },
        { status: 403 },
      );
    }
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { id: userId } = await context.params;
  const viewer = await getRecruiterViewer(user.id);
  if (!viewer) {
    return NextResponse.json({ error: "Recruiter access required" }, { status: 403 });
  }

  const [cand] = await db
    .select({
      name: gfoUserTable.name,
      image: gfoUserTable.image,
      professionalTitle: gfoCandidatesTable.professionalTitle,
      currentRole: gfoCandidatesTable.currentRole,
      yearsExperience: gfoCandidatesTable.yearsExperience,
      location: gfoCandidatesTable.location,
      bio: gfoCandidatesTable.bio,
      verificationStatus: gfoCandidatesTable.verificationStatus,
    })
    .from(gfoCandidatesTable)
    .innerJoin(gfoUserTable, eq(gfoUserTable.id, gfoCandidatesTable.userId))
    .where(and(
      eq(gfoCandidatesTable.userId, userId),
      candidateVisibleToOrganisation(viewer.organisationId),
    ));

  if (!cand) {
    return NextResponse.json({ error: "Candidate not found" }, { status: 404 });
  }

  const skillRows = await db
    .select({
      skillId: gfoCandidateSkillsTable.skillId,
      name: gfoSkillsLibraryTable.name
    })
    .from(gfoCandidateSkillsTable)
    .innerJoin(
      gfoSkillsLibraryTable,
      eq(gfoCandidateSkillsTable.skillId, gfoSkillsLibraryTable.id)
    )
    .where(eq(gfoCandidateSkillsTable.candidateUserId, userId));

  const progressRows = await db
    .select({
      id: gfoCandidateInterviewProgressTable.id,
      companyId: gfoCandidateInterviewProgressTable.companyId,
      position: gfoCandidateInterviewProgressTable.position,
      roundsCleared: gfoCandidateInterviewProgressTable.roundsCleared,
      totalRounds: gfoCandidateInterviewProgressTable.totalRounds,
      status: gfoCandidateInterviewProgressTable.status,
      verificationStatus: gfoCandidateInterviewProgressTable.verificationStatus,
      dateCleared: sql<string>`to_char(${gfoCandidateInterviewProgressTable.dateCleared}, 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
    })
    .from(gfoCandidateInterviewProgressTable)
    .where(eq(gfoCandidateInterviewProgressTable.candidateUserId, userId));

  const [contact] = await getVisibleCandidateContactDetails(viewer, [userId]);
  if (!contact) {
    return NextResponse.json({ error: "Candidate not found" }, { status: 404 });
  }

  const profileDTO: CandidateProfileSummaryDTO = {
    userId,
    professionalTitle: cand.professionalTitle ?? "",
    currentRole: cand.currentRole ?? "",
    yearsExperience: cand.yearsExperience,
    location: cand.location,
    bio: cand.bio ?? "",
    preferences: contact.preferences,
    resumeUrl: recruiterResumeDownloadUrl(userId, contact.resumeUrl),
    verificationStatus: cand.verificationStatus as VerificationStatus,
    skillIds: skillRows.map((r) => r.skillId),
    skills: skillRows.map((r) => r.name),
    interviewProgress: progressRows.map((r) => ({
      id: r.id,
      companyId: r.companyId,
      position: r.position,
      roundsCleared: r.roundsCleared,
      totalRounds: r.totalRounds,
      status: r.status,
      verificationStatus: r.verificationStatus as VerificationStatus,
      dateCleared: r.dateCleared,
    })),
  };

  const full: CandidateFullProfileDTO = {
    user: {
      name: cand.name,
      email: contact.email,
      image: cand.image ?? "",
    },
    profile: profileDTO,
  };

  return NextResponse.json(full, { headers: { "Cache-Control": "private, no-store" } });
}
