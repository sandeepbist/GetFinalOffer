import { PasswordResetForm } from "@/features/auth/UI/PasswordResetForm";

export const metadata = {
  title: "Reset password",
  referrer: "no-referrer" as const,
  robots: { index: false, follow: false },
};

export default async function PasswordResetPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[]; error?: string | string[] }>;
}) {
  const { token, error } = await searchParams;

  return (
    <main className="mx-auto max-w-md space-y-4 px-6 py-16">
      <h1 className="text-2xl font-semibold">Reset password</h1>
      {error && <p role="alert">This reset link is invalid or expired. Request a new link below.</p>}
      <PasswordResetForm token={typeof token === "string" && !error ? token : undefined} />
    </main>
  );
}
