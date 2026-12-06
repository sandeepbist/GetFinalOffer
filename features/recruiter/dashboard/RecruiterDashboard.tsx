"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Card,
  CardHeader,
  CardTitle,
  CardContent,
  CardDescription,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ArrowRight, CalendarDays, Search, Users } from "lucide-react";
import type { TUserAuth } from "@/lib/auth/auth-types";
import { getRecruiterOutreachPage } from "@/features/contacts/contact-use-cases";
import { RECRUITER_OUTREACH_PAGE_SIZE, type RecruiterOutreachPageDTO } from "@/features/contacts/contact-dto";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
type OutreachSummary = Omit<RecruiterOutreachPageDTO, "contacts">;
type OutreachState =
  | { kind: "loading" | "error"; page: number; summary?: OutreachSummary }
  | { kind: "ready"; page: number; summary: OutreachSummary; contacts: RecruiterOutreachPageDTO["contacts"] };
const initialOutreach: OutreachState = { kind: "loading", page: 1 };

function countOutreachPages(total: number) {
  return Math.max(1, Math.ceil(total / RECRUITER_OUTREACH_PAGE_SIZE));
}

const statusBadges = {
  accepted: { label: "Accepted", className: "border-emerald-500/25 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400" },
  rejected: { label: "Declined", className: "border-destructive/30 bg-destructive/10 text-destructive" },
  pending: { label: "Pending", className: "border-border/80 bg-highlight text-text-muted" },
};

const emailLabels = {
  queued: "Email queued",
  accepted: "Email accepted by provider",
  failed: "Email failed",
  cancelled: "Email cancelled",
};

export default function RecruiterDashboard({ user }: { user: TUserAuth }) {
  const [outreach, setOutreach] = useState<OutreachState>(initialOutreach);
  const { page, kind, summary } = outreach;
  const outreachHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (kind !== "loading") return;

    const controller = new AbortController();
    getRecruiterOutreachPage({ page, signal: controller.signal })
      .then(({ contacts, total, counts }) => {
        if (controller.signal.aborted) return;
        const lastPage = countOutreachPages(total);
        const nextSummary = { total, counts };
        if (page > lastPage) {
          setOutreach({ kind: "loading", page: lastPage, summary: nextSummary });
          return;
        }
        setOutreach({ kind: "ready", page, summary: nextSummary, contacts });
      })
      .catch(() => {
        if (!controller.signal.aborted) setOutreach({ kind: "error", page, summary });
      });
    return () => controller.abort();
  }, [kind, page, summary]);

  const total = summary?.total ?? 0;
  const pageCount = countOutreachPages(total);
  const contacts = outreach.kind === "ready" ? outreach.contacts : [];
  const first = (page - 1) * RECRUITER_OUTREACH_PAGE_SIZE + 1;
  const last = first + contacts.length - 1;
  const range = first === last ? String(first) : `${first}–${last}`;
  const metrics = [
    { label: "Outreach", value: summary?.total },
    { label: "Accepted", value: summary?.counts.accepted },
    { label: "Pending", value: summary?.counts.pending },
    { label: "Declined", value: summary?.counts.rejected },
  ];

  function showPage(next: number) {
    setOutreach({ kind: "loading", page: next, summary });
    outreachHeading.current?.focus();
  }

  return (
    <main className="min-h-screen bg-section px-4 py-6 sm:px-6 sm:py-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="min-w-0 break-words text-2xl font-bold tracking-tight text-heading sm:text-3xl">
            Welcome back, {user.name}
          </h1>
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/recruiter/candidates">
                <Search aria-hidden="true" />
                Open Candidate Search
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/recruiter/openings">Job openings</Link>
            </Button>
          </div>
        </div>

        <section aria-label="Outreach summary">
          <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-4">
            {metrics.map(({ label, value }) => (
              <div key={label} className="rounded-xl border border-border/80 bg-surface px-3 py-2.5 sm:p-4">
                <dt className="text-sm text-text-muted">{label}</dt>
                <dd className="mt-1 text-2xl font-semibold tabular-nums text-heading">
                  {value?.toLocaleString() ?? <span aria-label="Unavailable">—</span>}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <Card className="gap-4 border-border/80 bg-surface transition-none hover:translate-y-0 hover:shadow-[0_2px_14px_-10px_var(--shadow)]">
          <CardHeader className="gap-1.5 border-b border-border/70 px-4 pb-4 sm:px-6">
            <CardTitle>
              <h2 ref={outreachHeading} tabIndex={-1} className="flex scroll-mt-20 items-center gap-2 text-heading">
                <Users className="h-5 w-5 text-primary" aria-hidden="true" />
                Recent Outreach
              </h2>
            </CardTitle>
            <CardDescription>Invites you sent and their current status.</CardDescription>
          </CardHeader>
          <CardContent className="px-4 sm:px-6">
            <div role="status" className="text-sm text-text-muted">
              {kind === "loading" && "Loading outreach…"}
              {kind === "error" && "Could not load outreach."}
              {contacts.length > 0 && (
                <p className="mb-3">Showing {range} of {total.toLocaleString()} invites</p>
              )}
            </div>
            {kind === "error" && (
              <Button variant="outline" size="sm" className="my-3" onClick={() => showPage(page)}>
                Retry outreach
              </Button>
            )}
            {kind === "ready" && total === 0 && (
              <p className="rounded-xl border border-dashed border-border/80 bg-highlight/60 p-5 text-sm text-text-muted">
                No outreach yet. Open Candidate Search to send your first invite.
              </p>
            )}
            {contacts.length > 0 && (
              <ul role="list" className="space-y-2.5">
                {contacts.map((contact) => {
                  const status = statusBadges[contact.status];
                  return (
                    <li key={contact.id} className="flex flex-col gap-2 rounded-xl border border-border/80 bg-highlight/65 px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0 [overflow-wrap:anywhere]">
                        <p className="text-sm font-semibold text-heading">{contact.candidateName}</p>
                        <p className="text-xs text-text-muted">{contact.candidateTitle}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-text-muted">
                        <time dateTime={contact.contactedAt} className="inline-flex items-center gap-1.5">
                          <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />
                          {dateFormat.format(new Date(contact.contactedAt))}
                        </time>
                        <Badge variant="outline" className={status.className}>{status.label}</Badge>
                        {contact.emailState && <span>{emailLabels[contact.emailState]}</span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {pageCount > 1 && (
              <nav aria-label="Outreach pages" className="mt-4 flex flex-wrap items-center justify-between gap-2">
                <Button variant="outline" size="sm" disabled={kind === "loading" || page <= 1} onClick={() => showPage(page - 1)}>
                  Previous
                </Button>
                <span className="text-sm text-text-muted">Page {page} of {pageCount}</span>
                <Button variant="outline" size="sm" disabled={kind === "loading" || page >= pageCount} onClick={() => showPage(page + 1)}>
                  Next
                </Button>
              </nav>
            )}
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
