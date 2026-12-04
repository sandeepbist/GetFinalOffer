"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import api from "@/features/common/api/api-local-adapter";
import type { SavedSearch, SavedSearchCriteria } from "./contracts";

const endpoint = "/recruiter/saved-searches";

export function SavedSearchMenu({ criteria, onApply }: {
  criteria: SavedSearchCriteria;
  onApply: (criteria: SavedSearchCriteria) => void;
}) {
  const [open, setOpen] = useState(false);
  const [searches, setSearches] = useState<SavedSearch[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    async function load() {
      setLoading(true);
      try {
        const response = await api.get<SavedSearch[]>(endpoint, undefined, { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (!response.ok || !response.data) throw new Error("Could not load saved searches.");
        setSearches(response.data);
      } catch {
        if (!controller.signal.aborted) setNotice("Could not load saved searches.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [open]);

  async function mutate(action: () => Promise<void>, message: string) {
    setSaving(true);
    setNotice("");
    try {
      await action();
      setNotice(message);
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update saved searches.");
    } finally {
      setSaving(false);
    }
  }

  function saveCurrent() {
    void mutate(async () => {
      const response = await api.post<SavedSearch>(endpoint, criteria);
      const saved = response.data;
      if (!response.ok || !saved) throw new Error(
        typeof response.error === "string" ? response.error : "Could not save this search.");
      setSearches((previous) => [saved, ...previous.filter(({ id }) => id !== saved.id)]);
    }, "Search saved.");
  }

  function setDigest(search: SavedSearch, enabled: boolean) {
    void mutate(async () => {
      const response = await api.patch<SavedSearch>(endpoint, { id: search.id, enabled });
      const saved = response.data;
      if (!response.ok || !saved) throw new Error(
        typeof response.error === "string" ? response.error : "Could not update email digests.");
      setSearches((previous) => previous.map((entry) => entry.id === saved.id ? saved : entry));
    }, enabled ? "Email digests enabled." : "Email digests disabled.");
  }

  function remove(search: SavedSearch) {
    void mutate(async () => {
      const response = await api.delete(`${endpoint}?id=${encodeURIComponent(search.id)}`);
      if (!response.ok) throw new Error("Could not remove saved search.");
      setSearches((previous) => previous.filter(({ id }) => id !== search.id));
    }, "Saved search removed.");
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button variant="outline">Saved searches</Button></PopoverTrigger>
      <PopoverContent aria-label="Saved searches" className="w-80 max-w-[calc(100vw-2rem)] space-y-3">
        <Button size="sm" disabled={loading || saving} onClick={saveCurrent}>Save current search</Button>
        <p className="text-xs text-text-muted">Optional daily digests use keywords and your saved filters.</p>
        {loading ? <p className="text-sm">Loading saved searches…</p> : (
          <ul className="max-h-72 space-y-2 overflow-y-auto">
            {searches.map((search) => (
              <li key={search.id} className="space-y-2 rounded border border-border p-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button variant="link" size="sm" className="h-auto max-w-full whitespace-normal px-0 text-left"
                    onClick={() => { onApply(search); setOpen(false); }}>
                    {search.query || "All candidates"}{search.minYears ? ` · ${search.minYears}+ years` : ""}
                    {search.companyFilter && " · Company filter"}
                  </Button>
                  <Button variant="ghost" size="sm" disabled={saving} onClick={() => remove(search)}
                    aria-label={`Remove saved search ${search.query || "All candidates"}`}>Remove</Button>
                </div>
                <label className="flex items-center gap-2 text-xs">
                  <input type="checkbox" checked={search.emailDigest} disabled={saving}
                    onChange={(event) => setDigest(search, event.target.checked)} />
                  Email digest for {search.query || "all candidates"}
                </label>
              </li>
            ))}
          </ul>
        )}
        <p role="status" className="text-sm">{notice}</p>
      </PopoverContent>
    </Popover>
  );
}
