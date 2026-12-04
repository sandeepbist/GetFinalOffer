import { createRequire } from "node:module";
import { resolve } from "node:path";
import { Worker } from "node:worker_threads";
import type { CandidateSummaryDTO } from "@/features/recruiter/candidates-dto";

type InferenceRequest =
    | { kind: "warm"; modelCache: string }
    | { kind: "rank"; query: string; passages: string[]; deadline: number };

declare const __non_webpack_require__: NodeJS.Require;

let worker: Worker | undefined;
let finishBatch: ((logits: number[] | null) => void) | undefined;

function resolveRuntimePath(): string {
    // Keep Node's package resolution visible to the serverless file tracer.
    if (typeof __non_webpack_require__ === "function") {
        return __non_webpack_require__.resolve("@xenova/transformers");
    }
    const { resolve: resolvePackage } = createRequire(resolve("package.json"));
    return resolvePackage("@xenova/transformers");
}

function startWorker(): Worker {
    const next = new Worker(resolve("lib/reranker/inference-worker.mjs"), {
        execArgv: [],
        workerData: { runtimePath: resolveRuntimePath() },
    });
    next.on("message", (logits: number[] | null) => {
        const finish = finishBatch;
        finishBatch = undefined;
        finish?.(logits);
    });
    next.on("error", error => console.warn("Cross-encoder worker failed:", error));
    next.once("exit", () => {
        worker = undefined;
        const finish = finishBatch;
        finishBatch = undefined;
        finish?.(null);
    });
    next.unref();
    return next;
}

async function requestInference(request: InferenceRequest, timeoutMs: number): Promise<number[] | null> {
    if (finishBatch || timeoutMs <= 0) return null;

    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        const activeWorker = worker ??= startWorker();
        const { promise, resolve } = Promise.withResolvers<number[] | null>();
        activeWorker.postMessage(request);
        finishBatch = resolve;
        // The worker keeps its slot until it replies or exits, even after this timeout.
        const timeout = new Promise<null>(done => { timer = setTimeout(done, timeoutMs, null); });
        return await Promise.race([promise, timeout]);
    } catch (error) {
        console.warn("Cross-encoder dispatch failed:", error);
        return null;
    } finally {
        clearTimeout(timer);
    }
}

export async function warmCrossEncoder(modelCache: string): Promise<boolean> {
    return (await requestInference({ kind: "warm", modelCache }, 30_000)) !== null;
}

/**
 * Builds an information-dense passage text from a candidate profile for cross-attention
 */
export function buildCandidatePassage(c: CandidateSummaryDTO): string {
    const parts: string[] = [];
    if (c.title) parts.push(c.title);
    if (c.skills && c.skills.length > 0) parts.push(`Skills: ${c.skills.slice(0, 8).join(", ")}`);
    if (c.yearsExperience) parts.push(`${c.yearsExperience} yrs experience`);
    if (c.bio) {
        // Use first 150 chars of bio
        parts.push(c.bio.substring(0, 150).replace(/\s+/g, " ").trim());
    }
    return parts.join(" | ");
}

/**
 * Sigmoid function to map raw model logit to a 0.0 - 1.0 probability
 */
function sigmoid(val: number): number {
    return 1 / (1 + Math.exp(-val));
}

export async function crossEncoderRerank(
    query: string,
    candidates: CandidateSummaryDTO[],
    timeoutMs = 400
): Promise<CandidateSummaryDTO[]> {
    if (!query.trim() || candidates.length === 0 || finishBatch) return candidates;

    const deadline = Date.now() + timeoutMs;
    const passages = candidates.map(buildCandidatePassage);
    const logits = await requestInference({ kind: "rank", query, passages, deadline }, deadline - Date.now());
    if (logits?.length !== candidates.length || Date.now() >= deadline) return candidates;

    return candidates.map((candidate, index) => {
        const crossEncoderScore = sigmoid(logits[index]);
        const rawScore = candidate.matchScore || 0.5;
        const priorScore = rawScore <= 1 ? rawScore : rawScore / 100;
        const blended = crossEncoderScore * 0.75 + priorScore * 0.25;

        return {
            ...candidate,
            matchScore: Math.round(blended * 100),
            crossEncoderScore,
        };
    }).sort((a, b) => b.matchScore - a.matchScore);
}
