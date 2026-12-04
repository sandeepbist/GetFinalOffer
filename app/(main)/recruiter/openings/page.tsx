import { and, eq } from "drizzle-orm";
import { notFound, redirect } from "next/navigation";
import db from "@/db";
import { gfoCandidatesTable as candidates, gfoUserTable as users } from "@/db/schemas";
import { getCurrentUser } from "@/lib/auth/current-user";
import { candidateVisibleToOrganisation, getRecruiterViewer } from "@/features/recruiter/candidate-access";
import { openingId } from "@/features/recruiter/openings/contracts";
import { OpeningsDashboard } from "@/features/recruiter/openings/OpeningsDashboard";
import { getOpeningShortlist, listOpenings } from "@/features/recruiter/openings/store";

export default async function RecruiterOpeningsPage({ searchParams }: {
  searchParams: Promise<{ opening?: string; candidate?: string }>;
}) {
  const user = await getCurrentUser().catch(() => null);
  if (!user) redirect("/auth");
  const viewer = await getRecruiterViewer(user.id);
  if (!viewer) notFound();

  const query = await searchParams;
  const openings = await listOpenings(viewer);
  const selected = openings.find(({ id }) => id === query.opening) ?? openings[0];
  const candidateId = openingId.safeParse(query.candidate);
  const [shortlist, matchingCandidates] = await Promise.all([
    selected ? getOpeningShortlist(viewer, selected.id) : null,
    candidateId.success ? db.select({ id: candidates.userId, name: users.name }).from(candidates)
      .innerJoin(users, eq(users.id, candidates.userId)).where(and(
        eq(candidates.userId, candidateId.data), candidateVisibleToOrganisation(viewer.organisationId),
      )) : [],
  ]);

  return <OpeningsDashboard openings={openings} selected={selected} shortlist={shortlist} candidate={matchingCandidates[0]} />;
}
