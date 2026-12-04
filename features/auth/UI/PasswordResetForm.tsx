"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { authClient } from "@/lib/auth/auth-client";

export function PasswordResetForm({ token }: { token?: string }) {
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [complete, setComplete] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("value"));
    setPending(true);
    setMessage("");
    try {
      const { error } = token
        ? await authClient.resetPassword({ token, newPassword: value })
        : await authClient.requestPasswordReset({
          email: value, redirectTo: "/auth/reset-password",
        });
      if (error) {
        setMessage(error.message ?? "Request failed. Try again.");
      } else if (token) {
        window.history.replaceState(null, "", "/auth/reset-password");
        setMessage("Password changed. Sign in with your new password.");
        setComplete(true);
      } else {
        setMessage("If an account exists for that email, you’ll receive a reset link.");
      }
    } catch {
      setMessage("Request failed. Try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {!complete && (
        <form onSubmit={submit} className="space-y-4" key={token ?? "request"}>
          <label htmlFor="reset-value" className="block text-sm font-medium">
            {token ? "New password" : "Email"}
          </label>
          <Input id="reset-value" name="value" required
            type={token ? "password" : "email"}
            autoComplete={token ? "new-password" : "email"}
            minLength={token ? 8 : undefined} maxLength={token ? 128 : undefined} />
          <Button type="submit" disabled={pending}>
            {token ? "Change password" : "Send reset link"}
          </Button>
        </form>
      )}
      <p role="status" className="text-sm">{message}</p>
      {token && !complete && (
        <Link className="block text-sm text-primary underline" href="/auth/reset-password">
          Request a new reset link
        </Link>
      )}
      <Link className="block text-sm text-primary underline" href="/auth">Back to sign in</Link>
    </>
  );
}
