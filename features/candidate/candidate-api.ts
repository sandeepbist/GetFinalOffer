import { ApiErrors } from "@/features/common/api/response";
import { getCurrentUser } from "@/lib/auth/current-user";

export async function requireCandidate() {
  try {
    const user = await getCurrentUser();
    if (user.role !== "candidate") return { error: ApiErrors.forbidden("Candidate access required") };
    return { userId: user.id };
  } catch {
    return { error: ApiErrors.unauthorized() };
  }
}
