import { redirect } from "next/navigation";
import { AuthForm } from "@/features/auth/UI/AuthForm";
import { getCurrentSession } from "@/lib/auth/current-user";
import { DEFAULT_LOGIN_REDIRECT } from "@/routes";

export default async function AuthPage() {
  if (await getCurrentSession()) redirect(DEFAULT_LOGIN_REDIRECT);
  return <AuthForm />;
}
