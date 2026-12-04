import { metrics } from "@sentry/nextjs";

export async function measureWorkflowRequest(
  workflow: "candidate_search" | "email_signup",
  handle: () => Response | Promise<Response>,
): Promise<Response> {
  const started = performance.now();
  let status = 500;
  try {
    const response = await handle();
    status = response.status;
    return response;
  } finally {
    const attributes = { workflow, status };
    metrics.count("getoffer.workflow.requests", 1, { attributes });
    metrics.distribution("getoffer.workflow.latency", performance.now() - started, {
      unit: "millisecond",
      attributes,
    });
  }
}
