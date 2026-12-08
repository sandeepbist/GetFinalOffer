"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import api from "@/features/common/api/api-local-adapter";
import { openingFields, shortlistLabels, shortlistStatus, type ShortlistAction } from "./contracts";
import type { getOpeningShortlist, Opening } from "./store";

type Candidate = { id: string; name: string };
type Shortlist = NonNullable<Awaited<ReturnType<typeof getOpeningShortlist>>>;
type FeedbackTarget = "create" | "opening" | "shortlist";
type Destination = { href: string; history: "assign" | "replace" };

const selectClass = "h-9 w-full min-w-0 rounded-md border border-border bg-background px-2 text-sm focus-visible:outline-ring disabled:opacity-50";
const stages = Object.entries(shortlistLabels);
const emptyFilters = { query: "", stage: "", assignee: "" };

function openingHref(opening: string, candidate?: string) {
  const search = new URLSearchParams({ opening });
  if (candidate) search.set("candidate", candidate);
  return "/recruiter/openings?" + search.toString();
}

function OpeningLinks({ openings, selectedId, candidateId }: {
  openings: Opening[];
  selectedId?: string;
  candidateId?: string;
}) {
  return (
    <ul className="space-y-1">
      {openings.map((opening) => (
        <li key={opening.id}>
          <Link
            href={openingHref(opening.id, candidateId)}
            prefetch={false}
            aria-current={selectedId === opening.id ? "page" : undefined}
            className="block break-words rounded-md p-2 text-sm hover:bg-highlight focus-visible:outline-ring aria-[current=page]:bg-highlight"
          >
            {opening.title}
          </Link>
        </li>
      ))}
    </ul>
  );
}

