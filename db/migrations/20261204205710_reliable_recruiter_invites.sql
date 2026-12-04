LOCK TABLE "gfo_contacts", "gfo_contact_details" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
ALTER TABLE "gfo_contact_details" ADD COLUMN "blocked_at" timestamp;--> statement-breakpoint
ALTER TABLE "gfo_contact_details" ADD COLUMN "reported_at" timestamp;--> statement-breakpoint
ALTER TABLE "gfo_contact_details" ADD COLUMN "email_state" text;--> statement-breakpoint
ALTER TABLE "gfo_contact_details" ADD COLUMN "email_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "gfo_contact_details" ADD COLUMN "next_email_attempt_at" timestamp;--> statement-breakpoint
ALTER TABLE "gfo_contact_details" ADD COLUMN "email_provider_id" text;--> statement-breakpoint
ALTER TABLE "gfo_contacts" ADD COLUMN "sending_organisation_id" text;--> statement-breakpoint
CREATE TEMP TABLE invite_keep ON COMMIT DROP AS
SELECT DISTINCT ON (c.recruiter_user_id, c.candidate_user_id)
    c.id AS contact_id, d.id AS detail_id
FROM gfo_contacts c
LEFT JOIN gfo_contact_details d ON d.contact_id = c.id
ORDER BY c.recruiter_user_id, c.candidate_user_id,
    (d.status IN ('accepted', 'rejected')) DESC NULLS LAST,
    d.updated_at DESC NULLS LAST,
    c.contacted_at DESC, c.id, d.id;--> statement-breakpoint
DELETE FROM gfo_contact_details d
USING gfo_contacts c
WHERE d.contact_id = c.id
    AND NOT EXISTS (SELECT 1 FROM invite_keep k WHERE k.detail_id = d.id);--> statement-breakpoint
DELETE FROM gfo_contacts c
WHERE NOT EXISTS (SELECT 1 FROM invite_keep k WHERE k.contact_id = c.id);--> statement-breakpoint
UPDATE gfo_contacts c
SET sending_organisation_id = r.organisation_id
FROM gfo_recruiters r
WHERE c.recruiter_user_id = r.user_id;--> statement-breakpoint
CREATE UNIQUE INDEX "gfo_contact_details_contact_idx" ON "gfo_contact_details" USING btree ("contact_id");--> statement-breakpoint
CREATE INDEX "gfo_contact_details_email_queue_idx" ON "gfo_contact_details" USING btree ("next_email_attempt_at") WHERE "gfo_contact_details"."email_state" = 'queued';--> statement-breakpoint
CREATE UNIQUE INDEX "gfo_contacts_pair_idx" ON "gfo_contacts" USING btree ("recruiter_user_id","candidate_user_id");--> statement-breakpoint
CREATE INDEX "gfo_contacts_rate_idx" ON "gfo_contacts" USING btree ("sending_organisation_id","contacted_at");