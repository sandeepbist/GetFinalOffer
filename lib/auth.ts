import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { twoFactor } from "better-auth/plugins/two-factor";
import { after } from "next/server";
import {
  gfoAccountTable,
  gfoAuthRateLimitTable,
  gfoSessionTable,
  gfoTwoFactorTable,
  gfoVerificationTable,
  gfoUserTable,
} from "@/db/schemas";
import db from "@/db";
import { isAdminEmail } from "@/lib/auth/admin";
import { sendEmail } from "@/lib/email";

// Roles are server-controlled: signup always creates a candidate, and only
// invite redemption can promote to recruiter.
export const USER_ROLES = ["candidate", "recruiter"] as const;
export type UserRole = (typeof USER_ROLES)[number];

export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: {
      user: gfoUserTable,
      session: gfoSessionTable,
      account: gfoAccountTable,
      verification: gfoVerificationTable,
      twoFactor: gfoTwoFactorTable,
      rateLimit: gfoAuthRateLimitTable,
    },
  }),

  baseURL: process.env.BETTER_AUTH_URL,
  // The auth endpoints verify the Origin header against this list; the
  // baseURL origin is always trusted implicitly.
  trustedOrigins: (process.env.BETTER_AUTH_TRUSTED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
  advanced: {
    backgroundTasks: { handler: (task) => after(task) },
  },

  user: {
    additionalFields: {
      role: {
        type: "string",
        required: true,
        defaultValue: "candidate",
        // Server-controlled: the signup body can never set or change it.
        input: false,
      },
    },
  },

  emailAndPassword: {
    enabled: true,
    minPasswordLength: 8,
    requireEmailVerification: false,
    resetPasswordTokenExpiresIn: 30 * 60,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await sendEmail({
        to: user.email,
        subject: "Reset your GetFinalOffer password",
        text: `Use this link within 30 minutes to reset your password.\n\n${url}\n\nIf you did not request a reset, ignore this email.`,
      });
    },
  },

  emailVerification: {
    expiresIn: 30 * 60,
    sendVerificationEmail: async ({ user, url }) => {
      await sendEmail({
        to: user.email,
        subject: "Verify your GetFinalOffer email",
        text: `Use this link within 30 minutes to verify your email address.\n\n${url}`,
      });
    },
  },

  session: {
    additionalFields: {
      reviewerMfaVerified: { type: "boolean", defaultValue: false, input: false },
    },
  },
  verification: { storeIdentifier: "hashed" },

  plugins: [twoFactor({ issuer: "GetFinalOffer" })],
  disabledPaths: [
    "/two-factor/disable",
    "/two-factor/get-totp-uri",
    "/two-factor/generate-backup-codes",
  ],
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/send-verification-email" || ctx.path === "/two-factor/enable") {
        const session = await getSessionFromCtx(ctx);
        if (!session) throw new APIError("UNAUTHORIZED");
        if (ctx.path === "/two-factor/enable" &&
            (!isAdminEmail(session.user.email) ||
             !session.user.emailVerified ||
             ("twoFactorEnabled" in session.user && session.user.twoFactorEnabled))) {
          throw new APIError("FORBIDDEN", { message: "Two-factor setup is unavailable" });
        }
      }
      if (ctx.path.startsWith("/two-factor/") && ctx.body?.trustDevice) {
        throw new APIError("BAD_REQUEST", { message: "Two-factor authentication is required on every sign-in" });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/two-factor/verify-totp" && ctx.path !== "/two-factor/verify-backup-code") return;
      const verifiedSession = ctx.context.newSession;
      if (isAPIError(ctx.context.returned) || !verifiedSession ||
          !isAdminEmail(verifiedSession.user.email)) return;
      await ctx.context.internalAdapter.updateSession(verifiedSession.session.token, {
        reviewerMfaVerified: true,
      });
    }),
  },

  rateLimit: {
    enabled: true,
    storage: "database",
    window: 60,
    max: 100,
    // Tighter buckets on the credential endpoints: brute-force password
    // attempts and signup flooding are the two abuse patterns that matter.
    customRules: {
      "/sign-in/email": { max: Number(process.env.AUTH_SIGN_IN_RATE_LIMIT_MAX) || 10, window: 60 },
      "/sign-up/email": { max: 5, window: 60 },
      "/send-verification-email": { max: 5, window: 300 },
      "/request-password-reset": { max: 5, window: 300 },
    },
  },
});
