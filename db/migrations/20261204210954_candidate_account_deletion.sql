CREATE TABLE "gfo_candidate_deletion_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"candidate_id" text,
	"resume_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"verification_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"interview_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"requested_at" timestamp DEFAULT now() NOT NULL,
	"next_attempt_at" timestamp NOT NULL,
	"completed_at" timestamp,
	"attempts" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE INDEX "gfo_candidate_deletion_due_idx" ON "gfo_candidate_deletion_jobs" USING btree ("next_attempt_at","completed_at");