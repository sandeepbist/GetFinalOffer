import { and, count, desc, eq } from "drizzle-orm";
import db from "@/db";
import {
  gfoCompaniesTable as companies,
  gfoRecruitersTable as recruiters,
  gfoSavedSearchesTable as searches,
  gfoUserTable as users,
} from "@/db/schemas";
import type { RecruiterViewer } from "@/features/recruiter/candidate-access";
import type { SavedSearch, SavedSearchCriteria } from "./contracts";

const fields = {
  id: searches.id, query: searches.query, minYears: searches.minYears,
  companyFilter: searches.companyFilter, enabledAt: searches.enabledAt,
};
const view = ({ enabledAt, ...search }: { enabledAt: Date | null; id: string } & SavedSearchCriteria): SavedSearch =>
  ({ ...search, emailDigest: enabledAt !== null });

function owner(viewer: RecruiterViewer) {
  return and(eq(searches.recruiterId, viewer.userId), eq(searches.organisationId, viewer.organisationId));
}

export async function listSavedSearches(viewer: RecruiterViewer) {
  const rows = await db.select(fields).from(searches).where(owner(viewer)).orderBy(desc(searches.createdAt));
  return rows.map(view);
}

export function createSavedSearch(viewer: RecruiterViewer, criteria: SavedSearchCriteria) {
  return db.transaction(async (tx) => {
    const [membership] = await tx.select({ id: recruiters.userId })
      .from(recruiters).where(and(eq(recruiters.userId, viewer.userId), eq(recruiters.organisationId, viewer.organisationId)))
      .for("update");
    if (!membership) return { reason: "forbidden" } as const;

    if (criteria.companyFilter) {
      const [company] = await tx.select({ id: companies.id }).from(companies).where(eq(companies.id, criteria.companyFilter));
      if (!company) return { reason: "invalid-company" } as const;
    }

    const [alreadySaved] = await tx.select(fields).from(searches).where(and(
      owner(viewer), eq(searches.query, criteria.query), eq(searches.minYears, criteria.minYears),
      eq(searches.companyFilter, criteria.companyFilter),
    ));
    if (alreadySaved) return { saved: view(alreadySaved) };

    const [total] = await tx.select({ value: count() }).from(searches).where(owner(viewer));
    if (total.value >= 10) return { reason: "limit" } as const;

    const [row] = await tx.insert(searches).values({
      recruiterId: viewer.userId, organisationId: viewer.organisationId, ...criteria,
    }).returning(fields);
    return { saved: view(row) };
  });
}

export function setSavedSearchDigest(viewer: RecruiterViewer, id: string, enabled: boolean) {
  return db.transaction(async (tx) => {
    const [search] = await tx.select(fields).from(searches).where(and(owner(viewer), eq(searches.id, id))).for("update");
    if (!search) return { reason: "unavailable" } as const;
    if (Boolean(search.enabledAt) === enabled) return { saved: view(search) };
    if (enabled) {
      const [account] = await tx.select({ emailVerified: users.emailVerified }).from(users)
        .where(and(eq(users.id, viewer.userId), eq(users.role, "recruiter")));
      if (!account?.emailVerified) return { reason: "unverified" } as const;
    }

    const now = Date.now();
    const nextDay = new Date(now + 24 * 60 * 60_000);
    const [row] = await tx.update(searches).set({
      enabledAt: enabled ? new Date(now) : null,
      dueAt: enabled ? nextDay : null,
      retryAt: enabled ? nextDay : null,
    }).where(eq(searches.id, id)).returning(fields);
    return { saved: view(row) };
  });
}

export function removeSavedSearch(viewer: RecruiterViewer, id: string) {
  return db.delete(searches).where(and(owner(viewer), eq(searches.id, id)));
}
