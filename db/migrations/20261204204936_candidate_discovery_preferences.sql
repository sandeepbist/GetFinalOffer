ALTER TABLE "gfo_candidates" ADD COLUMN "discoverable" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "gfo_candidates" ADD COLUMN "target_roles" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "gfo_candidates" ADD COLUMN "work_preference" text DEFAULT 'any' NOT NULL;--> statement-breakpoint
ALTER TABLE "gfo_candidates" ADD COLUMN "availability" text DEFAULT 'unspecified' NOT NULL;