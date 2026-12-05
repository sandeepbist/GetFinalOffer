import { redirect } from "next/navigation";
import Link from "next/link";
import CandidateDashboard from "@/features/candidate/dashboard/CandidateDashboard";
import RecruiterDashboard from "@/features/recruiter/dashboard/RecruiterDashboard";
import { getCurrentSession } from "@/lib/auth/current-user";
import type { TUserAuth } from "@/lib/auth/auth-types";

export default async function DashboardPage() {
  const session = await getCurrentSession();

  if (!session?.user) {
    redirect("/auth");
  }

  const user = session.user as TUserAuth;

  return user.role === "candidate" ? (
    <>
      <div className="mx-auto max-w-7xl px-6 pt-4 text-right">
        <Link className="text-sm text-primary underline" href="/recruiter/onboarding">
          Join as a recruiter
        </Link>
      </div>
      <CandidateDashboard key={user.id} user={user} />
    </>
  ) : (
    <RecruiterDashboard key={user.id} user={user} />
  );
}
