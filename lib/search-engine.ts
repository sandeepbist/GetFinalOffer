import { redis } from "@/lib/redis";
import type { CandidateSearchFilters } from "@/features/recruiter/candidates-dto";
import { toGraphSkillKey } from "@/lib/graph/normalize-skill";
import { z } from "zod";

interface ShadowProfile {
    id: string;
    exp: number;
    loc: string;
    role: string;
}

const SEARCH_POOL_KEY = "search:pool:all";
const MAX_SEARCH_POOL_SIZE = 200;
const indexedIds = z.array(z.string());

export class SearchEngine {
    private static async hydrateAndFilterShadows(
        candidateIds: string[],
        filters: CandidateSearchFilters,
        page: number,
        pageSize: number
    ): Promise<{ ids: string[]; total: number }> {
        if (candidateIds.length === 0) return { ids: [], total: 0 };

        const pipeline = redis.pipeline();
        for (const id of candidateIds) {
            pipeline.hgetall(`candidate:shadow:${id}`);
        }

        const rawShadows = await pipeline.exec();

        const validCandidates: ShadowProfile[] = [];

        rawShadows?.forEach((result, idx) => {
            const [err, data] = result as [Error | null, Record<string, string>];
            const id = candidateIds[idx];

            if (!err && data && Object.keys(data).length > 0) {
                validCandidates.push({
                    id,
                    exp: parseInt(data.exp || "0", 10),
                    loc: data.loc || "",
                    role: data.role || "",
                });
            }
        });

        const filtered = validCandidates.filter((c) => {
            if (filters.minYears && c.exp < filters.minYears) {
                return false;
            }
            return true;
        });

        const total = filtered.length;
        const startIndex = (page - 1) * pageSize;
        const endIndex = startIndex + pageSize;

        const pagedIds = filtered
            .slice(startIndex, endIndex)
            .map((c) => c.id);

        return { ids: pagedIds, total };
    }

    static async searchLive(
        query: string | undefined,
        filters: CandidateSearchFilters,
        page: number,
        pageSize: number
    ): Promise<{ ids: string[]; total: number }> {

        let candidateIds: string[] = [];

        if (!query || query.trim() === "") {
            candidateIds = await redis.zrevrange(SEARCH_POOL_KEY, 0, MAX_SEARCH_POOL_SIZE - 1);
        } else {
            // Same slugger the ingestion path writes with: "Node.js" and
            // "C++" index under nodejs/cpp, not their raw forms.
            const skillKey = `idx:skill:${toGraphSkillKey(query)}`;
            candidateIds = await redis.smembers(skillKey);
        }

        return await this.hydrateAndFilterShadows(candidateIds, filters, page, pageSize);
    }

    static async searchByExpandedSkills(
        expandedSkills: string[],
        filters: CandidateSearchFilters,
        page: number,
        pageSize: number
    ): Promise<{ ids: string[]; total: number }> {
        if (expandedSkills.length === 0) return { ids: [], total: 0 };

        const uniqueSkills = Array.from(new Set(expandedSkills.map((s) => toGraphSkillKey(s)).filter(Boolean)));
        if (uniqueSkills.length === 0) return { ids: [], total: 0 };

        const candidateWeightMap = new Map<string, number>();

        const lookup = redis.pipeline();
        for (const skillKey of uniqueSkills) lookup.smembers(`idx:skill:${skillKey}`);
        const results = await lookup.exec();
        if (!results) throw new Error("Expanded candidate lookup returned no responses");
        for (const [error, reply] of results) {
            if (error) throw error;
            const ids = indexedIds.parse(reply);
            for (const id of ids) {
                candidateWeightMap.set(id, (candidateWeightMap.get(id) || 0) + 1);
            }
        }

        if (candidateWeightMap.size === 0) return { ids: [], total: 0 };

        const rankedIds = Array.from(candidateWeightMap.entries())
            .sort((a, b) => b[1] - a[1])
            .map(([id]) => id)
            .slice(0, MAX_SEARCH_POOL_SIZE);

        return await this.hydrateAndFilterShadows(rankedIds, filters, page, pageSize);
    }
}
