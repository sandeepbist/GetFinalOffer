import type { Metadata } from "next";
import { ReviewerMfaChallenge } from "@/features/auth/UI/ReviewerMfaChallenge";

export const metadata: Metadata = {
  title: "Two-factor authentication",
  robots: { index: false, follow: false },
};

export default function ReviewerMfaChallengePage() {
  return (
    <main className="mx-auto max-w-md space-y-4 px-6 py-16">
      <h1 className="text-2xl font-semibold">Two-factor authentication</h1>
      <ReviewerMfaChallenge />
    </main>
  );
}
