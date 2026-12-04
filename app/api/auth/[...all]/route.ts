import { auth } from "@/lib/auth";
import { toNextJsHandler } from "better-auth/next-js";
import { measureWorkflowRequest } from "@/lib/observability/workflow-metrics";

const handlers = toNextJsHandler(auth);
export const { GET } = handlers;

export async function POST(req: Request) {
  if (new URL(req.url).pathname.endsWith("/sign-up/email")) {
    return measureWorkflowRequest("email_signup", () => handlers.POST(req));
  }
  return handlers.POST(req);
}
