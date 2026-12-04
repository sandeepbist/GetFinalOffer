import db from "@/db";
import {
    gfoUserTable,
    gfoCandidatesTable,
    gfoCandidateSkillsTable,
    gfoSkillsLibraryTable,
    gfoCandidateInterviewProgressTable,
    gfoCompaniesTable,
} from "@/db/schemas";
import { eq, and, gte, desc, inArray } from "drizzle-orm";
import { z } from "zod";
import { generateEmbedding } from "@/lib/ai";
import { supabase } from "@/lib/supabase";
import { SemanticCache, type CachedCandidateRank } from "@/lib/semantic-cache";
import { SearchEngine } from "@/lib/search-engine";
import { recruiterResumeDownloadUrl } from "@/lib/resume-storage";
import { StrategistAgent, SearchStrategy } from "@/lib/agents/strategist";
import { EvaluatorAgent } from "@/lib/agents/evaluator";
import { getGraphBlendWeight, getGraphTopK } from "@/lib/graph/config";
import { recordGraphSearchMetrics } from "@/lib/graph/metrics";
import type { GraphExpansionResult, GraphMetricEnvelope } from "@/lib/graph/types";
import {
    applyGraphScoresToCandidates,
    decideGraphExecution,
    expandGraphQuery,
} from "@/features/graph/graph-data-access";
import { crossEncoderRerank } from "@/lib/reranker/cross-encoder";
import {
    candidateVisibleToOrganisation,
    getVisibleCandidateContactDetails,
    type RecruiterViewer,
} from "./candidate-access";
import type {
    CandidateSummaryDTO,
    CandidateSearchFilters,
    CandidateInterviewPreviewDTO,
    SearchResult
} from "@/features/recruiter/candidates-dto";

const THRESHOLD_STRICT = 0.32;
const THRESHOLD_LOOSE = 0.10;
const RECALL_POOL_SIZE = 50;
const LIVE_POOL_SIZE = 200;

const matchRanks = z.array(z.object({ candidate_id: z.string(), match_score: z.number() }));

function paginateResults<T>(items: T[], page: number, pageSize: number): T[] {
    const start = (page - 1) * pageSize;
    return items.slice(start, start + pageSize);
}

async function toSearchResponse(
    candidates: CandidateSummaryDTO[],
    viewer: RecruiterViewer,
    page: number,
    pageSize: number,
    graphTelemetry: GraphMetricEnvelope,
): Promise<SearchResult> {
    // Read current visibility and consent before counting or releasing fields.
    const contacts = await getVisibleCandidateContactDetails(viewer, candidates.map(({ id }) => id));
    const byId = new Map(contacts.map((contact) => [contact.id, contact]));
    const visible = candidates.filter(({ id }) => byId.has(id));

    return {
        total: visible.length,
        graphTelemetry,
        data: paginateResults(visible, page, pageSize).map((candidate) => {
            const contact = byId.get(candidate.id);
            const email = contact?.email || undefined;
            const resumeUrl = recruiterResumeDownloadUrl(candidate.id, contact?.resumeUrl ?? "") || undefined;
            return {
                ...candidate,
                email,
                resumeUrl,
                profilePreview: candidate.profilePreview && {
                    ...candidate.profilePreview,
                    email: email ?? "",
                    preferences: contact?.preferences,
                    resumeUrl: resumeUrl ?? "",
                },
            };
        }),
    };
}

async function hydrateCachedRanks(
    ranks: CachedCandidateRank[],
    filters: CandidateSearchFilters,
): Promise<CandidateSummaryDTO[]> {
    const hydrated = await hydrateCandidates(ranks.map(({ id }) => id), filters);
    const byId = new Map(ranks.map((rank) => [rank.id, rank]));
    return hydrated.data.map((candidate) => ({ ...candidate, ...byId.get(candidate.id) }));
}

function dedupeIds(ids: string[]): string[] {
    return Array.from(new Set(ids));
}

