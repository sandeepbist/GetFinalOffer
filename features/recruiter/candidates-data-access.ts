import db from "@/db";
import {
    gfoUserTable,
    gfoCandidatesTable,
    gfoCandidateSkillsTable,
    gfoSkillsLibraryTable,
    gfoCandidateInterviewProgressTable,
    gfoCompaniesTable,
} from "@/db/schemas";
import { eq, and, asc, count, gte, desc, exists, inArray } from "drizzle-orm";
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
    recruiterMembershipExists,
    type RecruiterViewer,
} from "./candidate-access";
import type {
    CandidateSummaryDTO,
    CandidateSearchFilters,
    CandidateInterviewPreviewDTO,
    SearchResult
} from "@/features/recruiter/candidates-dto";

const MATCH_DISTANCE = 0.32;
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
    graphTelemetry: GraphMetricEnvelope,
    pageWindow: { page: number; pageSize: number } | { total: number },
): Promise<SearchResult> {
    // Read current visibility and consent before counting or releasing fields.
    const contacts = await getVisibleCandidateContactDetails(viewer, candidates.map(({ id }) => id));
    const byId = new Map(contacts.map((contact) => [contact.id, contact]));
    const visible = candidates.filter(({ id }) => byId.has(id));
    const selected = "total" in pageWindow ? visible : paginateResults(visible, pageWindow.page, pageWindow.pageSize);

    return {
        total: "total" in pageWindow ? pageWindow.total : visible.length,
        graphTelemetry,
        data: selected.map((candidate) => {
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

async function getCachedResults(
    ranks: CachedCandidateRank[],
    filters: CandidateSearchFilters,
    viewer: RecruiterViewer,
    page: number,
    pageSize: number,
    graphTelemetry: GraphMetricEnvelope,
): Promise<SearchResult> {
    const ids = dedupeIds(ranks.map(({ id }) => id));
    if (ids.length === 0) return { data: [], total: 0, graphTelemetry };
    const eligibleRows = await db.select({ id: gfoCandidatesTable.userId }).from(gfoCandidatesTable)
        .where(and(inArray(gfoCandidatesTable.userId, ids), searchEligibility(filters), recruiterMembershipExists(viewer)));
    const eligibleIds = new Set(eligibleRows.map(({ id }) => id));
    const ordered = ids.filter((id) => eligibleIds.has(id));
    const hydrated = await hydrateCandidates(paginateResults(ordered, page, pageSize), filters);
    const byId = new Map(ranks.map((rank) => [rank.id, rank]));
    const candidates = hydrated.data.map((candidate) => ({ ...candidate, ...byId.get(candidate.id) }));
    return toSearchResponse(candidates, viewer, graphTelemetry, { total: ordered.length });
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

async function loadGraphCandidates(
    query: string,
    strategy: Promise<SearchStrategy> | undefined,
    filters: CandidateSearchFilters,
) {
    const metrics = graphMetricDefaults();
    let expansion: GraphExpansionResult | null = null;
    let ids: string[] = [];
    if (strategy) {
        metrics.graphEnabled = true;
        try {
            expansion = await expandGraphQuery(query, (await strategy).expandedKeywords);
            metrics.graphLatencyMs = expansion.latencyMs;
            metrics.graphFallbackUsed = expansion.fallbackUsed;
            metrics.expandedSkillCount = expansion.expandedSkills.length;
            metrics.graphSeedCount = expansion.seedDebug?.totalSeeds ?? 0;
            metrics.graphStrictMatchRows = expansion.seedDebug?.strictMatchRows ?? 0;
            metrics.graphContainsFallbackUsed = expansion.seedDebug?.containsFallbackUsed ?? false;
            metrics.graphContainsMatchRows = expansion.seedDebug?.containsMatchRows ?? 0;
            if (expansion.expandedSkills.length > 0) {
                const pool = await SearchEngine.searchByExpandedSkills(
                    expansion.expandedSkills.map((skill) => skill.normalizedSkill), filters, 1, LIVE_POOL_SIZE,
                );
                ids = pool.ids;
            }
        } catch (error) {
            console.warn("Graph candidate retrieval failed", error);
            metrics.graphFallbackUsed = true;
        }
    }
    return { expansion, ids, metrics };
}

export async function searchCandidatesHybrid(
    query: string,
    page: number,
    pageSize: number,
    searchFilters: Omit<CandidateSearchFilters, "recruiterOrgId">,
    viewer: RecruiterViewer,
    scheduleMetrics: (record: () => Promise<void>) => void | Promise<void> = (record) => record(),
): Promise<SearchResult> {
    const filters = { ...searchFilters, recruiterOrgId: viewer.organisationId };

    if (!query.trim()) {
        await scheduleMetrics(() => safeRecordGraphMetrics(graphMetricDefaults()));
        return getBrowseResults(filters, viewer, page, pageSize);
    }

    const cached = await SemanticCache.findExact(query, filters);
    if (cached) {
        const metrics = graphMetricDefaults();
        await scheduleMetrics(() => safeRecordGraphMetrics(metrics));
        return getCachedResults(cached, filters, viewer, page, pageSize, metrics);
    }

    const { mode: graphMode, enabled: graphAllowed } = decideGraphExecution(query, viewer.userId);
    const strategy = graphAllowed ? StrategistAgent.analyzeQuery(query) : undefined;
    const [liveIds, graph] = await Promise.all([
        SearchEngine.searchLive(query, filters, 1, LIVE_POOL_SIZE).then(({ ids }) => ids).catch((error: unknown): string[] => {
            console.warn("Live candidate lookup failed", error);
            return [];
        }),
        loadGraphCandidates(query, strategy, filters),
    ]);
    const { expansion: graphExpansion, ids: graphCandidateIds, metrics: graphMetrics } = graph;

    try {
        const combinedLiveIds = graphMode === "on"
            ? dedupeIds([...liveIds, ...graphCandidateIds])
            : liveIds;

        if (combinedLiveIds.length > 0) {
            console.debug(`Live search found ${combinedLiveIds.length} candidates`);

            const baseScores = buildRankScoreMap(combinedLiveIds);
            const hydratedLive = await hydrateCandidates(combinedLiveIds, filters, baseScores);
            graphMetrics.graphNewCandidatesFound = hydratedLive.data.filter(
                ({ id }) => graphCandidateIds.includes(id) && !liveIds.includes(id)
            ).length;

            if (hydratedLive.total > 0) {
                hydratedLive.data = applyGraphScoresToCandidates(
                    hydratedLive.data,
                    graphExpansion,
                    baseScores,
                    graphMode,
                    getGraphTopK((await strategy)?.seniorityLevel),
                    getGraphBlendWeight(),
                    buildBlendVariant(getGraphBlendWeight())
                );

                hydratedLive.data = await crossEncoderRerank(query, hydratedLive.data);

                if (page === 1) {
                    SemanticCache.set(query, filters, hydratedLive.data).catch(console.error);
                }

                await scheduleMetrics(() => safeRecordGraphMetrics(graphMetrics));
                return toSearchResponse(hydratedLive.data, viewer, graphMetrics, { page, pageSize });
            }
        }
    } catch (e) {
        console.warn("Live Search Failed", e);
    }

    try {
        const resolvedStrategy = await (strategy ?? StrategistAgent.analyzeQuery(query));

        const queryVector = await generateEmbedding(resolvedStrategy.semanticFocus);

        const semanticCached = await SemanticCache.findSemantic(queryVector, filters);
        if (semanticCached) {
            await scheduleMetrics(() => safeRecordGraphMetrics(graphMetrics));
            return getCachedResults(semanticCached, filters, viewer, page, pageSize, graphMetrics);
        }

        const response = await supabase.rpc("match_candidates_hybrid", {
            query_embedding: queryVector,
            query_text: resolvedStrategy.expandedKeywords.map((keyword) => `"${keyword}"`).join(" OR "),
            match_threshold: MATCH_DISTANCE,
            match_count: RECALL_POOL_SIZE,
            min_experience: filters.minYears,
            blocked_org_ids: [filters.recruiterOrgId],
        }).select("candidate_id,match_score");

        if (response.error) throw new Error("Hybrid candidate search failed", { cause: response.error });
        const rawMatches = matchRanks.parse(response.data);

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

        hydratedMatches.data = await crossEncoderRerank(query, hydratedMatches.data);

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
        await scheduleMetrics(() => safeRecordGraphMetrics(graphMetrics));

        return toSearchResponse(hydratedMatches.data, viewer, graphMetrics, { page, pageSize });

    } catch (error) {
        graphMetrics.graphFallbackUsed = true;
        await scheduleMetrics(() => safeRecordGraphMetrics(graphMetrics));
        throw error;
    }
}

async function getBrowseResults(
    filters: CandidateSearchFilters,
    viewer: RecruiterViewer,
    page: number,
    pageSize: number,
): Promise<SearchResult> {
    const eligibility = and(searchEligibility(filters), recruiterMembershipExists(viewer));
    const [rows, [size]] = await Promise.all([
        db.select({ id: gfoCandidatesTable.userId }).from(gfoCandidatesTable)
            .where(eligibility)
            .orderBy(desc(gfoCandidatesTable.createdAt), asc(gfoCandidatesTable.userId))
            .limit(pageSize).offset((page - 1) * pageSize),
        db.select({ total: count() }).from(gfoCandidatesTable).where(eligibility),
    ]);
    const hydrated = await hydrateCandidates(rows.map(({ id }) => id), filters);
    return toSearchResponse(hydrated.data, viewer, graphMetricDefaults(), { total: size.total });
}

function searchEligibility(filters: CandidateSearchFilters) {
    return and(
        gte(gfoCandidatesTable.yearsExperience, filters.minYears),
        candidateVisibleToOrganisation(filters.recruiterOrgId),
        filters.companyId ? exists(
            db.select({ id: gfoCandidateInterviewProgressTable.id })
                .from(gfoCandidateInterviewProgressTable)
                .where(and(
                    eq(gfoCandidateInterviewProgressTable.candidateUserId, gfoCandidatesTable.userId),
                    eq(gfoCandidateInterviewProgressTable.companyId, filters.companyId),
                )),
        ) : undefined,
    );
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
            searchEligibility(filters),
        ));

    const userIds = rows.map((r) => r.id);
    const skillsMap: Record<string, string[]> = {};
    const interviewMap: Record<string, CandidateInterviewPreviewDTO[]> = {};

    if (userIds.length > 0) {
        const [skillsRows, interviewRows] = await Promise.all([
            db
                .select({
                    userId: gfoCandidateSkillsTable.candidateUserId,
                    name: gfoSkillsLibraryTable.name,
                })
                .from(gfoCandidateSkillsTable)
                .innerJoin(
                    gfoSkillsLibraryTable,
                    eq(gfoSkillsLibraryTable.id, gfoCandidateSkillsTable.skillId)
                )
                .where(inArray(gfoCandidateSkillsTable.candidateUserId, userIds))
                .orderBy(asc(gfoCandidateSkillsTable.createdAt), asc(gfoCandidateSkillsTable.id)),
            db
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
                .orderBy(desc(gfoCandidateInterviewProgressTable.dateCleared), asc(gfoCandidateInterviewProgressTable.id)),
        ]);

        skillsRows.forEach((s) => {
            if (!skillsMap[s.userId]) skillsMap[s.userId] = [];
            skillsMap[s.userId].push(s.name);
        });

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

    const results: CandidateSummaryDTO[] = rows.map((r) => ({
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
