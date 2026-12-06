import { NextRequest, NextResponse } from "next/server";
import { and, asc, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import db from "@/db";
import { getCurrentUser } from "@/lib/auth/current-user";
import { gfoCandidatesTable, gfoContactDetailsTable, gfoContactsTable, gfoUserTable } from "@/db/schemas";
import {
  RECRUITER_OUTREACH_PAGE_SIZE,
  type RecruiterContactDTO,
  type RecruiterOutreachPageDTO,
} from "@/features/contacts/contact-dto";
import { createRecruiterInvite, updateCandidateInvite } from "@/features/contacts/invite-store";
import { candidateVisibleToOrganisation, getRecruiterViewer } from "@/features/recruiter/candidate-access";

const inviteInput = z.object({ candidateUserId: z.string().min(1).max(128) }).strict();
const responseInput = z.object({
  contactId: z.string().min(1).max(128),
  status: z.enum(["accepted", "rejected", "blocked", "reported"]),
}).strict();
const privateHeaders = { "Cache-Control": "private, no-store" };
const outreachPage = z.string().regex(/^[1-9]\d{0,5}$/).transform(Number);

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

function recruiterContacts(where: SQL | undefined) {
  return db.select({
    id: gfoContactsTable.id,
    candidateId: gfoContactsTable.candidateUserId,
    candidateName: gfoUserTable.name,
    candidateTitle: gfoCandidatesTable.professionalTitle,
    status: gfoContactDetailsTable.status,
    emailState: gfoContactDetailsTable.emailState,
    contactedAt: gfoContactsTable.contactedAt,
    outreachCreatedAt: gfoContactsTable.createdAt,
  })
    .from(gfoContactsTable)
    .innerJoin(gfoCandidatesTable, eq(gfoCandidatesTable.userId, gfoContactsTable.candidateUserId))
    .innerJoin(gfoUserTable, eq(gfoUserTable.id, gfoCandidatesTable.userId))
    .leftJoin(gfoContactDetailsTable, eq(gfoContactDetailsTable.contactId, gfoContactsTable.id))
    .where(where)
    .orderBy(desc(gfoContactsTable.createdAt), asc(gfoContactsTable.id));
}

function formatRecruiterContact(row: Awaited<ReturnType<typeof recruiterContacts>>[number]): RecruiterContactDTO {
  return {
    id: row.id,
    candidateId: row.candidateId,
    candidateName: row.candidateName,
    candidateTitle: row.candidateTitle || "No Title",
    status: row.status === "accepted" || row.status === "rejected" ? row.status : "pending",
    emailState: row.emailState,
    contactedAt: row.contactedAt.toISOString(),
  };
}

async function getRecruiterOutreachPage(where: SQL | undefined, page: number): Promise<RecruiterOutreachPageDTO> {
  const counts = db.$with("outreach_counts").as(db.select({
    total: count().as("total"),
    accepted: sql`count(*) filter (where ${gfoContactDetailsTable.status} = 'accepted')`.mapWith(Number).as("accepted"),
    rejected: sql`count(*) filter (where ${gfoContactDetailsTable.status} = 'rejected')`.mapWith(Number).as("rejected"),
  })
    .from(gfoContactsTable)
    .leftJoin(gfoContactDetailsTable, eq(gfoContactDetailsTable.contactId, gfoContactsTable.id))
    .where(where));
  const contacts = recruiterContacts(where)
    .limit(RECRUITER_OUTREACH_PAGE_SIZE)
    .offset((page - 1) * RECRUITER_OUTREACH_PAGE_SIZE)
    .as("outreach_page");
  const rows = await db.with(counts).select().from(counts)
    .leftJoin(contacts, sql`true`)
    .orderBy(desc(contacts.outreachCreatedAt), asc(contacts.id));
  const { total, accepted, rejected } = rows[0].outreach_counts;
  return {
    total,
    counts: { accepted, rejected, pending: total - accepted - rejected },
    contacts: rows.flatMap((row) => row.outreach_page ? [formatRecruiterContact(row.outreach_page)] : []),
  };
}

export async function GET(req: NextRequest) {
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
    const where = and(
      eq(gfoContactsTable.recruiterUserId, userId),
      inArray(gfoContactsTable.candidateUserId, visibleCandidateIds),
    );
    const pageParam = req.nextUrl.searchParams.get("page");
    if (pageParam !== null) {
      const parsed = outreachPage.safeParse(pageParam);
      if (!parsed.success) {
        return NextResponse.json({ error: "Invalid outreach page" }, { status: 400, headers: privateHeaders });
      }
      return NextResponse.json(await getRecruiterOutreachPage(where, parsed.data), { headers: privateHeaders });
    }

    return NextResponse.json((await recruiterContacts(where)).map(formatRecruiterContact), { headers: privateHeaders });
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
