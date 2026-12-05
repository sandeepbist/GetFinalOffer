import { useEffect, useState } from "react";
import { getCandidateResume } from "@/features/candidate/candidate-use-cases";
import type { ResumeStatus, ResumeView } from "@/features/candidate/resume-contract";

export function useCandidateResume(userId: string | null) {
  const [snapshot, setSnapshot] = useState<{ userId: string; view: ResumeView } | null>(null);
  const [resumeRevision, setResumeRevision] = useState(0);

  useEffect(() => {
    if (!userId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    let retryDelay = 3000;

    const refresh = async () => {
      try {
        const view = await getCandidateResume(controller.signal);
        if (controller.signal.aborted) return;
        setSnapshot({ userId, view });
        retryDelay = 3000;
        if (view.resume?.status !== "queued" && view.resume?.status !== "processing") return;
      } catch {
        if (controller.signal.aborted) return;
        retryDelay = Math.min(retryDelay * 2, 30_000);
      }
      if (!document.hidden) timer = setTimeout(refresh, retryDelay);
    };

    const refreshOnVisibility = () => setResumeRevision((revision) => revision + 1);
    document.addEventListener("visibilitychange", refreshOnVisibility);
    if (!document.hidden) void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", refreshOnVisibility);
    };
  }, [userId, resumeRevision]);

  function handleResumeChange(resume: ResumeStatus) {
    if (!userId) return;
    setSnapshot((previous) => ({
      userId,
      view: { active: previous?.userId === userId ? previous.view.active : null, resume },
    }));
    setResumeRevision((revision) => revision + 1);
  }

  return { resumeView: snapshot?.userId === userId ? snapshot.view : null, handleResumeChange };
}
