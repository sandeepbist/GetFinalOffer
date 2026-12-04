import { MAX_RESUME_BYTES, MAX_RESUME_MB, RESUME_MIME } from "@/features/candidate/resume-contract";
import { supabase } from "@/lib/supabase";

const RESUME_BUCKET = "Resume";
const RESUME_SIGNED_URL_TTL_SECONDS = 60 * 60; // 1 hour

/**
 * Resumes are private candidate documents. The bucket must be configured as
 * private in Supabase; access always goes through short-lived signed URLs
 * minted here. The canonical `resume_url` stored in the database is the
 * storage path (or legacy public URL), never a long-lived readable link.
 */
export function getResumeStoragePath(resumeUrl: string): string | null {
  if (!resumeUrl) return null;

  // Storage paths recorded as bare keys ("userId-...pdf").
  if (!resumeUrl.startsWith("http")) return resumeUrl;

  try {
    const url = new URL(resumeUrl);
    // Legacy public URLs embed "/storage/v1/object/public/<bucket>/<path>".
    const publicMatch = url.pathname.match(
      /^\/storage\/v1\/object\/public\/[^/]+\/(.+)$/
    );
    if (publicMatch) return decodeURIComponent(publicMatch[1]);
    return null;
  } catch {
    return null;
  }
}

export async function createResumeSignedUrl(
  resumeUrl: string,
  expiresIn = RESUME_SIGNED_URL_TTL_SECONDS
): Promise<string | null> {
  const path = getResumeStoragePath(resumeUrl);
  if (!path) return null;

  const { data, error } = await supabase.storage
    .from(RESUME_BUCKET)
    .createSignedUrl(path, expiresIn);

  if (error || !data?.signedUrl) {
    console.warn("Failed to sign resume URL:", error?.message);
    return null;
  }
  return data.signedUrl;
}

export function recruiterResumeDownloadUrl(candidateId: string, resumeUrl: string): string {
  return getResumeStoragePath(resumeUrl) ? `/api/candidate/${encodeURIComponent(candidateId)}/resume` : "";
}

export async function downloadResume(resumeUrl: string): Promise<Blob | null> {
  const path = getResumeStoragePath(resumeUrl);
  if (!path) return null;

  const { data, error } = await supabase.storage.from(RESUME_BUCKET).download(path);
  if (error) {
    console.warn("Failed to download resume:", error.message);
    return null;
  }
  return data;
}

export async function createResumeUploadUrl(path: string) {
  const { data: bucket, error: bucketError } = await supabase.storage.getBucket(RESUME_BUCKET);
  const sizeLimit = Number(bucket?.file_size_limit);
  if (bucketError || !bucket || bucket.public !== false || !Number.isSafeInteger(sizeLimit) ||
      sizeLimit <= 0 || sizeLimit > MAX_RESUME_BYTES ||
      bucket.allowed_mime_types?.length !== 1 || bucket.allowed_mime_types[0] !== RESUME_MIME) {
    throw new Error(`Resume bucket requires private PDF uploads with a ${MAX_RESUME_MB} MB limit`, { cause: bucketError });
  }

  const { data, error } = await supabase.storage.from(RESUME_BUCKET).createSignedUploadUrl(path, { upsert: false });
  if (error) throw error;
  return data.signedUrl;
}

export class InvalidResumeFile extends Error {}

export async function validateUploadedResume(path: string, expectedSize: number) {
  const { data: metadata, error } = await supabase.storage.from(RESUME_BUCKET).info(path);
  if (error || !metadata) {
    if (error && (("status" in error && Number(error.status) === 404) ||
        ("statusCode" in error && Number(error.statusCode) === 404))) {
      throw new InvalidResumeFile("Upload the PDF before confirming it");
    }
    throw new Error("Could not read resume metadata", { cause: error });
  }
  const size = Number(metadata.size ?? metadata.metadata?.size);
  const contentType = metadata.contentType ?? metadata.metadata?.mimetype;
  if (size !== expectedSize || size < 1 || size > MAX_RESUME_BYTES || contentType !== RESUME_MIME) {
    throw new InvalidResumeFile(`Upload a PDF up to ${MAX_RESUME_MB} MB that matches the selected file size`);
  }
}

export async function readUploadedResume(path: string, expectedSize: number): Promise<Buffer> {
  await validateUploadedResume(path, expectedSize);
  const { data: stream, error: downloadError } = await supabase.storage.from(RESUME_BUCKET).download(path).asStream();
  if (downloadError || !stream) throw new Error("Could not read resume", { cause: downloadError });
  const reader = stream.getReader();
  const bytes = Buffer.alloc(expectedSize);
  let received = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (received + value.length > expectedSize) throw new InvalidResumeFile("PDF exceeds the expected size");
      bytes.set(value, received);
      received += value.length;
    }
  } finally {
    await reader.cancel();
  }
  if (received !== expectedSize || bytes.toString("ascii", 0, 5) !== "%PDF-") {
    throw new InvalidResumeFile("Uploaded file is not a complete PDF");
  }
  return bytes;
}
