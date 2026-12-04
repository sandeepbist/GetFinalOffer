import { createHash } from "node:crypto";
import { z } from "zod";

export const recruiterInviteCode = z.string().trim().regex(/^[\w-]{43}$/);

export function hashRecruiterInvite(code: string) {
  return createHash("sha256").update(code).digest("hex");
}

export function matchesOrganisationDomain(email: string, domain: string) {
  return email.slice(email.lastIndexOf("@") + 1).toLowerCase() === domain.trim().toLowerCase();
}
