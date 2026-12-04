"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/auth-client";

export function ReviewerMfaChallenge() {
  const [recovery, setRecovery] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const code = String(new FormData(event.currentTarget).get("code")).trim();
    setPending(true);
    setMessage("");
    try {
      const { error } = recovery
        ? await authClient.twoFactor.verifyBackupCode({ code })
        : await authClient.twoFactor.verifyTotp({ code });
      if (error) setMessage(error.message ?? "Could not verify code.");
      else window.location.assign("/admin");
    } catch {
      setMessage("Request failed. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <label htmlFor="mfa-code" className="block text-sm font-medium">
        {recovery ? "Recovery code" : "Authenticator code"}
      </label>
      <Input id="mfa-code" key={String(recovery)} name="code" required
        autoComplete="one-time-code" inputMode={recovery ? "text" : "numeric"}
        pattern={recovery ? undefined : "[0-9]{6}"} />
      <Button type="submit" disabled={pending}>Verify and sign in</Button>
      <Button type="button" variant="link" disabled={pending} onClick={() => {
        setMessage("");
        setRecovery(!recovery);
      }}>
        {recovery ? "Use authenticator code" : "Use a recovery code"}
      </Button>
      <p role="status" className="text-sm">{message}</p>
      <Link className="text-sm text-primary underline" href="/auth">Back to sign in</Link>
    </form>
  );
}
