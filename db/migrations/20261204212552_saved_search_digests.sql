CREATE TABLE "gfo_saved_search_notices" (
	"saved_search_id" uuid NOT NULL,
	"candidate_id" text NOT NULL,
	CONSTRAINT "gfo_saved_search_notices_saved_search_id_candidate_id_pk" PRIMARY KEY("saved_search_id","candidate_id")
);
--> statement-breakpoint
CREATE TABLE "gfo_saved_searches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"recruiter_id" text NOT NULL,
	"organisation_id" text NOT NULL,
	"query" text DEFAULT '' NOT NULL,
	"min_years" integer DEFAULT 0 NOT NULL,
	"company_filter" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"enabled_at" timestamp,
	"due_at" timestamp,
	"retry_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "gfo_saved_search_notices" ADD CONSTRAINT "gfo_saved_search_notices_saved_search_id_gfo_saved_searches_id_fk" FOREIGN KEY ("saved_search_id") REFERENCES "public"."gfo_saved_searches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gfo_saved_search_notices" ADD CONSTRAINT "gfo_saved_search_notices_candidate_id_gfo_candidates_user_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "public"."gfo_candidates"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gfo_saved_searches" ADD CONSTRAINT "gfo_saved_searches_recruiter_id_gfo_recruiters_user_id_fk" FOREIGN KEY ("recruiter_id") REFERENCES "public"."gfo_recruiters"("user_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gfo_saved_searches" ADD CONSTRAINT "gfo_saved_searches_organisation_id_gfo_partner_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."gfo_partner_organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gfo_saved_search_notice_candidate_idx" ON "gfo_saved_search_notices" USING btree ("candidate_id");--> statement-breakpoint
CREATE UNIQUE INDEX "gfo_saved_search_criteria_idx" ON "gfo_saved_searches" USING btree ("recruiter_id","organisation_id","query","min_years","company_filter");--> statement-breakpoint
CREATE INDEX "gfo_saved_search_retry_idx" ON "gfo_saved_searches" USING btree ("retry_at");