"use client";

import { memo, useEffect, useRef, useState } from "react";
import { useCachedFetch } from "@/hooks/use-cached-fetch";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverTrigger,
  PopoverContent,
} from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandInput,
  CommandList,
  CommandItem,
} from "@/components/ui/command";
import {
  Accordion,
  AccordionItem,
  AccordionTrigger,
  AccordionContent,
} from "@/components/ui/accordion";
import { Card, CardContent } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import {
  Filter,
  Check,
  Eye,
  Sparkles,
  AlertTriangle,
  Info,
  Bot,
  Network,
  X,
} from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { LoadingIndicator } from "@/components/ui/loading-indicator";

import { CandidateProfileModal } from "@/features/contacts/components/CandidateProfileModal";
import { SavedSearchMenu } from "@/features/recruiter/saved-searches/SavedSearchMenu";
import { CandidateSearchError, getVisibleCandidates } from "@/features/recruiter/candidates-use-cases";
import { MAX_CANDIDATE_SEARCH_LENGTH, type CandidateSummaryDTO } from "@/features/recruiter/candidates-dto";
import { getAllCompanies } from "@/features/candidate/candidate-use-cases";

import { trackSearch, trackCandidateClick } from "@/features/analytics/analytics-use-cases";

interface SearchUiError {
  status?: number;
  title: string;
  message: string;
}

interface SearchRequest {
  query: string;
  page: number;
  minYears: number | null;
  companyId: string | null;
}

interface SearchResults {
  request: SearchRequest;
  candidates: CandidateSummaryDTO[];
  total: number;
}

type SearchResponse = { request: SearchRequest } & (
  | { kind: "success"; results: SearchResults }
  | { kind: "error"; results: SearchResults | null; error: SearchUiError }
);

const initialRequest: SearchRequest = { query: "", page: 1, minYears: null, companyId: null };
const pageSize = 10;
const yearsOptions = Array.from({ length: 11 }, (_, years) => years);

function mapSearchError(error: unknown): SearchUiError {
  if (error instanceof CandidateSearchError) {
    switch (error.status) {
      case 401:
        return {
          status: 401,
          title: "Session expired",
          message: "Please sign in again to continue searching candidates.",
        };
      case 403:
        return {
          status: 403,
          title: "Recruiter access required",
          message: "Your recruiter profile is missing. Complete recruiter setup to access candidate search.",
        };
      case 429:
        return {
          status: 429,
          title: "Too many searches",
          message: "Rate limit reached. Please wait a minute before trying again.",
        };
      default:
        if (error.status && error.status >= 500) {
          return {
            status: error.status,
            title: "Search unavailable",
            message: "The search service is temporarily unavailable. Please try again shortly.",
          };
        }
    }

    return {
      status: error.status,
      title: "Search failed",
      message: error.message || "Unable to load candidates right now.",
    };
  }

  if (error instanceof Error) {
    return {
      title: "Search failed",
      message: error.message || "Unable to load candidates right now.",
    };
  }

  return {
    title: "Search failed",
    message: "Unable to load candidates right now.",
  };
}

function AIReasoningBadge({ reasoning }: { reasoning?: string }) {
  if (!reasoning) return null;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="group inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary transition-all duration-200 hover:border-primary/50 hover:bg-primary/20 hover:scale-105 active:scale-95 shadow-sm">
          <Bot className="h-3.5 w-3.5 text-primary transition-transform group-hover:rotate-12" />
          <span>AI Insight</span>
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-2rem)] p-0 overflow-hidden shadow-2xl border-border/80 rounded-xl" align="start">
        <div className="bg-highlight px-4 py-3 border-b border-border flex items-center gap-2">
          <div className="p-1.5 bg-surface rounded-md shadow-sm border border-border">
            <Bot className="h-4 w-4 text-primary" />
          </div>
          <h4 className="text-sm font-bold text-heading">Why this candidate?</h4>
        </div>
        <div className="p-4 bg-surface">
          <p className="text-sm text-text leading-relaxed">
            {reasoning}
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function ConfidenceBadge({ score }: { score: number }) {
  if (!score || score <= 0) return null;
  const normalized = Math.round(score <= 1 ? score * 100 : score);

  if (normalized >= 70) {
    return (
      <Badge variant="outline" className="bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border-emerald-500/25 gap-1 font-medium">
        <Sparkles className="w-3 h-3" />
        {normalized}% Match
      </Badge>
    );
  }

  if (normalized >= 30) {
    return (
      <Badge variant="outline" className="bg-primary/10 text-primary border-primary/25 gap-1 font-medium">
        <Sparkles className="w-3 h-3 text-primary/70" />
        {normalized}% Match
      </Badge>
    );
  }

  return (
    <Badge variant="outline" className="bg-amber-500/10 text-amber-600 dark:text-amber-400 border-amber-500/25 gap-1 font-medium">
      <AlertTriangle className="w-3 h-3" />
      Broad Match ({normalized}%)
    </Badge>
  );
}