function ShortlistPanel({ shortlist, candidate, viewerId, archived, saving, message, changeEntry }: {
  shortlist: Shortlist;
  candidate?: Candidate;
  viewerId: string;
  archived: boolean;
  saving: boolean;
  message?: string;
  changeEntry: (input: ShortlistAction) => void;
}) {
  const [filters, setFilters] = useState(emptyFilters);
  const { entries, teammates } = shortlist;
  const alreadyShortlisted = entries.some((entry) => entry.id === candidate?.id);
  const assigneeOptions = [
    { value: "", label: "All assignees" },
    { value: "mine", label: "Mine" },
    { value: "unassigned", label: "Unassigned" },
    ...teammates.filter(({ id }) => id !== viewerId).map(({ id, name }) => ({ value: "teammate:" + id, label: name })),
  ];
  const assignee = assigneeOptions.some(({ value }) => value === filters.assignee) ? filters.assignee : "";
  const hasFilters = Boolean(filters.query || filters.stage || assignee);
  const query = filters.query.trim().toLowerCase();
  const filteredEntries = entries.filter((entry) => {
    const entryAssignee = entry.assigneeId ? "teammate:" + entry.assigneeId : "unassigned";
    const matchesAssignee = assignee === "mine" ? entry.assigneeId === viewerId : !assignee || assignee === entryAssignee;
    return matchesAssignee &&
      (!filters.stage || filters.stage === entry.status) &&
      (!query || entry.name.toLowerCase().includes(query) || entry.title?.toLowerCase().includes(query));
  });

  function updateEntry(event: FormEvent<HTMLFormElement>, candidateId: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const status = shortlistStatus.safeParse(form.get("status"));
    if (!status.success) return;
    changeEntry({ action: "update", candidateId, status: status.data, assigneeId: String(form.get("assignee") || "") || null });
  }

  return (
    <section className="space-y-4">
      <h2 className="text-lg font-semibold">Shared shortlist</h2>
      {candidate && alreadyShortlisted && (
        <p className="break-words text-sm text-text-muted">{candidate.name} is already on this shortlist.</p>
      )}
      {candidate && !alreadyShortlisted && !archived && (
        <Button
          type="button"
          size="sm"
          className="h-auto min-h-8 max-w-full whitespace-normal py-1 [overflow-wrap:anywhere]"
          disabled={saving}
          onClick={() => changeEntry({ action: "add", candidateId: candidate.id })}
        >
          Add {candidate.name} to this shortlist
        </Button>
      )}
      <p role="status" className="text-sm empty:sr-only">{message}</p>
      <ul aria-label="Shortlist stage counts" className="grid grid-cols-2 gap-2 lg:grid-cols-4">
        {stages.map(([status, label]) => (
          <li key={status} className="flex flex-wrap items-center justify-between gap-x-2 rounded-md border border-border px-3 py-2 text-sm">
            <span className="text-text-muted">{label}</span>
            <span className="font-semibold tabular-nums">{entries.filter((entry) => entry.status === status).length}</span>
          </li>
        ))}
      </ul>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        <label className="grid gap-1 text-sm sm:col-span-2">
          Search shortlist
          <Input
            type="search"
            placeholder="Candidate name or title"
            value={filters.query}
            onChange={(event) => setFilters({ ...filters, query: event.target.value })}
          />
        </label>
        <label className="grid min-w-0 gap-1 text-sm">
          Stage
          <select className={selectClass} value={filters.stage} onChange={(event) => setFilters({ ...filters, stage: event.target.value })}>
            <option value="">All stages</option>
            {stages.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label className="grid min-w-0 gap-1 text-sm">
          Assignee
          <select className={selectClass} value={assignee} onChange={(event) => setFilters({ ...filters, assignee: event.target.value })}>
            {assigneeOptions.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {hasFilters && (
          <Button type="button" size="sm" variant="outline" onClick={() => setFilters(emptyFilters)}>Clear filters</Button>
        )}
        <p role="status" className="text-sm text-text-muted empty:sr-only">
          {hasFilters && `${filteredEntries.length} of ${entries.length} candidates`}
        </p>
      </div>
      {entries.length === 0 && <p className="text-sm text-text-muted">No visible candidates on this shortlist.</p>}
      {entries.length > 0 && filteredEntries.length === 0 && (
        <p className="text-sm text-text-muted">No candidates match your filters.</p>
      )}
      <ul className="space-y-3">
        {filteredEntries.map((entry) => (
          <li key={entry.id} className="space-y-3 rounded-lg border border-border p-3">
            <div className="break-words">
              <p className="font-semibold">{entry.name}</p>
              {entry.title && <p className="text-sm text-text-muted">{entry.title}</p>}
            </div>
            {archived ? (
              <dl className="flex flex-wrap gap-x-6 gap-y-2 break-words text-sm">
                <div className="min-w-0">
                  <dt className="text-text-muted">Status</dt>
                  <dd>{shortlistLabels[entry.status]}</dd>
                </div>
                <div className="min-w-0">
                  <dt className="text-text-muted">Assignee</dt>
                  <dd>{teammates.find(({ id }) => id === entry.assigneeId)?.name ?? "Unassigned"}</dd>
                </div>
              </dl>
            ) : (
              <form onSubmit={(event) => updateEntry(event, entry.id)}>
                <fieldset disabled={saving} className="flex min-w-0 flex-wrap items-end gap-2">
                  <label className="grid min-w-0 flex-1 basis-40 gap-1 break-words text-sm">
                    Status for {entry.name}
                    <select name="status" className={selectClass} defaultValue={entry.status}>
                      {stages.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>
                  <label className="grid min-w-0 flex-1 basis-40 gap-1 break-words text-sm">
                    Assignee for {entry.name}
                    <select name="assignee" className={selectClass} defaultValue={entry.assigneeId ?? ""}>
                      <option value="">Unassigned</option>
                      {teammates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                    </select>
                  </label>
                  <div className="flex max-w-full flex-wrap gap-2">
                    <Button type="submit" size="sm">Save assignment</Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-auto min-h-8 max-w-full whitespace-normal py-1 [overflow-wrap:anywhere]"
                      onClick={() => changeEntry({ action: "remove", candidateId: entry.id })}
                    >
                      Remove {entry.name}
                    </Button>
                  </div>
                </fieldset>
              </form>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function OpeningsDashboard({ openings, selected, shortlist, candidate, viewerId }: {
  openings: Opening[];
  selected?: Opening;
  shortlist: Shortlist | null;
  candidate?: Candidate;
  viewerId: string;
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ target: FeedbackTarget; openingId?: string; message: string }>();
  const archived = Boolean(selected?.archivedAt);
  const activeOpenings = openings.filter((opening) => !opening.archivedAt);
  const archivedOpenings = openings.filter((opening) => opening.archivedAt);
  const selectedFeedback = feedback?.openingId === selected?.id ? feedback : undefined;

  function report(target: FeedbackTarget, message: string) {
    setFeedback({ target, openingId: target === "create" ? undefined : selected?.id, message });
  }

  async function mutate(target: FeedbackTarget, operation: () => Promise<Destination | void>) {
    if (saving) return;
    setSaving(true);
    setFeedback(undefined);
    try {
      const destination = await operation();
      if (destination) {
        window.location[destination.history](destination.href);
        if (destination.history === "assign") setSaving(false);
        return;
      }
      report(target, "Changes saved.");
      router.refresh();
    } catch (error) {
      report(target, error instanceof Error ? error.message : "Could not save changes.");
    }
    setSaving(false);
  }

  async function saveOpening(event: FormEvent<HTMLFormElement>, id?: string) {
    event.preventDefault();
    if (id && archived) return;
    const target = id ? "opening" : "create";
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const parsed = openingFields.safeParse({ title: form.get("title"), requirements: form.get("requirements") });
    if (!parsed.success) {
      report(target, "Enter a title and check the requirements length.");
      return;
    }

    await mutate(target, async () => {
      if (id) {
        const result = await api.put("/recruiter/openings/" + id, parsed.data);
        if (!result.ok) throw new Error("Could not update opening.");
      } else {
        const result = await api.post<{ id: string }>("/recruiter/openings", parsed.data);
        if (!result.ok || !result.data?.id) throw new Error("Could not create opening.");
        formElement.reset();
        return { href: openingHref(result.data.id, candidate?.id), history: "assign" };
      }
    });
  }

  function setArchived() {
    if (!selected) return;
    void mutate("opening", async () => {
      const response = await api.patch("/recruiter/openings/" + selected.id, {
        action: "set-archived",
        archived: !archived,
      }).catch(() => null);
      if (!response?.ok) {
        throw new Error(archived ? "Could not reopen this opening. Try again." : "Could not archive this opening. Try again.");
      }
      return { href: openingHref(selected.id, candidate?.id), history: "replace" };
    });
  }

  function changeEntry(input: ShortlistAction) {
    if (!selected || archived) return;
    void mutate("shortlist", async () => {
      const response = await api.patch("/recruiter/openings/" + selected.id, input);
      if (!response.ok) throw new Error("Could not update shortlist. Check candidate visibility and team assignment.");
    });
  }

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Job openings</h1>
        <Button asChild variant="outline"><Link href="/recruiter/candidates">Search candidates</Link></Button>
      </div>
      <div className="grid gap-6 md:grid-cols-[16rem_minmax(0,1fr)]">
        <aside className="min-w-0 space-y-4">
          <nav aria-label="Job openings" className="space-y-2">
            <h2 className="px-2 text-sm font-semibold">Active openings</h2>
            {activeOpenings.length ? (
              <OpeningLinks openings={activeOpenings} selectedId={selected?.id} candidateId={candidate?.id} />
            ) : <p className="px-2 text-sm text-text-muted">No active openings.</p>}
            {archivedOpenings.length > 0 && (
              <details key={archived ? selected?.id : "collapsed"} open={archived} className="rounded-md border border-border">
                <summary className="cursor-pointer rounded-md px-2 py-2 text-sm font-medium focus-visible:outline-ring">
                  Archived openings <span className="text-text-muted">({archivedOpenings.length})</span>
                </summary>
                <div className="px-1 pb-1">
                  <OpeningLinks openings={archivedOpenings} selectedId={selected?.id} candidateId={candidate?.id} />
                </div>
              </details>
            )}
          </nav>
          <form className="space-y-2 rounded-lg border border-border p-3" onSubmit={(event) => void saveOpening(event)}>
            <h2 className="text-sm font-semibold">New opening</h2>
            <label className="block space-y-1 text-sm">
              <span>Job title</span>
              <Input name="title" required maxLength={120} />
            </label>
            <label className="block space-y-1 text-sm">
              <span>Requirements</span>
              <Textarea name="requirements" maxLength={4000} />
            </label>
            <Button type="submit" size="sm" disabled={saving}>Create opening</Button>
            <p role="status" className="text-sm empty:sr-only">{feedback?.target === "create" && feedback.message}</p>
          </form>
        </aside>
        {selected && shortlist ? (
          <div className="min-w-0 space-y-4">
            <div className="space-y-3 rounded-lg border border-border p-4">
              {archived ? (
                <div className="space-y-3 break-words">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="min-w-0 text-lg font-semibold">{selected.title}</h2>
                    <span className="rounded-md bg-highlight px-2 py-1 text-xs font-medium text-text-muted">Archived</span>
                  </div>
                  <dl className="space-y-1 text-sm">
                    <dt className="text-text-muted">Role requirements</dt>
                    <dd className="whitespace-pre-wrap">{selected.requirements || "No requirements added."}</dd>
                  </dl>
                </div>
              ) : (
                <form key={selected.id} onSubmit={(event) => void saveOpening(event, selected.id)}>
                  <fieldset disabled={saving} className="min-w-0 space-y-3">
                    <label className="block space-y-1 text-sm">
                      <span>Opening title</span>
                      <Input name="title" required maxLength={120} defaultValue={selected.title} />
                    </label>
                    <label className="block space-y-1 text-sm">
                      <span>Role requirements</span>
                      <Textarea name="requirements" maxLength={4000} defaultValue={selected.requirements} />
                    </label>
                    <Button type="submit" size="sm" variant="outline">Save opening</Button>
                  </fieldset>
                </form>
              )}
              <Button type="button" size="sm" variant="outline" disabled={saving} onClick={setArchived}>
                {archived ? "Reopen opening" : "Archive opening"}
              </Button>
              <p role="status" className="text-sm empty:sr-only">{selectedFeedback?.target === "opening" && selectedFeedback.message}</p>
            </div>
            <ShortlistPanel
              key={selected.id}
              shortlist={shortlist}
              candidate={candidate}
              viewerId={viewerId}
              archived={archived}
              saving={saving}
              message={selectedFeedback?.target === "shortlist" ? selectedFeedback.message : undefined}
              changeEntry={changeEntry}
            />
          </div>
        ) : (
          <p className="text-sm text-text-muted">
            {archivedOpenings.length ? "Select an archived opening to view its shortlist or create a new opening." : "Create an opening to start a shortlist."}
          </p>
        )}
      </div>
    </main>
  );
}
