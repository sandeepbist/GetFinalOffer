import { sendPagerDutyAlert } from "@/lib/alerts/pagerduty";
import { getCandidateSearchHealth } from "@/lib/observability/search-health";
import { telemetryRedis } from "@/lib/redis";

export async function checkCandidateSearchHealth(): Promise<void> {
  if (!process.env.PAGERDUTY_ROUTING_KEY) return;
  const health = await getCandidateSearchHealth();
  if (health.failures < 3 || health.failures / health.requests < 0.2) return;
  const claim = await telemetryRedis.set("search:health:alert", "1", "EX", 30 * 60, "NX");
  if (claim !== "OK") return;
  await sendPagerDutyAlert({
    summary: "Candidate search is failing",
    severity: "error",
    source: "getoffer-search",
    customDetails: health,
  });
}
