import { Worker, Job, UnrecoverableError, type ConnectionOptions } from "bullmq";
import OpenAI from "openai";
import db from "@/db";
import { gfoCandidatesTable, gfoSkillsLibraryTable } from "@/db/schemas";
import { eq, sql } from "drizzle-orm";
import { supabase } from "@/lib/supabase";
import { extractTextFromPDF } from "@/lib/pdf";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import { redis } from "@/lib/redis";
import { getWorkerDrainDelaySeconds } from "@/lib/worker-config";
import { getResumeStoragePath, InvalidResumeFile, readUploadedResume } from "@/lib/resume-storage";
import { resumePath, type ResumeAttempt } from "@/features/candidate/resume-versions";
import { startResumeAttempt } from "./resume-publication";
import {
    IngestionJobPayload,
    ExtractorOutput,
    ExtractedSkill,
    parseResumeSkills
} from "./ingestion-dto";

const openai = new OpenAI();

function minifyTextForLLM(text: string): string {
    return text
        .replace(/\s+/g, " ")
        .replace(/[^\w\s.,;@/()-]/g, "")
        .trim()
        .slice(0, 12000);
}

async function normalizeSkill(rawName: string): Promise<string> {
    const normalized = rawName.trim();
    const [exact] = await db
        .select({ name: gfoSkillsLibraryTable.name })
        .from(gfoSkillsLibraryTable)
        .where(sql`LOWER(${gfoSkillsLibraryTable.name}) = LOWER(${normalized})`)
        .limit(1);
    return exact ? exact.name : normalized;
}

async function fetchResumeBuffer(resumeUrl: string): Promise<Buffer> {
    const path = getResumeStoragePath(resumeUrl);
    if (!path) throw new UnrecoverableError("Legacy resume is outside the Resume bucket");
    const { data, error } = await supabase.storage
        .from("Resume")
        .download(path);
    if (error || !data) throw new Error(`Failed to download resume: ${error?.message}`);
    return Buffer.from(await data.arrayBuffer());
}

async function extractSkillsWithLLM(text: string): Promise<ExtractedSkill[]> {
    const cleanText = minifyTextForLLM(text);

    const completion = await openai.chat.completions.create({
        model: "gpt-4o-mini",
        messages: [
            {
                role: "system",
                content: `You are a Technical Auditor. Extract top 15 technical skills based on "Depth of Usage".

        Scoring Rules (Semantic Depth):
        - 0.9-1.0 (Expert): Context shows complex problem solving ("Optimized", "Architected", "Debugged core issue", "Custom implementation").
        - 0.6-0.8 (Practitioner): Context shows active creation ("Built X using Y", "Implemented feature").
        - 0.3-0.5 (Passive): Context is weak ("Used", "Familiar with") or just listed in a keyword section.

        Constraints:
        - IGNORE soft skills.
        - IGNORE minor tools (Jira, Trello) unless central to a DevOps role.
        - Return a JSON object with a skills array. Each skill has name, confidence, and evidence drawn from the resume text.`
            },
            { role: "user", content: `Resume Text:\n${cleanText}` }
        ],
        response_format: { type: "json_object" },
        temperature: 0,
        max_tokens: 800,
    });

    return parseResumeSkills(JSON.parse(completion.choices[0]?.message.content || "{}"));
}

type ExtractionJob = IngestionJobPayload | ResumeAttempt;

export const extractorWorker = new Worker<ExtractionJob, ExtractorOutput>(
    "ingestion-extractor",
    async (job: Job<ExtractionJob>) => {
        const payload = job.data;
        let buffer: Buffer;
        let bio: string | null | undefined;
        let legacyResumeUrl: string | undefined;
        if ("versionId" in payload) {
            const pending = await startResumeAttempt(payload);
            if (!pending) throw new UnrecoverableError("Resume version is no longer pending");
            bio = pending.bio;
            try {
                buffer = await readUploadedResume(resumePath(payload.userId, payload.versionId), pending.sizeBytes);
            } catch (error) {
                if (error instanceof InvalidResumeFile) throw new UnrecoverableError(error.message);
                throw error;
            }
        } else {
            const [candidate] = await db.select({ resumeUrl: gfoCandidatesTable.resumeUrl }).from(gfoCandidatesTable)
                .where(eq(gfoCandidatesTable.userId, payload.userId));
            if (candidate?.resumeUrl !== payload.resumeUrl) {
                throw new UnrecoverableError("Legacy resume is no longer active");
            }
            legacyResumeUrl = payload.resumeUrl;
            bio = payload.bio;
            buffer = await fetchResumeBuffer(payload.resumeUrl);
        }

        const pdfText = await extractTextFromPDF(buffer).catch(() => {
            throw new UnrecoverableError("Could not parse resume PDF");
        });
        if (!pdfText) throw new UnrecoverableError("Resume PDF has no readable text");
        const fullText = `Bio: ${bio || ""}\n\n${pdfText}`;

        const rawSkills = await extractSkillsWithLLM(pdfText);

        const normalizedSkills: ExtractedSkill[] = [];
        for (const skill of rawSkills) {
            const canonicalName = await normalizeSkill(skill.name);
            normalizedSkills.push({ ...skill, name: canonicalName });
        }

        // Contextual chunking: chunks are embedded with a compact subject
        // header (top skills from the LLM extraction) so subject-less
        // fragments ("Led migration of ...") embed with their domain.
        // rawChunks keeps the bare text — it is what gets stored and shown
        // in recruiter-facing highlights; only embedChunks carries the
        // prefix, and it is never persisted.
        const contextHeader = normalizedSkills
            .slice(0, 5)
            .map((s) => s.name)
            .join(", ");
        const prefix = contextHeader ? `[Context: ${contextHeader}]\n` : "";

        const docs = await new RecursiveCharacterTextSplitter({
            chunkSize: 500, chunkOverlap: 50
        }).createDocuments([fullText]);

        return {
            userId: payload.userId,
            legacyResumeUrl,
            fullText,
            extractedSkills: normalizedSkills,
            rawChunks: docs.map((d) => d.pageContent),
            embedChunks: docs.map((d) => `${prefix}${d.pageContent}`),
        };
    },
    {
        connection: redis as unknown as ConnectionOptions,
        concurrency: 1,
        drainDelay: getWorkerDrainDelaySeconds() * 1000,
        // Stalled checks on: a dead worker's jobs retry per attempts.
        // Locks auto-renew while the process is alive, so long healthy
        // jobs are never falsely marked stalled.
        maxStalledCount: 2,
        stalledInterval: 30 * 1000
    }
);
