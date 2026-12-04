CREATE TABLE "gfo_auth_rate_limit" (
	"id" text PRIMARY KEY NOT NULL,
	"key" text NOT NULL,
	"count" integer NOT NULL,
	"last_request" bigint NOT NULL,
	CONSTRAINT "gfo_auth_rate_limit_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "gfo_two_factor" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"secret" text NOT NULL,
	"backup_codes" text NOT NULL,
	"verified" boolean DEFAULT false NOT NULL,
	"failed_verification_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp,
	CONSTRAINT "gfo_two_factor_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "gfo_recruiter_invites" (
	"token_hash" text PRIMARY KEY NOT NULL,
	"organisation_id" text NOT NULL,
	"email" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"redeemed_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "gfo_session" ADD COLUMN "reviewer_mfa_verified" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "gfo_user" ADD COLUMN "two_factor_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "gfo_two_factor" ADD CONSTRAINT "gfo_two_factor_user_id_gfo_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."gfo_user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gfo_recruiter_invites" ADD CONSTRAINT "gfo_recruiter_invites_organisation_id_gfo_partner_organisations_id_fk" FOREIGN KEY ("organisation_id") REFERENCES "public"."gfo_partner_organisations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gfo_auth_rate_limit_last_request_idx" ON "gfo_auth_rate_limit" USING btree ("last_request");--> statement-breakpoint
CREATE INDEX "gfo_verification_identifier_idx" ON "gfo_verification" USING btree ("identifier");