function buildRankScoreMap(ids: string[]): Record<string, number> {
    const scores: Record<string, number> = {};
    const total = Math.max(1, ids.length);

    ids.forEach((id, idx) => {
        scores[id] = (total - idx) / total;
    });

    return scores;
}

function buildBlendVariant(weight: number): string {
    const keep = Math.round((1 - weight) * 100);
    const graph = Math.round(weight * 100);
    return process.env.GRAPH_BLEND_VARIANT || `${keep}/${graph}`;
}


function graphMetricDefaults(): GraphMetricEnvelope {
    return {
        graphEnabled: false,
        graphLatencyMs: 0,
        graphFallbackUsed: false,
        expandedSkillCount: 0,
        graphNewCandidatesFound: 0,
        graphSeedCount: 0,
        graphStrictMatchRows: 0,
        graphContainsFallbackUsed: false,
        graphContainsMatchRows: 0,
    };
}

async function safeRecordGraphMetrics(metrics: GraphMetricEnvelope): Promise<void> {
    try {
        await recordGraphSearchMetrics(metrics);
    } catch (error) {
        console.warn("Failed to record graph metrics", error);
    }
}

export async function searchCandidatesHybrid(
    query: string,
    page: number,
    pageSize: number,
    searchFilters: Omit<CandidateSearchFilters, "recruiterOrgId">,
    viewer: RecruiterViewer,
): Promise<SearchResult> {
    const filters = { ...searchFilters, recruiterOrgId: viewer.organisationId };

    const cached = await SemanticCache.findExact(query, filters);
    if (cached) {
        const metrics = graphMetricDefaults();
        await safeRecordGraphMetrics(metrics);
        const candidates = await hydrateCachedRanks(cached, filters);
        return toSearchResponse(candidates, viewer, page, pageSize, metrics);
    }

    const graphDecision = decideGraphExecution(query, viewer.userId);
    const graphMode = graphDecision.mode;
    const graphAllowed = graphDecision.enabled;

    let strategy: SearchStrategy | null = null;
    let graphExpansion: GraphExpansionResult | null = null;
    let graphMetrics: GraphMetricEnvelope = graphMetricDefaults();

    if (query.trim() && graphAllowed) {
        try {
            strategy = await StrategistAgent.analyzeQuery(query);
            graphExpansion = await expandGraphQuery(query, strategy.expandedKeywords);

            graphMetrics = {
                graphEnabled: true,
                graphLatencyMs: graphExpansion.latencyMs,
                graphFallbackUsed: graphExpansion.fallbackUsed,
                expandedSkillCount: graphExpansion.expandedSkills.length,
                graphNewCandidatesFound: 0,
                graphSeedCount: graphExpansion.seedDebug?.totalSeeds || 0,
                graphStrictMatchRows: graphExpansion.seedDebug?.strictMatchRows || 0,
                graphContainsFallbackUsed: graphExpansion.seedDebug?.containsFallbackUsed || false,
                graphContainsMatchRows: graphExpansion.seedDebug?.containsMatchRows || 0,
            };
        } catch (error) {
            console.warn("Graph expansion failed", error);
            graphMetrics.graphEnabled = true;
            graphMetrics.graphFallbackUsed = true;
        }
    }

    try {
        const liveResult = await SearchEngine.searchLive(query, filters, 1, LIVE_POOL_SIZE);

        let graphLiveIds: string[] = [];
        if (graphExpansion && graphExpansion.expandedSkills.length > 0) {
            const graphPool = await SearchEngine.searchByExpandedSkills(
                graphExpansion.expandedSkills.map((s) => s.normalizedSkill),
                filters,
                1,
                LIVE_POOL_SIZE
            );
            graphLiveIds = graphPool.ids;
        }

        const combinedLiveIds = graphMode === "on"
            ? dedupeIds([...liveResult.ids, ...graphLiveIds])
            : liveResult.ids;

        if (combinedLiveIds.length > 0) {
            console.debug(`Live search found ${combinedLiveIds.length} candidates`);

            const baseScores = buildRankScoreMap(combinedLiveIds);
            const hydratedLive = await hydrateCandidates(combinedLiveIds, filters, baseScores);
            graphMetrics.graphNewCandidatesFound = hydratedLive.data.filter(
                ({ id }) => graphLiveIds.includes(id) && !liveResult.ids.includes(id)
            ).length;

            if (hydratedLive.total > 0) {
                hydratedLive.data = applyGraphScoresToCandidates(
                    hydratedLive.data,
                    graphExpansion,
                    baseScores,
                    graphMode,
                    getGraphTopK(strategy?.seniorityLevel || "Any"),
                    getGraphBlendWeight(),
                    buildBlendVariant(getGraphBlendWeight())
                );

                if (query.trim()) {
                    hydratedLive.data = await crossEncoderRerank(query, hydratedLive.data);
                }

                if (page === 1) {
                    SemanticCache.set(query, filters, hydratedLive.data).catch(console.error);
                }

                await safeRecordGraphMetrics(graphMetrics);
                return toSearchResponse(hydratedLive.data, viewer, page, pageSize, graphMetrics);
            }
        }
    } catch (e) {
        console.warn("Live Search Failed", e);
    }

    if (!query.trim()) {
        const metrics = graphMetricDefaults();
        await safeRecordGraphMetrics(metrics);
        const browse = await getBrowseResults(filters);
        return toSearchResponse(browse.data, viewer, page, pageSize, metrics);
    }

    try {
        const resolvedStrategy = strategy || await StrategistAgent.analyzeQuery(query);
        strategy = resolvedStrategy;

        console.debug("Search strategy:", resolvedStrategy);

        const queryVector = await generateEmbedding(resolvedStrategy.semanticFocus);

        const semanticCached = await SemanticCache.findSemantic(queryVector, filters);
        if (semanticCached) {
            await safeRecordGraphMetrics(graphMetrics);
            const candidates = await hydrateCachedRanks(semanticCached, filters);
            return toSearchResponse(candidates, viewer, page, pageSize, graphMetrics);
        }

        const runSearch = async (threshold: number, forceVectorOnly = false) => {
            const finalText = forceVectorOnly
                ? ""
                : resolvedStrategy.expandedKeywords.map((k) => `"${k}"`).join(" OR ");

            return await supabase.rpc("match_candidates_hybrid", {
                query_embedding: queryVector,
                query_text: finalText,
                match_threshold: threshold,
                match_count: RECALL_POOL_SIZE,
                min_experience: filters.minYears,
                blocked_org_ids: [filters.recruiterOrgId],
            }).select("candidate_id,match_score");
        };

        const [response, graphCandidateIds] = await Promise.all([
            runSearch(THRESHOLD_STRICT, false),
            (graphExpansion && graphExpansion.expandedSkills.length > 0)
                ? SearchEngine.searchByExpandedSkills(
                    graphExpansion.expandedSkills.map((s) => s.normalizedSkill),
                    filters,
                    1,
                    LIVE_POOL_SIZE
                  ).then((res) => res.ids)
                : Promise.resolve([] as string[])
        ]);

        if (response.error) throw new Error("Hybrid candidate search failed", { cause: response.error });
        let rawMatches = matchRanks.parse(response.data);

        if (rawMatches.length === 0) {
            const looseResponse = await runSearch(THRESHOLD_LOOSE, true);
            if (looseResponse.error) throw new Error("Vector candidate search failed", { cause: looseResponse.error });
            rawMatches = matchRanks.parse(looseResponse.data);
        }

        const matchScores = Object.fromEntries(rawMatches.map((m) => [m.candidate_id, m.match_score]));

        const finalCandidateIds = graphMode === "on"
            ? dedupeIds([...rawMatches.map((m) => m.candidate_id), ...graphCandidateIds])
            : rawMatches.map((m) => m.candidate_id);

        const hydratedMatches = await hydrateCandidates(
            finalCandidateIds,
            filters,
            matchScores,
        );
        graphMetrics.graphNewCandidatesFound = hydratedMatches.data.filter(
            ({ id }) => graphCandidateIds.includes(id) && !Object.hasOwn(matchScores, id)
        ).length;

        hydratedMatches.data = applyGraphScoresToCandidates(
            hydratedMatches.data,
            graphExpansion,
            matchScores,
            graphMode,
            getGraphTopK(resolvedStrategy.seniorityLevel),
            getGraphBlendWeight(),
            buildBlendVariant(getGraphBlendWeight())
        );

        if (query.trim() && hydratedMatches.data.length > 0) {
            hydratedMatches.data = await crossEncoderRerank(query, hydratedMatches.data);
        }

        const pageCandidates = paginateResults(hydratedMatches.data, page, pageSize);

        if (pageCandidates.length > 0) {
            const evaluated = await EvaluatorAgent.evaluateCandidates(query, pageCandidates);
            const byId = new Map(evaluated.map((candidate) => [candidate.id, candidate]));
            hydratedMatches.data = hydratedMatches.data.map((candidate) => byId.get(candidate.id) ?? candidate);
        }

        if (page === 1 && hydratedMatches.data.length > 0) {
            SemanticCache.set(query, filters, hydratedMatches.data, queryVector)
                .catch((err) => console.error("Cache Write Error", err));
        }

        graphMetrics.blendVariant = pageCandidates[0]?.blendVariant;
        await safeRecordGraphMetrics(graphMetrics);

        return toSearchResponse(hydratedMatches.data, viewer, page, pageSize, graphMetrics);

    } catch (error) {
        graphMetrics.graphFallbackUsed = true;
        await safeRecordGraphMetrics(graphMetrics);
        throw error;
    }
}

