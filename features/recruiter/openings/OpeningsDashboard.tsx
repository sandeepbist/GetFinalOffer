"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import api from "@/features/common/api/api-local-adapter";
import { openingFields, shortlistLabels, shortlistStatus, type ShortlistAction } from "./contracts";
import type { getOpeningShortlist } from "./store";

type Opening = { id: string; title: string; requirements: string };
type Shortlist = Awaited<ReturnType<typeof getOpeningShortlist>>;
const selectClass = "h-9 rounded-md border border-border bg-background px-2 text-sm";

function openingHref(opening: string, candidate?: string) {
  const search = new URLSearchParams({ opening });
  if (candidate) search.set("candidate", candidate);
  return "/recruiter/openings?" + search.toString();
}

export function OpeningsDashboard({ openings, selected, shortlist, candidate }: {
  openings: Opening[];
  selected?: Opening;
  shortlist: Shortlist;
  candidate?: { id: string; name: string };
}) {
  const router = useRouter();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const alreadyShortlisted = shortlist?.entries.some((entry) => entry.id === candidate?.id);

  async function mutate(operation: () => Promise<string | void>) {
    setSaving(true);
    setMessage("");
    try {
      const destination = await operation();
      setMessage("Changes saved.");
      if (destination) window.location.assign(destination);
      else router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not save changes.");
    } finally {
      setSaving(false);
    }
  }

  async function saveOpening(event: FormEvent<HTMLFormElement>, id?: string) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const parsed = openingFields.safeParse({ title: form.get("title"), requirements: form.get("requirements") });
    if (!parsed.success) {
      setMessage("Enter a title and check the requirements length.");
      return;
    }

    await mutate(async () => {
      if (id) {
        const result = await api.put("/recruiter/openings/" + id, parsed.data);
        if (!result.ok) throw new Error("Could not update opening.");
      } else {
        const result = await api.post<{ id: string }>("/recruiter/openings", parsed.data);
        if (!result.ok || !result.data?.id) throw new Error("Could not create opening.");
        formElement.reset();
        return openingHref(result.data.id, candidate?.id);
      }
    });
  }

  function changeEntry(input: ShortlistAction) {
    if (!selected) return;
    void mutate(async () => {
      const response = await api.patch("/recruiter/openings/" + selected.id, input);
      if (!response.ok) throw new Error("Could not update shortlist. Check candidate visibility and team assignment.");
    });
  }

  function updateEntry(event: FormEvent<HTMLFormElement>, candidateId: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const status = shortlistStatus.safeParse(form.get("status"));
    if (!status.success) return;
    changeEntry({ action: "update", candidateId, status: status.data, assigneeId: String(form.get("assignee") || "") || null });
  }

  return (
    <main className="mx-auto max-w-6xl space-y-6 px-6 py-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Job openings</h1>
        <Button asChild variant="outline"><Link href="/recruiter/candidates">Search candidates</Link></Button>
      </div>
      <div className="grid gap-6 md:grid-cols-[16rem_1fr]">
        <aside className="space-y-4">
          <nav aria-label="Job openings">
            <ul className="space-y-1">
              {openings.map((opening) => (
                <li key={opening.id}>
                  <Link href={openingHref(opening.id, candidate?.id)} prefetch={false} aria-current={selected?.id === opening.id ? "page" : undefined}
                    className="block rounded-md p-2 text-sm hover:bg-highlight aria-[current=page]:bg-highlight">
                    {opening.title}
                  </Link>
                </li>
              ))}
            </ul>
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
          </form>
        </aside>
        {selected && shortlist ? (
          <section className="space-y-4">
            <form key={selected.id} className="space-y-3 rounded-lg border border-border p-4" onSubmit={(event) => void saveOpening(event, selected.id)}>
              <label className="block space-y-1 text-sm">
                <span>Opening title</span>
                <Input name="title" required maxLength={120} defaultValue={selected.title} />
              </label>
              <label className="block space-y-1 text-sm">
                <span>Role requirements</span>
                <Textarea name="requirements" maxLength={4000} defaultValue={selected.requirements} />
              </label>
              <Button type="submit" size="sm" variant="outline" disabled={saving}>Save opening</Button>
            </form>
            <h2 className="text-lg font-semibold">Shared shortlist</h2>
            {candidate && alreadyShortlisted && (
              <p className="text-sm text-text-muted">{candidate.name} is already on this shortlist.</p>
            )}
            {candidate && !alreadyShortlisted && (
              <Button size="sm" disabled={saving} onClick={() => changeEntry({ action: "add", candidateId: candidate.id })}>
                Add {candidate.name} to this shortlist
              </Button>
            )}
            {shortlist.entries.length === 0 && <p className="text-sm text-text-muted">No visible candidates on this shortlist.</p>}
            <ul className="space-y-3">
              {shortlist.entries.map((entry) => (
                <li key={entry.id} className="space-y-3 rounded-lg border border-border p-3">
                  <div>
                    <p className="font-semibold">{entry.name}</p>
                    {entry.title && <p className="text-sm text-text-muted">{entry.title}</p>}
                  </div>
                  <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => updateEntry(event, entry.id)}>
                    <label className="grid gap-1 text-sm">
                      Status for {entry.name}
                      <select name="status" className={selectClass} defaultValue={entry.status}>
                        {Object.entries(shortlistLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                      </select>
                    </label>
                    <label className="grid gap-1 text-sm">
                      Assignee for {entry.name}
                      <select name="assignee" className={selectClass} defaultValue={entry.assigneeId ?? ""}>
                        <option value="">Unassigned</option>
                        {shortlist.teammates.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                      </select>
                    </label>
                    <Button type="submit" size="sm" disabled={saving}>Save assignment</Button>
                    <Button type="button" size="sm" disabled={saving} variant="ghost" onClick={() => changeEntry({ action: "remove", candidateId: entry.id })}>
                      Remove {entry.name}
                    </Button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
        ) : <p className="text-sm text-text-muted">Create an opening to start a shortlist.</p>}
      </div>
      <p role="status" className="text-sm">{message}</p>
    </main>
  );
}
