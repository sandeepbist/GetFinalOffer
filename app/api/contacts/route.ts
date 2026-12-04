import { NextRequest, NextResponse } from "next/server";
import { eq, and, desc, inArray } from "drizzle-orm";
import db from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { notifyCandidateInvite } from "@/lib/email";
import { gfoUserTable } from "@/features/auth/auth-schemas";
import {
  gfoContactsTable,
  gfoContactDetailsTable,
  gfoRecruitersTable,
  gfoPartnerOrganisationsTable,
} from "@/features/recruiter/recruiter-schemas";
import { gfoCandidatesTable } from "@/features/candidate/candidate-schemas";
import {
  candidateVisibleToOrganisation,
  getRecruiterViewer,
} from "@/features/recruiter/candidate-access";

export async function POST(req: NextRequest) {
  let user;
  try {
    user = await getCurrentUser();
  } catch {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }

  if (user.role !== "recruiter") {
    return NextResponse.json(
      { success: false, error: "Only recruiters can send invites" },
      { status: 403 }
    );
  }

  // The role string alone is not authority: a real recruiter row for this
  // user is required (it carries the organisation the stealth check uses).
  const [recruiter] = await db
    .select({
      organisationId: gfoRecruitersTable.organisationId,
      organisationName: gfoPartnerOrganisationsTable.name,
    })
    .from(gfoRecruitersTable)
    .leftJoin(
      gfoPartnerOrganisationsTable,
      eq(gfoPartnerOrganisationsTable.id, gfoRecruitersTable.organisationId)
    )
    .innerJoin(gfoUserTable, eq(gfoUserTable.id, gfoRecruitersTable.userId))
    .where(and(eq(gfoRecruitersTable.userId, user.id), eq(gfoUserTable.role, "recruiter")));

  if (!recruiter) {
    return NextResponse.json(
      { success: false, error: "Only recruiters can send invites" },
      { status: 403 }
    );
  }

  const { candidateUserId } = (await req.json()) as { candidateUserId: string };
  if (!candidateUserId || typeof candidateUserId !== "string") {
    return NextResponse.json({ success: false, error: "Missing candidateUserId" }, { status: 400 });
  }

  const [candidate] = await db
    .select({ userId: gfoCandidatesTable.userId })
    .from(gfoCandidatesTable)
    .where(and(
      eq(gfoCandidatesTable.userId, candidateUserId),
      candidateVisibleToOrganisation(recruiter.organisationId),
    ))
    .limit(1);

  if (!candidate) {
    return NextResponse.json({ success: false, error: "Candidate not found" }, { status: 404 });
  }

  const [existing] = await db
    .select({ id: gfoContactsTable.id })
    .from(gfoContactsTable)
    .where(
      and(
        eq(gfoContactsTable.recruiterUserId, user.id),
        eq(gfoContactsTable.candidateUserId, candidateUserId)
      )
    )
    .limit(1);

  if (existing) {
    return NextResponse.json({ success: true, alreadyInvited: true }, { status: 200 });
  }

  await db.transaction(async (tx) => {
    const [newContact] = await tx
      .insert(gfoContactsTable)
      .values({
        recruiterUserId: user.id,
        candidateUserId: candidateUserId,
        contacter: "recruiter",
      })
      .returning();

    await tx.insert(gfoContactDetailsTable).values({
      contactId: newContact.id,
      status: "pending",
    });
  });

  // Notify after commit; email failures never fail the invite.
  try {
    const [candidateUser] = await db
      .select({
        email: gfoUserTable.email,
        name: gfoUserTable.name,
      })
      .from(gfoUserTable)
      .where(eq(gfoUserTable.id, candidateUserId));

    if (candidateUser?.email) {
      await notifyCandidateInvite({
        candidateEmail: candidateUser.email,
        candidateName: candidateUser.name,
        recruiterName: user.name,
        organisationName: recruiter.organisationName ?? null,
      });
    }
  } catch {
    // Notification is best-effort by design.
  }

  return NextResponse.json({ success: true, alreadyInvited: false }, { status: 200 });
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
      contactedAt: c.contactedAt.toISOString(),
    }));

    return NextResponse.json(dto, { headers: { "Cache-Control": "private, no-store" } });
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
      contactedAt: c.contactedAt.toISOString(),
    }));

    return NextResponse.json(dto);
  }

  return NextResponse.json({ error: "Invalid role" }, { status: 403 });
}

export async function PATCH(req: NextRequest) {
  let user;
  try {
    user = await getCurrentUser();
  } catch {
    return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
  }
  if (user.role !== "candidate") {
    return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  }

  const { contactId, status } = (await req.json()) as {
    contactId: string;
    status: string;
  };

  if (!contactId || typeof contactId !== "string") {
    return NextResponse.json({ success: false, error: "Missing contactId" }, { status: 400 });
  }

  if (!["accepted", "rejected"].includes(status)) {
    return NextResponse.json({ success: false, error: "Invalid status" }, { status: 400 });
  }

  const [contact] = await db
    .select()
    .from(gfoContactsTable)
    .where(eq(gfoContactsTable.id, contactId))
    .limit(1);

  if (!contact) {
    return NextResponse.json({ success: false, error: "Contact not found" }, { status: 404 });
  }

  if (contact.candidateUserId !== user.id) {
    return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
  }

  const [updated] = await db
    .update(gfoContactDetailsTable)
    .set({ status: status })
    .where(eq(gfoContactDetailsTable.contactId, contactId))
    .returning();

  if (!updated) {
    return NextResponse.json({ success: false, error: "Update failed" }, { status: 500 });
  }

  return NextResponse.json({ success: true });
}