function GraphMatchBadge({ candidate }: { candidate: CandidateSummaryDTO }) {
  if (!candidate.graphMatches || candidate.graphMatches.length === 0) return null;

  const top = candidate.graphMatches[0];

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/25 bg-sky-500/10 px-2.5 py-0.5 text-xs font-semibold text-sky-700 transition-colors hover:bg-sky-500/15">
          <Network className="h-3.5 w-3.5" />
          Related Skill Match
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-96 max-w-[calc(100vw-2rem)] p-0 shadow-xl border-border" align="start">
        <div className="bg-highlight px-4 py-3 border-b border-border flex items-center gap-2">
          <div className="p-1.5 bg-surface rounded-md border border-border">
            <Network className="h-4 w-4 text-sky-700" />
          </div>
          <h4 className="text-sm font-bold text-heading">Graph match reasoning</h4>
        </div>
        <div className="p-4 space-y-3 bg-surface">
          <div className="text-sm text-text">
            <p className="font-medium">
              Best path: <span className="text-heading">{top.path.join(" -> ")}</span>
            </p>
            <p className="text-xs text-text-muted mt-1">
              Relation: {top.relationType} | Depth: {top.depth} | Score: {(top.contribution * 100).toFixed(1)}
            </p>
          </div>
          {candidate.graphMatches.slice(0, 3).map((match, idx) => (
            <div
              key={`${match.matchedSkill}-${idx}`}
              className="text-xs text-text-muted border-t border-border/70 pt-2"
            >
              <p className="font-medium text-text">
                {match.seedSkill} {"->"} {match.matchedSkill}
              </p>
              <p>path: {match.path.join(" -> ")}</p>
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function MatchHighlight({ text, query }: { text?: string; query?: string }) {
  if (!text) return null;

  const escapedQuery = query?.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = escapedQuery ? text.split(new RegExp(`(${escapedQuery})`, "gi")) : [text];

  return (
    <Popover>
      <PopoverTrigger asChild>
        <button className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary/10 text-primary text-xs font-semibold hover:bg-primary/20 transition-colors mt-3 border border-primary/20">
          <Sparkles className="w-3.5 h-3.5" />
          Why this matched?
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-80 max-w-[calc(100vw-2rem)] p-4 shadow-xl" align="start">
        <div className="space-y-2">
          <h4 className="text-xs font-bold text-text-muted uppercase tracking-wider flex items-center gap-2">
            <Sparkles className="w-3 h-3" /> AI Context Match
          </h4>
          <div className="text-sm text-text leading-relaxed bg-highlight p-3 rounded-md border border-border italic">
            &quot;...
            {parts.map((part, i) =>
              part.toLowerCase() === query?.toLowerCase() ? (
                <span
                  key={i}
                  className="rounded bg-primary/20 px-0.5 font-bold text-heading"
                >
                  {part}
                </span>
              ) : (
                part
              )
            )}
            ...&quot;
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

const CandidateResultsList = memo(function CandidateResultsList({
  candidates,
  query,
  userId,
  rankOffset,
  onSelect,
}: {
  candidates: CandidateSummaryDTO[];
  query: string;
  userId: string;
  rankOffset: number;
  onSelect: (candidate: CandidateSummaryDTO) => void;
}) {
  return (
    <ul role="list" className="space-y-4">
      {candidates.map((c, index) => (
        <li key={c.id}>
          <Card className="border-border/80 bg-surface/95">
            <CardContent className="flex flex-col gap-4 p-4 sm:flex-row sm:items-start sm:justify-between sm:p-5">
              <div className="flex min-w-0 flex-1 items-start gap-3 sm:gap-5">
                <Avatar className="h-12 w-12 shrink-0 border border-border sm:h-14 sm:w-14">
                  <AvatarImage src={c.image || "/avatar.jpg"} alt="" />
                  <AvatarFallback className="bg-primary/10 text-primary font-semibold">
                    {c.name.charAt(0)}
                  </AvatarFallback>
                </Avatar>
                <div className="min-w-0 space-y-1.5 [overflow-wrap:anywhere]">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-lg font-bold text-heading leading-tight">
                      {c.name}
                    </h2>
                    <ConfidenceBadge score={c.matchScore || 0} />
                    <GraphMatchBadge candidate={c} />
                    <AIReasoningBadge reasoning={c.aiReasoning} />
                  </div>

                  <p className="text-sm font-medium text-text">
                    {c.title || "Candidate"}
                  </p>

                  <p className="flex flex-wrap items-center gap-2 text-sm text-text-muted">
                    {c.location && (
                      <>
                        <span>{c.location}</span>
                        <span className="h-1 w-1 rounded-full bg-text-subtle" aria-hidden="true" />
                      </>
                    )}
                    <span>{c.yearsExperience} years exp.</span>
                  </p>

                  <div className="flex flex-wrap gap-2 pt-1">
                    {c.skills.slice(0, 5).map((skill) => (
                      <Badge
                        key={skill}
                        variant="secondary"
                        className="max-w-full whitespace-normal border-transparent bg-highlight font-normal text-text hover:bg-muted"
                      >
                        {skill}
                      </Badge>
                    ))}
                    {c.skills.length > 5 && (
                      <span className="text-xs text-text-muted self-center">
                        +{c.skills.length - 5} more
                      </span>
                    )}
                  </div>

                  {!!c.matchScore && (c.matchScore <= 1 ? c.matchScore * 100 : c.matchScore) < 30 && (
                    <div className="mt-2 text-xs text-amber-600 bg-amber-500/10 p-2 rounded border border-amber-500/20 flex items-start gap-2">
                      <Info className="w-4 h-4 shrink-0 mt-0.5" />
                      <p>
                        We couldn&apos;t find an exact keyword match, so we included candidates with
                        related concepts (Semantic Fallback).
                      </p>
                    </div>
                  )}

                  {c.matchHighlight && (
                    <MatchHighlight text={c.matchHighlight} query={query} />
                  )}
                </div>
              </div>

              <Button
                variant="outline"
                size="sm"
                className="w-full border-primary/25 bg-primary/10 font-medium text-primary hover:border-primary/40 hover:bg-primary/20 hover:text-primary sm:w-auto"
                aria-label={`View profile for ${c.name}`}
                onClick={() => {
                  onSelect(c);
                  trackCandidateClick(userId, { candidateId: c.id, rankPosition: rankOffset + index + 1 });
                }}
              >
                <Eye className="mr-2 h-4 w-4" />
                View Profile
              </Button>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
});

export default function CandidateSearch({ userId }: { userId: string }) {
  const [selectedCandidate, setSelectedCandidate] = useState<CandidateSummaryDTO | null>(null);
  const [search, setSearch] = useState("");
  const [filtersOpened, setFiltersOpened] = useState(false);
  const [request, setRequest] = useState(initialRequest);
  const [response, setResponse] = useState<SearchResponse | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const filtersTrigger = useRef<HTMLButtonElement>(null);
  const resultsRegion = useRef<HTMLElement>(null);
  const pagination = useRef<HTMLElement>(null);
  const paginationRequest = useRef<SearchRequest | null>(null);

  const query = search.trim();
  const isTyping = query !== request.query;
  const isSettled = response?.request === request;
  const isPending = isTyping || !isSettled;
  const searchError = !isPending && response?.kind === "error" ? response.error : null;
  const results = response?.results;
  const { minYears, companyId } = request;

  useEffect(() => {
    if (!isTyping) return;
    const timeout = setTimeout(() => {
      setRequest((previous) => ({ ...previous, query, page: 1 }));
    }, 250);
    return () => clearTimeout(timeout);
  }, [isTyping, query]);

  useEffect(() => {
    if (isTyping || isSettled) return;
    const controller = new AbortController();
    const { page, query, minYears, companyId } = request;

    const load = async () => {
      const startTime = performance.now();

      try {
        const { data, total, graphTelemetry } = await getVisibleCandidates(
          page,
          pageSize,
          query || undefined,
          minYears ?? undefined,
          companyId ?? undefined,
          controller.signal
        );

        if (controller.signal.aborted) return;

        const lastPage = Math.max(1, Math.ceil(total / pageSize));
        if (page > lastPage) {
          setRequest((current) => current === request ? { ...current, page: lastPage } : current);
          return;
        }

        setResponse({ kind: "success", request, results: { request, candidates: data, total } });

        trackSearch(userId, {
          query: query || "*",
          resultsCount: total,
          executionTimeMs: Math.round(performance.now() - startTime),
          graphEnabled: graphTelemetry?.graphEnabled,
          graphLatencyMs: graphTelemetry?.graphLatencyMs,
          graphFallbackUsed: graphTelemetry?.graphFallbackUsed,
          expandedSkillCount: graphTelemetry?.expandedSkillCount,
          graphNewCandidatesFound: graphTelemetry?.graphNewCandidatesFound,
          graphSeedCount: graphTelemetry?.graphSeedCount,
          graphStrictMatchRows: graphTelemetry?.graphStrictMatchRows,
          graphContainsFallbackUsed: graphTelemetry?.graphContainsFallbackUsed,
          graphContainsMatchRows: graphTelemetry?.graphContainsMatchRows,
          blendVariant: graphTelemetry?.blendVariant,
          filters: {
            minYears: minYears ?? undefined,
            location: undefined,
          },
        });
      } catch (error) {
        if (controller.signal.aborted) return;
        const searchError = mapSearchError(error);
        const accessDenied = searchError.status === 401 || searchError.status === 403;
        if (accessDenied) setSelectedCandidate(null);
        setResponse((previous) => ({
          kind: "error",
          request,
          results: accessDenied ? null : previous?.results ?? null,
          error: searchError,
        }));
      }
    };

    void load();

    return () => controller.abort();
  }, [isTyping, isSettled, request, userId]);

  useEffect(() => {
    if (isTyping || paginationRequest.current !== request) {
      paginationRequest.current = null;
      return;
    }
    if (!isSettled) return;
    paginationRequest.current = null;
    const focused = document.activeElement;
    if (!searchError && (focused === document.body || pagination.current?.contains(focused))) {
      resultsRegion.current?.focus();
    }
  }, [isTyping, isSettled, request, searchError]);

  const { data: availableCompanies, loading: companiesLoading, error: companiesError, refresh: retryCompanies } =
    useCachedFetch("search-companies", () => getAllCompanies({ requireSuccess: true }), {
      enabled: filtersOpened || companyId !== null,
    });
  const activeFilterCount = (minYears !== null ? 1 : 0) + (companyId !== null ? 1 : 0);
  const selectedCompanyName = availableCompanies?.find((company) => company.id === companyId)?.name;
  const total = results?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  function changePage(page: number) {
    const next = { ...request, page };
    paginationRequest.current = next;
    setRequest(next);
  }

  function removeFilter(filter: "minYears" | "companyId") {
    setRequest((previous) => ({ ...previous, [filter]: null, query, page: 1 }));
    filtersTrigger.current?.focus();
  }

  function clearSearch() {
    setSearch("");
    setRequest((previous) => ({ ...previous, query: "", page: 1 }));
    searchInput.current?.focus();
  }

  function clearFilters() {
    setRequest({ ...initialRequest, query });
    filtersTrigger.current?.focus();
  }

  function resetSearch() {
    setSearch("");
    setRequest({ ...initialRequest });
    searchInput.current?.focus();
  }

  return (
    <div className="mx-auto max-w-6xl space-y-5 px-4 py-6 sm:px-6">
      <div className="space-y-1.5">
        <h1 className="text-3xl font-bold tracking-tight text-heading">Candidate Search</h1>
        <p className="text-sm text-text-muted">
          Find the best talent using AI-powered search and deep filters.
        </p>
      </div>

      <div className="rounded-2xl border border-border/70 bg-surface/85 p-3 shadow-[0_18px_50px_-40px_var(--shadow)] backdrop-blur-sm sm:p-4">
        <div className="flex flex-wrap items-center gap-3">
          <form
            role="search"
            className="flex min-w-0 flex-1 basis-full items-center gap-2 sm:basis-72"
            onSubmit={(event) => {
              event.preventDefault();
              setRequest((previous) =>
                previous.query === query && previous.page === 1 && !searchError
                  ? previous
                  : { ...previous, query, page: 1 }
              );
            }}
          >
            <div className="relative min-w-0 flex-1">
              <Input
                ref={searchInput}
                aria-label="Search candidates"
                placeholder="Search by role, skills, or specific experience..."
                maxLength={MAX_CANDIDATE_SEARCH_LENGTH}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                className="h-10 border-border/80 bg-background/80 pr-10"
              />
              {search && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Clear search"
                  className="absolute right-1 top-1/2 -translate-y-1/2 text-text-muted"
                  onClick={clearSearch}
                >
                  <X aria-hidden="true" />
                </Button>
              )}
            </div>
            <Button type="submit" className="h-10">Search</Button>
          </form>

          <Popover onOpenChange={(open) => { if (open) setFiltersOpened(true); }}>
            <PopoverTrigger asChild>
              <Button
                ref={filtersTrigger}
                variant="outline"
                aria-label={activeFilterCount ? `Filters, ${activeFilterCount} active` : "Filters"}
                className="relative flex h-10 items-center border-border/80 bg-background/70"
              >
                <Filter className="mr-2 h-4 w-4 text-text-muted" />
                Filters
                {activeFilterCount > 0 && (
                  <Badge
                    variant="secondary"
                    aria-hidden="true"
                    className="absolute -right-2 -top-2 flex h-5 w-5 items-center justify-center rounded-full bg-primary p-0 text-[10px] text-primary-foreground"
                  >
                    {activeFilterCount}
                  </Badge>
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent aria-label="Candidate filters" className="w-72 max-w-[calc(100vw-2rem)] rounded-xl border-border/80 p-2">
              <Accordion type="multiple" className="space-y-2">
                <AccordionItem value="years" className="border-none">
                  <AccordionTrigger className="rounded-md px-3 py-2 hover:bg-highlight hover:no-underline">
                    Experience
                  </AccordionTrigger>
                  <AccordionContent>
                    <Command>
                      <CommandInput aria-label="Filter minimum years of experience" placeholder="Minimum years..." />
                      <CommandList className="max-h-40 overflow-auto">
                        <CommandEmpty>No matching experience filters.</CommandEmpty>
                        {yearsOptions.map((years) => {
                          const selected = years === minYears;
                          return (
                            <CommandItem
                              key={years}
                              aria-description={selected ? "Applied filter" : undefined}
                              onSelect={() => setRequest((previous) => ({
                                ...previous,
                                query,
                                minYears: selected ? null : years,
                                page: 1,
                              }))}
                            >
                              <Check aria-hidden="true" className={selected ? "opacity-100" : "opacity-0"} />
                              {years}+ years
                            </CommandItem>
                          );
                        })}
                      </CommandList>
                    </Command>
                  </AccordionContent>
                </AccordionItem>
                <AccordionItem value="company" className="border-none">
                  <AccordionTrigger className="rounded-md px-3 py-2 hover:bg-highlight hover:no-underline">
                    Company
                  </AccordionTrigger>
                  <AccordionContent>
                    {companiesError && (
                      <div className="flex items-center justify-between gap-2 px-3 py-2">
                        <p role="status" className="text-xs text-text-muted">Could not load companies.</p>
                        <Button type="button" size="sm" variant="outline" disabled={companiesLoading} onClick={retryCompanies}>
                          Retry companies
                        </Button>
                      </div>
                    )}
                    <Command>
                      <CommandInput aria-label="Filter by company" placeholder="Filter by company..." />
                      <CommandList className="max-h-40 overflow-auto">
                        {!companiesError && (
                          <CommandEmpty role="status">
                            {companiesLoading ? "Loading companies…" : "No matching companies."}
                          </CommandEmpty>
                        )}
                        {availableCompanies?.map((company) => {
                          const selected = company.id === companyId;
                          return (
                            <CommandItem
                              key={company.id}
                              aria-description={selected ? "Applied filter" : undefined}
                              onSelect={() => setRequest((previous) => ({
                                ...previous,
                                query,
                                companyId: selected ? null : company.id,
                                page: 1,
                              }))}
                            >
                              <Check aria-hidden="true" className={selected ? "opacity-100" : "opacity-0"} />
                              {company.name}
                            </CommandItem>
                          );
                        })}
                      </CommandList>
                    </Command>
                  </AccordionContent>
                </AccordionItem>
              </Accordion>
            </PopoverContent>
          </Popover>
          <SavedSearchMenu
            criteria={{ query, minYears: minYears ?? 0, companyFilter: companyId ?? "" }}
            onApply={(saved) => {
              setSearch(saved.query);
              setRequest({
                query: saved.query.trim(),
                minYears: saved.minYears || null,
                companyId: saved.companyFilter || null,
                page: 1,
              });
            }}
          />
        </div>
        {activeFilterCount > 0 && (
          <div className="mt-3 flex flex-wrap items-center gap-2" aria-label="Active filters" role="group">
            {minYears !== null && (
              <Badge asChild variant="secondary">
                <button type="button" aria-label="Remove experience filter" onClick={() => removeFilter("minYears")}>
                  {minYears}+ years <X aria-hidden="true" />
                </button>
              </Badge>
            )}
            {companyId && (
              <Badge asChild variant="secondary" className="max-w-full whitespace-normal [overflow-wrap:anywhere]">
                <button type="button" aria-label="Remove company filter" onClick={() => removeFilter("companyId")}>
                  {selectedCompanyName ?? "Company filter"} <X aria-hidden="true" />
                </button>
              </Badge>
            )}
            <Button variant="ghost" size="sm" onClick={clearFilters}>Clear filters</Button>
          </div>
        )}
      </div>

      <div className="space-y-2">
        <div role="status" aria-atomic="true" className="space-y-2">
          {searchError && (
            <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-4 py-3">
              <h2 className="font-semibold text-heading">{searchError.title}</h2>
              <p className="mt-1 text-sm text-text">{searchError.message}</p>
            </div>
          )}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-text-muted">
            {isPending && (
              <span className="inline-flex items-center gap-2">
                <LoadingIndicator aria-hidden="true" />
                Searching candidates…
              </span>
            )}
            {results && (
              <span>
                {(isPending || searchError) && "Previous results · "}
                {total.toLocaleString()} {total === 1 ? "candidate" : "candidates"}
              </span>
            )}
          </p>
        </div>
        {searchError && (
          <Button
            variant="outline"
            onClick={() => {
              setRequest((previous) => ({ ...previous }));
              searchInput.current?.focus();
            }}
          >
            Retry search
          </Button>
        )}
      </div>

      <section ref={resultsRegion} tabIndex={-1} aria-label="Candidate results" aria-busy={isPending} className="scroll-mt-24">
        {!results && isPending && (
          <div className="space-y-4" aria-hidden="true">
            {Array.from({ length: 3 }, (_, index) => (
              <Card key={index} className="border-border/80">
                <CardContent className="flex items-center gap-4 p-4 sm:p-5">
                  <Skeleton className="h-12 w-12 shrink-0 rounded-full" />
                  <div className="flex-1 space-y-2.5">
                    <Skeleton className="h-5 w-2/5" />
                    <Skeleton className="h-4 w-1/3" />
                    <div className="flex gap-2 pt-1">
                      <Skeleton className="h-6 w-12 rounded-md sm:w-16" />
                      <Skeleton className="h-6 w-12 rounded-md sm:w-16" />
                    </div>
                  </div>
                  <Skeleton className="hidden h-9 w-24 rounded-md sm:block" />
                </CardContent>
              </Card>
            ))}
          </div>
        )}
        {results && results.candidates.length > 0 && (
          <CandidateResultsList
            candidates={results.candidates}
            query={results.request.query}
            userId={userId}
            rankOffset={(results.request.page - 1) * pageSize}
            onSelect={setSelectedCandidate}
          />
        )}
        {results && results.candidates.length === 0 && !isPending && !searchError && (
          <div className="rounded-2xl border border-dashed border-border bg-highlight px-4 py-12 text-center">
            <div className="w-12 h-12 bg-surface rounded-full flex items-center justify-center mx-auto mb-3 shadow-sm border border-border">
              <Filter className="w-6 h-6 text-text-subtle" />
            </div>
            <h2 className="text-lg font-medium text-heading">
              No candidates found
            </h2>
            <p className="text-text-muted max-w-sm mx-auto mt-1">
              Try adjusting your search terms or removing some filters to see
              more results.
            </p>
            {(query || activeFilterCount > 0) && (
              <Button variant="link" className="mt-2" onClick={resetSearch}>
                Clear search and filters
              </Button>
            )}
          </div>
        )}
      </section>

      {results && totalPages > 1 && (
        <nav ref={pagination} aria-label="Candidate result pages" className="flex flex-wrap items-center justify-between gap-2 border-t border-border/80 pt-4">
          <Button
            variant="outline"
            size="sm"
            disabled={isPending || !!searchError || results.request.page <= 1}
            onClick={() => changePage(results.request.page - 1)}
          >
            Previous
          </Button>
          <span className="text-sm font-medium text-text-muted">
            Page {results.request.page} of {totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            disabled={isPending || !!searchError || results.request.page >= totalPages}
            onClick={() => changePage(results.request.page + 1)}
          >
            Next
          </Button>
        </nav>
      )}

      {selectedCandidate && (
        <CandidateProfileModal
          candidate={selectedCandidate}
          open={!!selectedCandidate}
          onClose={() => setSelectedCandidate(null)}
        />
      )}
    </div>
  );
}

