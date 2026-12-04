CREATE TABLE "gfo_job_openings" (
	"id" text PRIMARY KEY NOT NULL,
	"organisation_id" text NOT NULL,
	"title" text NOT NULL,
	"requirements" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gfo_opening_shortlist" (
	"opening_id" text NOT NULL,
	"candidate_id" text NOT NULL,
	"assignee_id" text,
	"status" text DEFAULT 'shortlisted' NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "gfo_opening_shortlist_opening_id_candidate_id_pk" PRIMARY KEY("opening_id","candidate_id")
);
--> statement-breakpoint
ALTER TABLE "gfo_job_openings" ADD CONSTRAINT "gfo_job_openings_organisation_id_gfo_partner_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."gfo_partner_organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gfo_opening_shortlist" ADD CONSTRAINT "gfo_opening_shortlist_opening_id_gfo_job_openings_id_fk" FOREIGN KEY ("opening_id") REFERENCES "public"."gfo_job_openings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gfo_opening_shortlist" ADD CONSTRAINT "gfo_opening_shortlist_candidate_id_gfo_candidates_user_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."gfo_candidates"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gfo_opening_shortlist" ADD CONSTRAINT "gfo_opening_shortlist_assignee_id_gfo_recruiters_user_id_fk" FOREIGN KEY ("assignee_id") REFERENCES "public"."gfo_recruiters"("user_id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gfo_job_openings_org_idx" ON "gfo_job_openings" USING btree ("organisation_id","created_at");--> statement-breakpoint
CREATE INDEX "gfo_opening_shortlist_candidate_idx" ON "gfo_opening_shortlist" USING btree ("candidate_id");