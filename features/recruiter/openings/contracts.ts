import { z } from "zod";

export const openingId = z.string().min(1).max(128);
export const openingFields = z.object({
  title: z.string().trim().min(1).max(120),
  requirements: z.string().trim().max(4000),
}).strict();

export const shortlistLabels = {
  shortlisted: "Shortlisted",
  contacted: "Contacted",
  interviewing: "Interviewing",
  closed: "Closed",
} as const;

export const shortlistStatus = z.enum(["shortlisted", "contacted", "interviewing", "closed"]);
export const openingAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("set-archived"), archived: z.boolean() }).strict(),
  z.object({ action: z.literal("add"), candidateId: openingId }).strict(),
  z.object({ action: z.literal("remove"), candidateId: openingId }).strict(),
  z.object({
    action: z.literal("update"),
    candidateId: openingId,
    assigneeId: openingId.nullable(),
    status: shortlistStatus,
  }).strict(),
]);
export type OpeningFields = z.infer<typeof openingFields>;
export type ShortlistAction = Exclude<z.infer<typeof openingAction>, { action: "set-archived" }>;
