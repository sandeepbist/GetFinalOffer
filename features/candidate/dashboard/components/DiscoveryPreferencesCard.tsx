"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import api from "@/features/common/api/api-local-adapter";
import {
  availabilityOptions, discoveryPreferencesSchema, workPreferences, type DiscoveryPreferences,
} from "@/features/candidate/discovery-preferences";

const selectClass = "h-9 w-full rounded-md border border-border bg-background px-3 text-sm";

export function DiscoveryPreferencesCard({ name, title, location }: {
  name: string;
  title: string;
  location: string;
}) {
  const [preferences, setPreferences] = useState<DiscoveryPreferences>();
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    api.get("/candidate/preferences", undefined, { signal: controller.signal }).then((result) => {
      if (controller.signal.aborted) return;
      const parsed = discoveryPreferencesSchema.safeParse(result.data);
      if (result.ok && parsed.success) setPreferences(parsed.data);
      else setMessage("Could not load discovery preferences.");
    }).catch(() => {
      if (!controller.signal.aborted) setMessage("Could not load discovery preferences.");
    });
    return () => controller.abort();
  }, [loadAttempt]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    const parsed = discoveryPreferencesSchema.safeParse({
      discoverable: values.get("discoverable") === "on",
      targetRoles: values.get("targetRoles"),
      workPreference: values.get("workPreference"),
      availability: values.get("availability"),
    });
    if (!parsed.success) {
      setMessage("Check your preferences and try again.");
      return;
    }

    setSaving(true);
    setMessage("");
    try {
      const result = await api.put("/candidate/preferences", parsed.data);
      if (!result.ok) throw new Error("Save failed");
      setPreferences(parsed.data);
      setMessage("Preferences saved.");
    } catch {
      setMessage("Could not save preferences. Try again.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Recruiter discovery</CardTitle>
        <CardDescription>Set your availability and what kind of work you want.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {preferences ? (
          <>
            <form onSubmit={save} className="space-y-4">
              <label className="flex items-center gap-2 text-sm">
                <input name="discoverable" type="checkbox" defaultChecked={preferences.discoverable} />
                Show my profile to eligible recruiters
              </label>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="space-y-1 text-sm">
                  <span>Target roles</span>
                  <Input name="targetRoles" defaultValue={preferences.targetRoles} maxLength={240} />
                </label>
                <label className="space-y-1 text-sm">
                  <span>Work arrangement</span>
                  <select name="workPreference" className={selectClass} defaultValue={preferences.workPreference}>
                    {Object.entries(workPreferences).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
                <label className="space-y-1 text-sm">
                  <span>Availability</span>
                  <select name="availability" className={selectClass} defaultValue={preferences.availability}>
                    {Object.entries(availabilityOptions).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </label>
              </div>
              <Button type="submit" size="sm" disabled={saving}>Save preferences</Button>
            </form>
            <details className="rounded-md border border-border p-3 text-sm">
              <summary className="cursor-pointer font-medium">Preview discovery profile</summary>
              {preferences.discoverable ? (
                <div className="mt-2 space-y-1">
                  <p>{name} · {title} · {location}</p>
                  {preferences.targetRoles && <p>Target roles · {preferences.targetRoles}</p>}
                  <p>{workPreferences[preferences.workPreference]} · {availabilityOptions[preferences.availability]}</p>
                  <p>Email and resume are shared after you accept an invite.</p>
                </div>
              ) : <p className="mt-2">Recruiter discovery is paused.</p>}
            </details>
          </>
        ) : message ? (
          <Button variant="outline" size="sm" onClick={() => {
            setMessage("");
            setLoadAttempt(attempt => attempt + 1);
          }}>Retry loading preferences</Button>
        ) : <p>Loading preferences…</p>}
        <p role="status" className="text-sm">{message}</p>
      </CardContent>
    </Card>
  );
}
