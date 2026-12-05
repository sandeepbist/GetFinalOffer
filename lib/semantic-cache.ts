import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import { Index } from "@upstash/vector";
import { z } from "zod";
import type { CandidateSummaryDTO, CandidateSearchFilters } from "@/features/recruiter/candidates-dto";

let restRedis: Redis | undefined;

function getRestRedis(): Redis | undefined {
    const { UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN } = process.env;
    if (!UPSTASH_REDIS_REST_URL || !UPSTASH_REDIS_REST_TOKEN) return;

    return restRedis ??= new Redis({
        url: UPSTASH_REDIS_REST_URL,
        token: UPSTASH_REDIS_REST_TOKEN,
    });
}

const CACHE_TTL_SECONDS = 60 * 60 * 24;
const FALLBACK_TTL_SECONDS = 60;
const CACHE_PREFIX = "search:cache:v3";
const MEMBER_PREFIX = "search:cache:member";
const ORGANISATION_MEMBER_PREFIX = "search:cache:v2:organisation";
const SEMANTIC_THRESHOLD = 0.95;

// Only ranking metadata crosses the cache boundary. Profile data and consent
// are read from Postgres on each request.
const cachedRanks = z.array(z.object({
    id: z.string(),
    matchScore: z.number().optional(),
    crossEncoderScore: z.number().optional(),
    graphScore: z.number().optional(),
    graphMatches: z.array(z.object({
        seedSkill: z.string(),
        matchedSkill: z.string(),
        relationType: z.string(),
        depth: z.number(),
        path: z.array(z.string()),
        idfScore: z.number(),
        contribution: z.number(),
    })).optional(),
    blendVariant: z.string().optional(),
}));
export type CachedCandidateRank = z.infer<typeof cachedRanks>[number];

const vectorMetadata = z.object({ cacheKey: z.string(), scope: z.string() });

function cacheScope(filters: CandidateSearchFilters): string {
    return createHash("sha256")
        .update(JSON.stringify([CACHE_PREFIX, filters.recruiterOrgId, filters.minYears, filters.companyId]))
        .digest("hex");
}

async function readRanks(redis: Redis, key: string): Promise<CachedCandidateRank[] | null> {
    const result = cachedRanks.safeParse(await redis.get(key));
    return result.success ? result.data : null;
}

/**
 * The Upstash Vector client throws at construction when its env vars are
 * missing, which would take down every module importing this file. Build it
 * lazily instead: without Vector configured, the L2 tier is simply skipped
 * and search still works.
 */
let vectorIndex: Index | null = null;
function getVectorIndex(): Index | null {
    if (!process.env.UPSTASH_VECTOR_REST_URL || !process.env.UPSTASH_VECTOR_REST_TOKEN) {
        return null;
    }
    if (!vectorIndex) {
        vectorIndex = new Index({
            url: process.env.UPSTASH_VECTOR_REST_URL,
            token: process.env.UPSTASH_VECTOR_REST_TOKEN,
        });
    }
    return vectorIndex;
}

export class SemanticCache {
    private static getExactKey(query: string, filters: CandidateSearchFilters): string {
        const normalized = query.trim().toLowerCase().normalize("NFC").replace(/\s+/g, " ");
        const queryHash = createHash("sha256").update(normalized).digest("hex");
        return `${CACHE_PREFIX}:exact:${cacheScope(filters)}:${queryHash}`;
    }

    static async findExact(
        query: string,
        filters: CandidateSearchFilters
    ): Promise<CachedCandidateRank[] | null> {
        try {
            const redis = getRestRedis();
            return redis ? await readRanks(redis, this.getExactKey(query, filters)) : null;
        } catch (error) {
            console.warn("Redis exact cache read failed", error);
            return null;
        }
    }

    static async findSemantic(
        queryEmbedding: number[],
        filters: CandidateSearchFilters
    ): Promise<CachedCandidateRank[] | null> {
        try {
            const redis = getRestRedis();
            const index = getVectorIndex();
            if (!redis || !index) return null;

            const scope = cacheScope(filters);
            const matches = await index.query({
                vector: queryEmbedding,
                topK: 3,
                includeMetadata: true,
                filter: `scope = '${scope}'`,
            });

            const keys = matches.flatMap((result) => {
                if (result.score < SEMANTIC_THRESHOLD) return [];
                const { data } = vectorMetadata.safeParse(result.metadata);
                if (data?.scope === scope && data.cacheKey.startsWith(`${CACHE_PREFIX}:exact:${scope}:`)) {
                    return [data.cacheKey];
                }
                return [];
            });
            if (keys.length > 0) {
                for (const value of await redis.mget(...keys)) {
                    const result = cachedRanks.safeParse(value);
                    if (result.success && result.data.some(rank => rank.crossEncoderScore !== undefined)) {
                        return result.data;
                    }
                }
            }

            return null;
        } catch (error) {
            console.warn("Vector cache read failed", error);
            return null;
        }
    }

    static async set(
        query: string,
        filters: CandidateSearchFilters,
        candidates: CandidateSummaryDTO[],
        embedding?: number[]
    ): Promise<void> {
        const key = this.getExactKey(query, filters);
        try {
            const redis = getRestRedis();
            if (!redis) return;

            const ranks = cachedRanks.parse(candidates);
            const reranked = ranks.some(rank => rank.crossEncoderScore !== undefined);
            const pipeline = redis.pipeline();
            pipeline.set(key, ranks, reranked ? { ex: CACHE_TTL_SECONDS } : { ex: FALLBACK_TTL_SECONDS, nx: true });
            const members = [
                ...ranks.map(({ id }) => `${MEMBER_PREFIX}:${id}`),
                `${ORGANISATION_MEMBER_PREFIX}:${filters.recruiterOrgId}`,
            ];
            for (const member of members) {
                pipeline.sadd(member, key);
                pipeline.expire(member, CACHE_TTL_SECONDS);
            }
            await pipeline.exec();

            if (embedding && reranked) {
                const index = getVectorIndex();
                if (index) {
                    await index.upsert({
                        id: createHash("sha256").update(key).digest("hex"),
                        vector: embedding,
                        metadata: { cacheKey: key, scope: cacheScope(filters) },
                    });
                }
            }
        } catch (error) {
            console.warn("Cache write failed", error);
        }
    }

    /**
     * Drop every cached search payload containing this candidate. Called
     * when their profile or resume changes so recruiters never see a stale
     * skill set for the remainder of the cache TTL.
     */
    static invalidateCandidate(userId: string): Promise<void> {
        return this.invalidateMember(`${MEMBER_PREFIX}:${userId}`);
    }

    static invalidateOrganisation(organisationId: string): Promise<void> {
        return this.invalidateMember(`${ORGANISATION_MEMBER_PREFIX}:${organisationId}`);
    }

    private static async invalidateMember(memberKey: string): Promise<void> {
        const redis = getRestRedis();
        if (!redis) return;

        const keys = await redis.smembers(memberKey);
        await redis.del(memberKey, ...keys);
    }
}
