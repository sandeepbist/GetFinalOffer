import { processOneSavedSearch } from "@/features/recruiter/saved-searches/delivery";
import { resendDelivery } from "@/lib/resend-delivery";

let running = false;

export async function processSavedSearchDigests() {
  const send = resendDelivery();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.BETTER_AUTH_URL;
  if (running || !send || !appUrl) return;
  const searchPage = new URL("/recruiter/candidates", appUrl).toString();
  running = true;
  try {
    for (let batch = 0; batch < 10; batch += 1) {
      const processed = await processOneSavedSearch((email, key) => send({
        to: email,
        key,
        subject: "New candidates match a saved search",
        text: `New candidates match one of your saved searches. Open Saved searches to review matches or turn off email digests.\n\n${searchPage}`,
      }));
      if (!processed) break;
    }
  } finally {
    running = false;
  }
}
