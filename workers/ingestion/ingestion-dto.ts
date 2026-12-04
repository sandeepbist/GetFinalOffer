import { z } from "zod";

export const RESUME_EVIDENCE_TYPE = "resume_section";

export const IngestionJobPayloadSchema = z.object({
    userId: z.string().cuid2(),
    // Either a bare Supabase storage path (current) or a legacy public URL.
    resumeUrl: z.string().min(1),
    bio: z.string().optional(),
});
export type IngestionJobPayload = z.infer<typeof IngestionJobPayloadSchema>;

export const ExtractedSkillSchema = z.object({
    name: z.string().trim().min(1).max(120),
    confidence: z.number().min(0).max(1),
    evidence: z.string().trim().max(500),
    evidenceType: z.literal(RESUME_EVIDENCE_TYPE),
});
export type ExtractedSkill = z.infer<typeof ExtractedSkillSchema>;

const ResumeSkillResponse = z.object({ skills: z.array(z.unknown()) });

export function parseResumeSkills(input: unknown): ExtractedSkill[] {
    const response = ResumeSkillResponse.safeParse(input);
    if (!response.success) return [];

    return response.data.skills.slice(0, 15).flatMap((skill) => {
        if (typeof skill !== "object" || skill === null) return [];
        const parsed = ExtractedSkillSchema.safeParse({
            ...skill,
            evidenceType: RESUME_EVIDENCE_TYPE,
        });
        return parsed.success ? [parsed.data] : [];
    });
}

export const ExtractorOutputSchema = z.object({
    userId: z.string(),
    fullText: z.string(),
    legacyResumeUrl: z.string().optional(),
    extractedSkills: z.array(ExtractedSkillSchema),
    // Raw resume text: what gets stored and shown in recruiter highlights.
    rawChunks: z.array(z.string()),
    // Contextual variants used for embedding only: each chunk prefixed with
    // the candidate's top skills so subject-less fragments embed with their
    // domain. Not persisted anywhere.
    embedChunks: z.array(z.string()),
});
export type ExtractorOutput = z.infer<typeof ExtractorOutputSchema>;

export const VectorizerOutputSchema = z.object({
    userId: z.string(),
    vectors: z.array(z.array(z.number())),
    legacyResumeUrl: z.string().optional(),
    chunkIds: z.array(z.string()),
    rawChunks: z.array(z.string()),
    embedChunks: z.array(z.string()),
    extractedSkills: z.array(ExtractedSkillSchema),
});
export type VectorizerOutput = z.infer<typeof VectorizerOutputSchema>;
