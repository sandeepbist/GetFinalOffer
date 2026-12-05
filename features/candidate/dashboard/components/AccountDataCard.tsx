"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import api from "@/features/common/api/api-local-adapter";
import { authClient } from "@/lib/auth/auth-client";

export function AccountDataCard() {
  const [receipt, setReceipt] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);

  async function deleteAccount(form: FormData) {
    setPending(true);
    setError("");
    try {
      const result = await api.delete<{ receipt: string }>("/candidate/account", {
        password: form.get("password"), confirm: form.get("confirm") === "on",
      });
      if (!result.ok || !result.data?.receipt) {
        setError(typeof result.error === "string" ? result.error : "Could not delete your account.");
        return;
      }
      setReceipt(result.data.receipt);
    } catch {
      setError("Could not delete your account.");
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader><CardTitle>Account data</CardTitle></CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3">
        <Button asChild variant="outline">
          {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- The browser handles the API response as a download. */}
          <a href="/api/candidate/account">Download my data</a>
        </Button>
        <Dialog open={open} onOpenChange={(next) => {
          if (pending || receipt) return;
          setError("");
          setOpen(next);
        }}>
          <DialogTrigger asChild>
            <Button variant="destructive">Delete account</Button>
          </DialogTrigger>
          <DialogContent showCloseButton={!receipt && !pending}
            onEscapeKeyDown={(event) => { if (receipt || pending) event.preventDefault(); }}
            onInteractOutside={(event) => { if (receipt || pending) event.preventDefault(); }}>
            <DialogTitle>{receipt ? "Account deleted" : "Delete your account"}</DialogTitle>
            <DialogDescription>
              {receipt ? "Save this receipt if you need support to confirm cleanup." :
                "This permanently removes your profile and signs you out. File cleanup can take several hours."}
            </DialogDescription>
            {receipt ? (
              <>
                <p role="status" className="break-all font-mono text-sm">{receipt}</p>
                <Button variant="outline" onClick={() => {
                  void authClient.signOut().finally(() => window.location.assign("/auth"));
                }}>Return to sign in</Button>
              </>
            ) : (
              <form onSubmit={(event) => {
                event.preventDefault();
                void deleteAccount(new FormData(event.currentTarget));
              }} className="space-y-3">
                <label className="grid gap-1 text-sm">
                  Current password
                  <Input required name="password" type="password" autoComplete="current-password" />
                </label>
                <label className="flex items-start gap-2 text-sm">
                  <input required name="confirm" type="checkbox" className="mt-1" />
                  I want to permanently delete this account.
                </label>
                <Button type="submit" variant="destructive" disabled={pending}>Permanently delete account</Button>
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
              </form>
            )}
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