async function getBrowseResults(
    filters: CandidateSearchFilters
): Promise<SearchResult> {
    const rows = await db
        .select({ id: gfoCandidatesTable.userId })
        .from(gfoCandidatesTable)
        .where(and(
            gte(gfoCandidatesTable.yearsExperience, filters.minYears),
            candidateVisibleToOrganisation(filters.recruiterOrgId),
        ))
        .orderBy(desc(gfoCandidatesTable.createdAt));

    return hydrateCandidates(rows.map(({ id }) => id), filters);
}

async function hydrateCandidates(
    candidateIds: string[],
    filters: CandidateSearchFilters,
    matchScores: Record<string, number> = {},
): Promise<SearchResult> {
    if (candidateIds.length === 0) return { data: [], total: 0 };

    const rows = await db
        .select({
            id: gfoUserTable.id,
            name: gfoUserTable.name,
            image: gfoUserTable.image,
            title: gfoCandidatesTable.professionalTitle,
            currentRole: gfoCandidatesTable.currentRole,
            location: gfoCandidatesTable.location,
            yearsExperience: gfoCandidatesTable.yearsExperience,
            bio: gfoCandidatesTable.bio,
            verificationStatus: gfoCandidatesTable.verificationStatus,
        })
        .from(gfoUserTable)
        .innerJoin(gfoCandidatesTable, eq(gfoCandidatesTable.userId, gfoUserTable.id))
        .where(and(
            inArray(gfoCandidatesTable.userId, candidateIds),
            gte(gfoCandidatesTable.yearsExperience, filters.minYears),
            candidateVisibleToOrganisation(filters.recruiterOrgId),
        ));

    const userIds = rows.map((r) => r.id);
    const skillsMap: Record<string, string[]> = {};
    const interviewMap: Record<string, CandidateInterviewPreviewDTO[]> = {};

    if (userIds.length > 0) {
        const skillsRows = await db
            .select({
                userId: gfoCandidateSkillsTable.candidateUserId,
                name: gfoSkillsLibraryTable.name,
            })
            .from(gfoCandidateSkillsTable)
            .innerJoin(
                gfoSkillsLibraryTable,
                eq(gfoSkillsLibraryTable.id, gfoCandidateSkillsTable.skillId)
            )
            .where(inArray(gfoCandidateSkillsTable.candidateUserId, userIds));

        skillsRows.forEach((s) => {
            if (!skillsMap[s.userId]) skillsMap[s.userId] = [];
            skillsMap[s.userId].push(s.name);
        });

        const interviewRows = await db
            .select({
                id: gfoCandidateInterviewProgressTable.id,
                userId: gfoCandidateInterviewProgressTable.candidateUserId,
                companyId: gfoCandidateInterviewProgressTable.companyId,
                companyName: gfoCompaniesTable.name,
                position: gfoCandidateInterviewProgressTable.position,
                roundsCleared: gfoCandidateInterviewProgressTable.roundsCleared,
                totalRounds: gfoCandidateInterviewProgressTable.totalRounds,
                status: gfoCandidateInterviewProgressTable.status,
                verificationStatus: gfoCandidateInterviewProgressTable.verificationStatus,
                dateCleared: gfoCandidateInterviewProgressTable.dateCleared,
            })
            .from(gfoCandidateInterviewProgressTable)
            .innerJoin(
                gfoCompaniesTable,
                eq(gfoCompaniesTable.id, gfoCandidateInterviewProgressTable.companyId)
            )
            .where(inArray(gfoCandidateInterviewProgressTable.candidateUserId, userIds))
            .orderBy(desc(gfoCandidateInterviewProgressTable.dateCleared));

        interviewRows.forEach((row) => {
            if (!interviewMap[row.userId]) interviewMap[row.userId] = [];
            interviewMap[row.userId].push({
                id: row.id,
                companyId: row.companyId,
                companyName: row.companyName,
                position: row.position,
                roundsCleared: row.roundsCleared,
                totalRounds: row.totalRounds,
                status: row.status,
                verificationStatus: row.verificationStatus,
                dateCleared: row.dateCleared instanceof Date
                    ? row.dateCleared.toISOString()
                    : new Date(row.dateCleared).toISOString(),
            });
        });
    }

    let results: CandidateSummaryDTO[] = rows.map((r) => ({
        id: r.id,
        name: r.name,
        image: r.image,
        title: r.title ?? "Untitled",
        location: r.location,
        yearsExperience: r.yearsExperience,
        skills: skillsMap[r.id] || [],
        companyCleared: null,
        bio: r.bio,
        matchScore: matchScores[r.id],
        verificationStatus: r.verificationStatus,
        profilePreview: {
            id: r.id,
            name: r.name,
            email: "",
            image: r.image,
            title: r.title ?? "Untitled",
            currentRole: r.currentRole,
            location: r.location,
            yearsExperience: r.yearsExperience,
            bio: r.bio,
            verificationStatus: r.verificationStatus,
            resumeUrl: "",
            skills: skillsMap[r.id] || [],
            interviewProgress: interviewMap[r.id] || [],
        },
    }));

    if (filters.companyId) {
        results = results.filter((candidate) =>
            (candidate.profilePreview?.interviewProgress || []).some(
                (progress) => progress.companyId === filters.companyId
            )
        );
    }

    if (Object.keys(matchScores).length > 0) {
        results.sort((a, b) => (matchScores[b.id] || 0) - (matchScores[a.id] || 0));
    } else {
        const idOrder = new Map(candidateIds.map((id, idx) => [id, idx]));
        results.sort(
            (a, b) =>
                (idOrder.get(a.id) ?? Number.MAX_SAFE_INTEGER) -
                (idOrder.get(b.id) ?? Number.MAX_SAFE_INTEGER)
        );
    }

    return { data: results, total: results.length };
}
