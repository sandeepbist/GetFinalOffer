import { z } from "zod";
import { requireCandidate } from "@/features/candidate/candidate-api";
import { getCandidateExport, requestCandidateDeletion } from "@/features/candidate/account-data";
import { ApiErrors, successResponse } from "@/features/common/api/response";
import { auth } from "@/lib/auth";
import { supabase } from "@/lib/supabase";

const confirmDeletion = z.object({ password: z.string().min(1).max(128), confirm: z.literal(true) }).strict();
const privateHeaders = { "Cache-Control": "private, no-store" };

async function exportLinks(bucket: "Resume" | "Verifications", rows: { path: string; name: string }[]) {
  const exports: { fileName: string; url: string | null }[] = [];
  for (let index = 0; index < rows.length; index += 50) {
    const batch = rows.slice(index, index + 50);
    const { data, error } = await supabase.storage.from(bucket)
      .createSignedUrls(batch.map(({ path }) => path), 600, { download: true });
    if (error) throw new Error("Could not prepare file downloads");
    const urls = new Map(data.map((row) => [row.path, row.signedUrl]));
    exports.push(...batch.map(({ path, name }) => ({ fileName: name, url: urls.get(path) ?? null })));
  }
  return exports;
}

export async function GET() {
  const { userId, error } = await requireCandidate();
  if (error) return error;
  const record = await getCandidateExport(userId);
  if (!record) return ApiErrors.notFound("Candidate account");

  const { files, resumeFiles, ...data } = record;
  try {
    const [verificationFiles, resumes] = await Promise.all([
      exportLinks("Verifications", files), exportLinks("Resume", resumeFiles),
    ]);
    return Response.json({ ...data, verificationFiles, resumeFiles: resumes }, {
      headers: { ...privateHeaders, "Content-Disposition": 'attachment; filename="getfinaloffer-data.json"' },
    });
  } catch {
    return ApiErrors.serverError("Could not prepare your account export");
  }
}

export async function DELETE(request: Request) {
  const { userId, error } = await requireCandidate();
  if (error) return error;
  const body = confirmDeletion.safeParse(await request.json().catch(() => null));
  if (!body.success) return ApiErrors.badRequest("Confirm deletion with your current password");

  try {
    const verified = await auth.api.verifyPassword({ headers: request.headers, body: { password: body.data.password } });
    if (!verified.status) return ApiErrors.forbidden("Could not verify your password");
  } catch {
    return ApiErrors.forbidden("Could not verify your password");
  }

  const job = await requestCandidateDeletion(userId);
  if (!job) return ApiErrors.notFound("Candidate account");

  const response = successResponse(job, undefined, 202);
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}
