import { Queue, type ConnectionOptions } from "bullmq";
import { sendPagerDutyAlert } from "@/lib/alerts/pagerduty";
import { broadcasterQueue, INGESTION_QUEUE_A, vectorizerQueue } from "@/lib/queue";
import { redis } from "@/lib/redis";

const extractorQueue = new Queue(INGESTION_QUEUE_A, {
  connection: redis as unknown as ConnectionOptions,
});
const queues = [extractorQueue, vectorizerQueue, broadcasterQueue];
const STALL_MINUTES = 15;

export async function checkResumeQueueAge(): Promise<void> {
  if (!process.env.PAGERDUTY_ROUTING_KEY) return;

  await Promise.all(queues.map(async (queue) => {
    const jobs = await queue.getJobs(["waiting", "active"], 0, 0, true);
    if (jobs.length === 0) return;
    const oldestTimestamp = Math.min(...jobs.map(({ timestamp }) => timestamp));
    const ageMinutes = Math.floor((Date.now() - oldestTimestamp) / 60_000);
    if (ageMinutes < STALL_MINUTES) return;

    const claimed = await redis.set(`ingestion:alert:${queue.name}`, "1", "EX", 30 * 60, "NX");
    if (claimed !== "OK") return;

    await sendPagerDutyAlert({
      summary: "Resume processing queue is stalled",
      severity: "error",
      source: "getoffer-ingestion",
      customDetails: { queue: queue.name, ageMinutes },
    });
  }));
}

export async function closeResumeQueueMonitoring(): Promise<void> {
  await extractorQueue.close();
}
