import { desc, eq } from "drizzle-orm";
import { notFound } from "next/navigation";
import { z } from "zod";
import db from "@/db";
import { gfoCandidateDeletionJobsTable as jobs } from "@/db/schemas";
import { getReviewerAccess } from "@/lib/auth/reviewer";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export default async function AccountDeletionsPage({ searchParams }: {
  searchParams: Promise<{ receipt?: string }>;
}) {
  if ((await getReviewerAccess()).status !== "allowed") notFound();

  const { receipt } = await searchParams;
  const parsed = z.uuid().safeParse(receipt);
  const rows = receipt && !parsed.success ? [] : await db.select({
    id: jobs.id, attempts: jobs.attempts, requestedAt: jobs.requestedAt, completedAt: jobs.completedAt,
  }).from(jobs).where(parsed.success ? eq(jobs.id, parsed.data) : undefined)
    .orderBy(desc(jobs.requestedAt)).limit(50);

  return (
    <section className="space-y-4">
      <h1 className="text-2xl font-semibold text-heading">Account deletion receipts</h1>
      <form className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">
          Receipt ID
          <Input name="receipt" defaultValue={receipt} maxLength={36} />
        </label>
        <Button type="submit">Find receipt</Button>
      </form>
      {rows.length === 0 ? <p>No matching receipts.</p> : (
        <ul className="space-y-2">
          {rows.map((row) => (
            <li key={row.id} className="rounded-md border border-border p-3 text-sm">
              <p className="break-all font-mono">{row.id}</p>
              <p>Requested {row.requestedAt.toISOString()}</p>
              <p>{row.completedAt ? `Cleanup completed ${row.completedAt.toISOString()}` : `Cleanup pending · ${row.attempts} retries`}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
