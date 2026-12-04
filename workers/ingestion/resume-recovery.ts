import { ensureResumeIngestionFlow } from "@/lib/queue";
import { syncResumeSearch } from "./Broadcaster";
import { failResumeAttempt, getUnfinishedResumes } from "./resume-publication";

let reconciling = false;

export async function reconcileResumes() {
  if (reconciling) return;
  reconciling = true;
  try {
    for (const attempt of await getUnfinishedResumes()) {
      try {
        if (attempt.status === "ready") {
          await syncResumeSearch(attempt);
        } else {
          const state = await ensureResumeIngestionFlow(attempt);
          if (state === "failed" || state === "completed") await failResumeAttempt(attempt);
        }
      } catch (error) {
        console.error("Resume reconciliation failed", { versionId: attempt.versionId, error });
      }
    }
  } finally {
    reconciling = false;
  }
}
