import { desc, eq, isNotNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import db from "@/db";
import { gfoContactDetailsTable as details, gfoContactsTable as contacts } from "@/db/schemas";
import { getReviewerAccess } from "@/lib/auth/reviewer";

export default async function InviteReportsPage() {
  if ((await getReviewerAccess()).status !== "allowed") notFound();

  const reports = await db.select({
    id: contacts.id,
    recruiter: contacts.recruiterUserId,
    organisation: contacts.sendingOrganisationId,
    reportedAt: details.reportedAt,
    blockedAt: details.blockedAt,
  }).from(details).innerJoin(contacts, eq(contacts.id, details.contactId))
    .where(isNotNull(details.reportedAt)).orderBy(desc(details.reportedAt)).limit(100);

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold text-heading">Recruiter invite reports</h1>
      {reports.length === 0 ? <p>No invite reports.</p> : (
        <ul className="space-y-2">
          {reports.map((report) => (
            <li key={report.id} className="space-y-1 rounded-md border border-border p-3 text-sm">
              <p className="font-medium">Invite {report.id}</p>
              <p>Recruiter {report.recruiter}</p>
              {report.organisation && <p>Organisation {report.organisation}</p>}
              <p>{report.reportedAt?.toISOString()}{report.blockedAt && " · Recruiter blocked"}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
