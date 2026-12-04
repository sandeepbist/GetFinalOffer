import { and, eq, exists, gte, inArray, isNotNull, lte, notExists, or, sql } from "drizzle-orm";
import db from "@/db";
import {
  gfoCandidateInterviewProgressTable as interviews,
  gfoCandidateResumeVersionsTable as resumes,
  gfoCandidatesTable as candidates,
  gfoCandidateSkillsTable as candidateSkills,
  gfoRecruitersTable as recruiters,
  gfoSavedSearchesTable as searches,
  gfoSavedSearchNoticesTable as notices,
  gfoSkillsLibraryTable as skills,
  gfoUserTable as users,
} from "@/db/schemas";
import { candidateVisibleToOrganisation } from "@/features/recruiter/candidate-access";

const day = 24 * 60 * 60_000;

type Search = typeof searches.$inferSelect;
type SearchTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

function matchesCriteria(tx: SearchTransaction, search: Search) {
  const recentResume = tx.select({ id: resumes.id }).from(resumes).where(and(
    eq(resumes.candidateUserId, candidates.userId), eq(resumes.status, "ready"),
    search.enabledAt ? gte(resumes.searchSyncedAt, search.enabledAt) : undefined,
  ));
  const matchingInterview = search.companyFilter ? exists(
    tx.select({ id: interviews.id }).from(interviews).where(and(
      eq(interviews.candidateUserId, candidates.userId), eq(interviews.companyId, search.companyFilter),
    )),
  ) : undefined;
  const matchingKeywords = search.query ? sql`
    to_tsvector('simple', concat_ws(' ',
      ${candidates.professionalTitle}, ${candidates.currentRole}, ${candidates.targetRoles},
      (select string_agg(s.name, ' ') from ${candidateSkills} cs
        join ${skills} s on s.id = cs.skill_id where cs.candidate_user_id = ${candidates.userId}),
      (select string_agg(skill->>'name', ' ') from ${resumes} r
        cross join lateral jsonb_array_elements(r.extracted_skills) skill
        where r.candidate_user_id = ${candidates.userId} and r.status = 'ready' and r.search_synced_at is not null
          and (skill->>'confidence')::float >= 0.45)
    )) @@ websearch_to_tsquery('simple', ${search.query})
  ` : undefined;

  return and(
    candidateVisibleToOrganisation(search.organisationId),
    gte(candidates.yearsExperience, search.minYears),
    search.enabledAt ? or(gte(candidates.updatedAt, search.enabledAt), exists(recentResume)) : undefined,
    matchingInterview,
    matchingKeywords,
    notExists(tx.select({ id: notices.candidateId }).from(notices).where(and(
      eq(notices.savedSearchId, search.id), eq(notices.candidateId, candidates.userId),
    ))),
  );
}

export function processOneSavedSearch(
  send: (address: string, key: string) => Promise<string>,
  now = new Date(),
) {
  return db.transaction(async (tx) => {
    const [search] = await tx.select().from(searches)
      .where(and(isNotNull(searches.enabledAt), lte(searches.retryAt, now)))
      .orderBy(searches.retryAt, searches.id).limit(1).for("update", { skipLocked: true });
    if (!search?.dueAt) return false;

    const [account] = await tx.select({ email: users.email })
      .from(recruiters).innerJoin(users, eq(users.id, recruiters.userId)).where(and(
        eq(recruiters.userId, search.recruiterId), eq(recruiters.organisationId, search.organisationId),
        eq(users.role, "recruiter"), eq(users.emailVerified, true),
      )).for("share", { of: [recruiters, users] });

    if (!account) {
      await tx.update(searches).set({ enabledAt: null, dueAt: null, retryAt: null }).where(eq(searches.id, search.id));
      return true;
    }

    const nextDay = new Date(now.getTime() + day);
    const updateDue = () => tx.update(searches).set({ dueAt: nextDay, retryAt: nextDay })
      .where(eq(searches.id, search.id));
    const criteria = matchesCriteria(tx, search);
    const selected = await tx.select({ id: candidates.userId }).from(candidates)
      .where(criteria).orderBy(candidates.userId).limit(100).for("share", { skipLocked: true });
    if (selected.length === 0) {
      await updateDue();
      return true;
    }

    const current = await tx.select({ id: candidates.userId }).from(candidates)
      .where(and(inArray(candidates.userId, selected.map(({ id }) => id)), criteria));
    if (current.length === 0) {
      await updateDue();
      return true;
    }

    try {
      await send(account.email, `getoffer-search/${search.id}/${search.dueAt.toISOString().slice(0, 10)}`);
    } catch {
      const retry = now.getTime() - search.dueAt.getTime() <= day * 0.75;
      if (retry) {
        await tx.update(searches).set({ retryAt: new Date(now.getTime() + 15 * 60_000) })
          .where(eq(searches.id, search.id));
      } else {
        await updateDue();
      }
      return true;
    }

    await tx.insert(notices).values(current.map(({ id }) => ({ savedSearchId: search.id, candidateId: id })))
      .onConflictDoNothing();
    await updateDue();
    return true;
  });
}
