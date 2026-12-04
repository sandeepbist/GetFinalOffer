import { redirect } from "next/navigation";
import { getCurrentSession } from "@/lib/auth/current-user";
import { RecruiterOnboardingForm } from "@/features/auth/UI/RecruiterOnboardingForm";

export default async function RecruiterOnboardingPage() {
  const session = await getCurrentSession();
  if (!session) redirect("/auth");
  const { user } = session;

  return (
    <main className="mx-auto max-w-md space-y-4 px-6 py-16">
      <h1 className="text-2xl font-semibold">Join as a recruiter</h1>
      <RecruiterOnboardingForm email={user.email} emailVerified={user.emailVerified} />
    </main>
  );
}
