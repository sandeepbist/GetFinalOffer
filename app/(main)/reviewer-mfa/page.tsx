import { redirect } from "next/navigation";
import { getReviewerAccess } from "@/lib/auth/reviewer";
import { ReviewerMfaSetup } from "@/features/auth/UI/ReviewerMfaSetup";

export default async function ReviewerMfaPage() {
  const access = await getReviewerAccess();
  if (access.status === "anonymous") redirect("/auth");
  if (access.status === "forbidden") redirect("/dashboard");
  if (access.status === "allowed") redirect("/admin");

  return (
    <main className="mx-auto max-w-md space-y-4 px-6 py-16">
      <h1 className="text-2xl font-semibold">Set up reviewer MFA</h1>
      <ReviewerMfaSetup
        email={access.user.email}
        emailVerified={access.user.emailVerified}
        enabled={access.user.twoFactorEnabled === true}
      />
    </main>
  );
}
