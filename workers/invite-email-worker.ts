import { z } from "zod";
import { deliverInviteEmail, pendingInviteEmails } from "@/features/contacts/invite-store";

const responseSchema = z.object({ id: z.string().min(1) });
let processing = false;

export async function processInviteEmails() {
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  if (processing || !RESEND_API_KEY || !EMAIL_FROM) return;
  processing = true;
  try {
    for (const invite of await pendingInviteEmails()) {
      await deliverInviteEmail(invite, async (email, contactId) => {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${RESEND_API_KEY}`,
            "Content-Type": "application/json",
            "Idempotency-Key": `getoffer-invite/${contactId}`,
          },
          body: JSON.stringify({
            from: EMAIL_FROM,
            to: [email],
            subject: "You have a new invite on GetFinalOffer",
            text: "A recruiter invited you to connect on GetFinalOffer. Sign in to your candidate dashboard to respond.",
          }),
          signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error("Email provider did not accept the invite");
        return responseSchema.parse(await response.json()).id;
      });
    }
  } finally {
    processing = false;
  }
}
