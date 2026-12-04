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

    const refresh = async () => {
      try {
        const view = await getCandidateResume(controller.signal);
        if (controller.signal.aborted) return;
        setSnapshot({ userId, view });
        if (view.resume?.status !== "queued" && view.resume?.status !== "processing") return;
      } catch {
        if (controller.signal.aborted) return;
      }
      timer = setTimeout(refresh, 3000);
    };

    const refreshOnFocus = () => setResumeRevision((revision) => revision + 1);
    window.addEventListener("focus", refreshOnFocus);
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
      window.removeEventListener("focus", refreshOnFocus);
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
