"use client";

import { useState, type ChangeEvent } from "react";
import { FileText, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { updateCandidateResume, uploadCandidateResume } from "@/features/candidate/candidate-use-cases";
import { MAX_RESUME_MB, type ResumeStatus, type ResumeView } from "@/features/candidate/resume-contract";

const statusLabels = {
  queued: "Queued for processing",
  processing: "Processing resume",
  ready: "Resume ready",
  failed: "Resume processing failed",
};

export function ResumeUploadCard({
  view, onChanged, locked = false,
}: {
  view: ResumeView | null;
  onChanged: (status: ResumeStatus) => void;
  locked?: boolean;
}) {
  const [busy, setBusy] = useState(false);
  const [unconfirmedId, setUnconfirmedId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const { active, resume } = view ?? {};

  async function run(operation: () => Promise<void>) {
    setBusy(true);
    setError("");
    try {
      await operation();
    } catch (error) {
      setError(error instanceof Error ? error.message : "Could not update resume");
    } finally {
      setBusy(false);
    }
  }

  async function confirm(id: string) {
    onChanged(await updateCandidateResume("complete", id));
    setUnconfirmedId(null);
  }

  function chooseFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;
    void run(async () => {
      const id = await uploadCandidateResume(file);
      setUnconfirmedId(id);
      await confirm(id);
    });
  }

  return (
    <>
      <div role="status" className="text-left text-xs text-text-muted">
        {!view && !locked && "Loading resume status…"}
        {resume && (
          <p className="break-words">
            <span className="font-semibold text-heading">{resume.fileName}</span>
            {" · "}{statusLabels[resume.status]}
          </p>
        )}
        {active && resume && resume.status !== "ready" && (
          <p>Your current resume stays active until the replacement is ready.</p>
        )}
      </div>
      {active?.url && (
        <a className="break-words text-left text-xs font-medium text-primary hover:underline" href={active.url} target="_blank" rel="noreferrer">
          View current resume{active.fileName && resume?.status !== "ready" ? ` (${active.fileName})` : ""}
        </a>
      )}
      {active && !active.url && <p className="text-left text-xs text-text-muted">Resume link unavailable.</p>}
      {!locked && resume?.status === "failed" && (
        <Button variant="outline" size="sm" disabled={busy}
          onClick={() => void run(async () => onChanged(await updateCandidateResume("retry", resume.id)))}>
          Retry processing
        </Button>
      )}
      {error && <p role="alert" className="text-left text-xs text-destructive">{error}</p>}
      {locked ? (
        <>
          <Button variant="outline" size="sm" disabled className="w-full gap-2">
            <Lock size={14} />
            Upload Resume
          </Button>
          <p className="text-left text-xs text-text-muted">Add your title and location to upload a resume.</p>
        </>
      ) : (
        <Dialog>
          <DialogTrigger asChild>
            <Button variant={active ? "outline" : "default"} size="sm" className="w-full gap-2">
              <FileText size={14} />
              {active ? "Update Resume" : "Upload Resume"}
            </Button>
          </DialogTrigger>
          <DialogContent className="w-full max-w-md">
            <DialogTitle>{active ? "Update resume" : "Upload resume"}</DialogTitle>
            <DialogDescription>Choose a PDF up to {MAX_RESUME_MB} MB.</DialogDescription>
            <input type="file" accept="application/pdf,.pdf" aria-label="Choose resume PDF"
              disabled={busy} onChange={chooseFile} className="w-full rounded-md border border-border p-2 text-sm focus-visible:ring-2 focus-visible:ring-ring" />
            <p role="status" className={busy || resume ? "break-words text-sm text-text-muted" : "sr-only"}>
              {busy ? "Uploading resume…" : resume && statusLabels[resume.status]}
            </p>
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            {unconfirmedId && !busy && (
              <Button onClick={() => void run(() => confirm(unconfirmedId))}>Confirm upload</Button>
            )}
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
