import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getReviewerAccess } from "@/lib/auth/reviewer";
import { AdminShell } from "@/features/admin/dashboard/AdminShell";

export const metadata: Metadata = {
  title: "Admin",
  robots: { index: false, follow: false },
};

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const access = await getReviewerAccess();
  if (access.status === "anonymous") redirect("/auth");
  if (access.status === "mfa-required") redirect("/reviewer-mfa");
  if (access.status === "forbidden") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-section px-6">
        <div className="max-w-md text-center">
          <h1 className="text-xl font-semibold text-heading">
            Admin access required
          </h1>
          <p className="mt-2 text-sm text-text-muted">
            This area is restricted. If you believe you should have access,
            contact the maintainer.
          </p>
        </div>
      </main>
    );
  }

  return <AdminShell>{children}</AdminShell>;
}
