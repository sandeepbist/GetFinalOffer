import { z } from "zod";

const responseSchema = z.object({ id: z.string().min(1) });

export function resendDelivery() {
  const { RESEND_API_KEY, EMAIL_FROM } = process.env;
  if (!RESEND_API_KEY || !EMAIL_FROM) return null;

  return async ({ to, subject, text, key }: { to: string; subject: string; text: string; key: string }) => {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": key,
      },
      body: JSON.stringify({ from: EMAIL_FROM, to: [to], subject, text }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error("Email provider did not accept the message");
    return responseSchema.parse(await response.json()).id;
  };
}
