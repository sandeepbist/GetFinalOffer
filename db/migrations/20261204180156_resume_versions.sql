CREATE TYPE "public"."resume_status" AS ENUM('uploading', 'queued', 'processing', 'ready', 'failed', 'superseded');--> statement-breakpoint
CREATE TABLE "gfo_candidate_resume_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_user_id" text NOT NULL,
	"version" integer NOT NULL,
	"file_name" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"status" "resume_status" DEFAULT 'uploading' NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"extracted_skills" jsonb,
	"search_synced_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "gfo_candidate_resume_versions" ADD CONSTRAINT "gfo_candidate_resume_versions_candidate_user_id_gfo_candidates_user_id_fk" FOREIGN KEY ("candidate_user_id") REFERENCES "public"."gfo_candidates"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "candidate_resume_version_idx" ON "gfo_candidate_resume_versions" USING btree ("candidate_user_id","version");--> statement-breakpoint
CREATE INDEX "candidate_resume_status_idx" ON "gfo_candidate_resume_versions" USING btree ("status","search_synced_at");--> statement-breakpoint
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    UPDATE storage.buckets
    SET public = false, file_size_limit = 10485760, allowed_mime_types = ARRAY['application/pdf']
    WHERE id = 'Resume';
  END IF;
END $$;
