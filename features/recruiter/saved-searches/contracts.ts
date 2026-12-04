import { z } from "zod";

export const savedSearchCriteria = z.object({
  query: z.string().trim().max(500).transform(value => value.toLowerCase().replace(/\s+/g, " ")),
  minYears: z.number().int().min(0).max(50),
  companyFilter: z.string().trim().max(128),
}).strict();

export const savedSearchId = z.uuid();
export const savedSearchDigest = z.object({ id: savedSearchId, enabled: z.boolean() }).strict();

export type SavedSearchCriteria = z.infer<typeof savedSearchCriteria>;
export type SavedSearch = SavedSearchCriteria & { id: string; emailDigest: boolean };
