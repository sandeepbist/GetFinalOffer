import "server-only";
import { getCurrentSession } from "@/lib/auth/current-user";
import { isAdminEmail } from "@/lib/auth/admin";

export async function getReviewerAccess() {
  const session = await getCurrentSession();
  if (!session) return { status: "anonymous" } as const;
  if (!isAdminEmail(session.user.email)) return { status: "forbidden" } as const;

  const { user } = session;
  if (user.emailVerified && user.twoFactorEnabled && session.session.reviewerMfaVerified) {
    return { status: "allowed", user } as const;
  }

  return { status: "mfa-required", user } as const;
}
