import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/current-user";
import { downloadResume } from "@/lib/resume-storage";
import {
  getRecruiterViewer,
  getVisibleCandidateContactDetails,
} from "@/features/recruiter/candidate-access";

const headers = { "Cache-Control": "private, no-store" };

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  let user;
  try {
    user = await getCurrentUser();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401, headers });
  }

  const viewer = user.role === "recruiter" ? await getRecruiterViewer(user.id) : undefined;
  if (!viewer) {
    return NextResponse.json({ error: "Recruiter access required" }, { status: 403, headers });
  }

  const { id } = await params;
  const [contact] = await getVisibleCandidateContactDetails(viewer, [id]);
  const resume = contact?.resumeUrl ? await downloadResume(contact.resumeUrl) : null;
  if (!resume) {
    return NextResponse.json({ error: "Resume not found" }, { status: 404, headers });
  }

  return new Response(resume, {
    headers: {
      ...headers,
      "Content-Type": "application/octet-stream",
      "Content-Disposition": "attachment",
    },
  });
}
