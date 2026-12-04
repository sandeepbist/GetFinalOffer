"use client";

import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth/auth-client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

type Enrollment = { key: string; backupCodes: string[] };

export function ReviewerMfaSetup({ email, emailVerified, enabled }: {
  email: string;
  emailVerified: boolean;
  enabled: boolean;
}) {
  const [enrollment, setEnrollment] = useState<Enrollment>();
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("value"));
    setPending(true);
    setMessage("");
    try {
      if (!emailVerified) {
        const { error } = await authClient.sendVerificationEmail({ email, callbackURL: "/reviewer-mfa" });
        setMessage(error?.message ?? "Check your inbox for a verification link.");
      } else if (enabled) {
        const { error } = await authClient.signOut();
        if (error) setMessage(error.message ?? "Could not sign out.");
        else window.location.assign("/auth");
      } else if (!enrollment) {
        const { data, error } = await authClient.twoFactor.enable({ password: value, method: "totp" });
        if (data?.method === "totp" && data.totpURI && data.backupCodes) {
          const key = new URL(data.totpURI).searchParams.get("secret");
          if (!key) throw new Error("Missing setup key");
          setEnrollment({ key, backupCodes: data.backupCodes });
        } else {
          setMessage(error?.message ?? "Could not start setup.");
        }
      } else {
        const { error } = await authClient.twoFactor.verifyTotp({ code: value });
        if (error) setMessage(error.message ?? "Could not verify code.");
        else window.location.assign("/admin");
      }
    } catch {
      setMessage("Request failed. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      {!emailVerified ? (
        <p>Verify {email} before setting up your authenticator.</p>
      ) : enabled ? (
        <p>Sign out, then sign in with your authenticator or a recovery code.</p>
      ) : enrollment ? (
        <>
          <p>Add this setup key to your authenticator app, then enter the current six-digit code.</p>
          <code className="block break-all">{enrollment.key}</code>
          <p>Save these one-time recovery codes somewhere safe before continuing.</p>
          <ul className="grid grid-cols-2 gap-1 font-mono text-sm">
            {enrollment.backupCodes.map((code) => <li key={code}>{code}</li>)}
          </ul>
          <label htmlFor="reviewer-code" className="block text-sm font-medium">Authenticator code</label>
          <Input id="reviewer-code" name="value" required autoComplete="one-time-code"
            inputMode="numeric" pattern="[0-9]{6}" />
        </>
      ) : (
        <>
          <p>Use an authenticator app to protect your reviewer account.</p>
          <label htmlFor="reviewer-password" className="block text-sm font-medium">Current password</label>
          <Input id="reviewer-password" name="value" type="password" required
            autoComplete="current-password" />
        </>
      )}
      <Button type="submit" disabled={pending}>
        {!emailVerified ? "Send verification email" : enabled ? "Sign out" : enrollment ? "Verify and continue" : "Get setup key"}
      </Button>
      <p role="status" className="text-sm">{message}</p>
    </form>
  );
}
