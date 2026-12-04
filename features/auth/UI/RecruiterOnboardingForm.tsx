"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/auth-client";
import { registerRecruiter } from "@/features/recruiter/recruiter-use-cases";

export function RecruiterOnboardingForm({
  email, emailVerified,
}: {
  email: string;
  emailVerified: boolean;
}) {
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPending(true);
    setMessage("");
    try {
      if (!emailVerified) {
        const { error } = await authClient.sendVerificationEmail({
          email, callbackURL: "/recruiter/onboarding",
        });
        setMessage(error?.message ?? "Check your work inbox for a verification link.");
      } else {
        const result = await registerRecruiter({ inviteCode: code });
        if (result.success) window.location.assign("/dashboard");
        else setMessage(result.error ?? "Could not join as a recruiter.");
      }
    } catch {
      setMessage("Request failed. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {emailVerified ? (
        <>
          <p className="text-sm text-text-muted">Use the invite issued for {email}.</p>
          <label htmlFor="recruiter-code" className="block text-sm font-medium">Organisation invite code</label>
          <Input id="recruiter-code" required autoComplete="off" value={code}
            onChange={(event) => setCode(event.target.value)} />
        </>
      ) : (
        <p className="text-sm text-text-muted">
          Verify {email} before using your organisation invite. Sign in with your work account if this address differs from your invite.
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {emailVerified ? "Join organisation" : "Send verification email"}
      </Button>
      <p role="status" className="text-sm">{message}</p>
    </form>
  );
}
