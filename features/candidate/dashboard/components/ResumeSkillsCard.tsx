"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import api from "@/features/common/api/api-local-adapter";
import type { ExtractedSkill } from "@/workers/ingestion/ingestion-dto";
import type { SkillDTO } from "./SkillMultiSelect";

export function ResumeSkillsCard({ versionId, availableSkills, onCorrected }: {
  versionId: string;
  availableSkills: SkillDTO[];
  onCorrected: () => Promise<void>;
}) {
  const [skills, setSkills] = useState<ExtractedSkill[]>();
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<number>();
  const [refresh, setRefresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void api.get<ExtractedSkill[]>("/candidate/resume/skills", { versionId }, { signal: controller.signal })
      .then((result) => {
        if (controller.signal.aborted) return;
        if (result.ok && result.data) setSkills(result.data);
        else setMessage("Could not load resume skills.");
      }).catch(() => {
        if (!controller.signal.aborted) setMessage("Could not load resume skills.");
      });
    return () => controller.abort();
  }, [versionId, refresh]);

  async function correct(event: FormEvent<HTMLFormElement>, skillName: string) {
    event.preventDefault();
    const replacementSkillId = String(new FormData(event.currentTarget).get("replacement") || "") || null;
    setBusy(true);
    setMessage("");
    try {
      const result = await api.patch("/candidate/resume/skills", { versionId, skillName, replacementSkillId });
      if (!result.ok) throw new Error("Could not update extracted skill");
      setMessage(replacementSkillId ? "Added your correction to your profile skills." : "Removed the extracted skill.");
      setEditing(undefined);
      setRefresh((value) => value + 1);
      await onCorrected();
    } catch {
      setMessage("Could not update extracted skill. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader><CardTitle>Resume skill claims</CardTitle></CardHeader>
      <CardContent className="space-y-3">
        {skills?.length ? (
          <ul className="space-y-3">
            {skills.map((skill, index) => (
              <li key={`${skill.name}-${index}`} className="space-y-2 rounded-md border border-border p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">{skill.name}</p>
                  <p className="text-xs text-text-muted">Extracted from resume · {Math.round(skill.confidence * 100)}% model confidence</p>
                </div>
                {skill.evidence && <p className="text-sm">{skill.evidence}</p>}
                {editing === index ? (
                  <form className="flex flex-wrap items-end gap-2" onSubmit={(event) => void correct(event, skill.name)}>
                    <label className="grid gap-1 text-sm">
                      Correction for {skill.name}
                      <select name="replacement" className="h-9 rounded-md border border-border bg-background px-2">
                        <option value="">Remove claim</option>
                        {availableSkills.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                      </select>
                    </label>
                    <Button type="submit" size="sm" variant="outline" disabled={busy}>Save correction</Button>
                    <Button type="button" size="sm" variant="ghost" disabled={busy}
                      onClick={() => setEditing(undefined)}>Cancel</Button>
                  </form>
                ) : (
                  <Button type="button" size="sm" variant="outline" disabled={busy}
                    onClick={() => setEditing(index)}>
                    Correct {skill.name}
                  </Button>
                )}
              </li>
            ))}
          </ul>
        ) : skills ? <p className="text-sm">No extracted skill claims.</p> : message ? (
          <Button variant="outline" size="sm" onClick={() => {
            setMessage("");
            setRefresh((value) => value + 1);
          }}>Retry loading skills</Button>
        ) : <p className="text-sm">Loading resume skills…</p>}
        <p role="status" className="text-sm">{message}</p>
      </CardContent>
    </Card>
  );
}
