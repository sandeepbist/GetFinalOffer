import { z } from "zod";

export const MAX_RESUME_MB = 10;
export const MAX_RESUME_BYTES = MAX_RESUME_MB * 1024 * 1024;
export const RESUME_MIME = "application/pdf";

export const resumeFileSchema = z.object({
  name: z.string().trim().min(5).max(255).regex(/\.pdf$/i, "Choose a PDF file"),
  type: z.literal(RESUME_MIME),
  size: z.number().int().positive().max(MAX_RESUME_BYTES, `PDF must be ${MAX_RESUME_MB} MB or smaller`),
});

export const resumeActionSchema = z.discriminatedUnion("action", [
  resumeFileSchema.extend({ action: z.literal("upload") }),
  z.object({ action: z.literal("complete"), id: z.uuid() }),
  z.object({ action: z.literal("retry"), id: z.uuid() }),
]);

export const resumeUploadSchema = z.object({ id: z.uuid(), uploadUrl: z.url() });
export const resumeStatusSchema = z.object({
  id: z.uuid(),
  status: z.enum(["queued", "processing", "ready", "failed"]),
  fileName: z.string(),
});
export const resumeViewSchema = z.object({
  resume: resumeStatusSchema.nullable(),
  active: z.object({ fileName: z.string().nullable(), url: z.url().nullable() }).nullable(),
});

export type ResumeStatus = z.infer<typeof resumeStatusSchema>;
export type ResumeView = z.infer<typeof resumeViewSchema>;
