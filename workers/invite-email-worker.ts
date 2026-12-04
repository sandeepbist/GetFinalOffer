import { deliverInviteEmail, pendingInviteEmails } from "@/features/contacts/invite-store";
import { resendDelivery } from "@/lib/resend-delivery";

let processing = false;

export async function processInviteEmails() {
  const send = resendDelivery();
  if (processing || !send) return;
  processing = true;
  try {
    for (const invite of await pendingInviteEmails()) {
      await deliverInviteEmail(invite, (email, contactId) => send({
        to: email,
        subject: "You have a new invite on GetFinalOffer",
        text: "A recruiter invited you to connect on GetFinalOffer. Sign in to your candidate dashboard to respond.",
        key: `getoffer-invite/${contactId}`,
      }));
    }
  } finally {
    processing = false;
  }
}
