import "server-only";

/** Check the operator-managed email allowlist. getReviewerAccess enforces MFA. */
export function isAdminEmail(email: string): boolean {
  const raw = process.env.ADMIN_EMAILS;
  if (!raw) return false;

  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;

  return raw
    .split(/[\s,]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .includes(normalized);
}
