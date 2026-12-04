import { NextRequest, NextResponse } from "next/server";
import { and, desc, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import db from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { gfoCandidatesTable, gfoContactsTable } from "@/db/schemas";
import { createRecruiterInvite, updateCandidateInvite } from "@/features/contacts/invite-store";
import { candidateVisibleToOrganisation, getRecruiterViewer } from "@/features/recruiter/candidate-access";

const inviteInput = z.object({ candidateUserId: z.string().min(1).max(128) }).strict();
const responseInput = z.object({
  contactId: z.string().min(1).max(128),
  status: z.enum(["accepted", "rejected", "blocked", "reported"]),
}).strict();
const privateHeaders = { "Cache-Control": "private, no-store" };

export async function POST(req: NextRequest) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  if (user.role !== "recruiter") {
    return NextResponse.json({ success: false, error: "Only recruiters can send invites" }, { status: 403 });
  }

  const body = inviteInput.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ success: false, error: "Invalid candidate ID" }, { status: 400 });
  const result = await createRecruiterInvite(user.id, body.data.candidateUserId);
  switch (result) {
    case "forbidden":
      return NextResponse.json({ success: false, error: "Only recruiters can send invites" }, { status: 403 });
    case "hidden":
      return NextResponse.json({ success: false, error: "Candidate not found" }, { status: 404 });
    case "limited":
      return NextResponse.json({ success: false, error: "Your organisation reached its daily invite limit" }, { status: 429 });
    default:
      return NextResponse.json({ success: true, alreadyInvited: result === "existing" });
  }
}

export async function GET() {
  let user;
  try {
    user = await getCurrentUser();
  } catch {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const role = user.role;
  const userId = user.id;

  if (role === "recruiter") {
    const viewer = await getRecruiterViewer(userId);
    if (!viewer) {
      return NextResponse.json({ error: "Recruiter access required" }, { status: 403 });
    }
    const visibleCandidateIds = db
      .select({ id: gfoCandidatesTable.userId })
      .from(gfoCandidatesTable)
      .where(candidateVisibleToOrganisation(viewer.organisationId));
    const contacts = await db.query.gfoContactsTable.findMany({
      where: and(
        eq(gfoContactsTable.recruiterUserId, userId),
        inArray(gfoContactsTable.candidateUserId, visibleCandidateIds),
      ),
      orderBy: [desc(gfoContactsTable.createdAt)],
      with: {
        candidate: {
          columns: { professionalTitle: true },
          with: { user: { columns: { name: true } } },
        },
        details: true,
      },
    });

    const dto = contacts.map((c) => ({
      id: c.id,
      candidateId: c.candidateUserId,
      candidateName: c.candidate.user.name,
      candidateTitle: c.candidate.professionalTitle || "No Title",
      status: c.details?.status || "pending",
      emailState: c.details?.emailState ?? null,
      contactedAt: c.contactedAt.toISOString(),
    }));

    return NextResponse.json(dto, { headers: privateHeaders });
  }

  if (role === "candidate") {
    const contacts = await db.query.gfoContactsTable.findMany({
      where: eq(gfoContactsTable.candidateUserId, userId),
      orderBy: [desc(gfoContactsTable.createdAt)],
      with: {
        recruiter: {
          with: { user: true, organisation: true },
        },
        details: true,
      },
    });

    const dto = contacts.map((c) => ({
      id: c.id,
      recruiterName: c.recruiter.user.name,
      organisationName: c.recruiter.organisation.name,
      status: c.details?.status || "pending",
      blocked: Boolean(c.details?.blockedAt),
      reported: Boolean(c.details?.reportedAt),
      contactedAt: c.contactedAt.toISOString(),
    }));

    return NextResponse.json(dto, { headers: privateHeaders });
  }

  return NextResponse.json({ error: "Invalid role" }, { status: 403 });
}

export async function PATCH(req: NextRequest) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  if (user.role !== "candidate") {
    return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  }

  const body = responseInput.safeParse(await req.json().catch(() => null));
  if (!body.success) return NextResponse.json({ success: false, error: "Invalid invite update" }, { status: 400 });
  const updated = await updateCandidateInvite(user.id, body.data.contactId, body.data.status);
  if (!updated) return NextResponse.json({ success: false, error: "Invite unavailable" }, { status: 404 });
  return NextResponse.json({ success: true });
}
