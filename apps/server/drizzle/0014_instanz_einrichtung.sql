CREATE TABLE "instance" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text DEFAULT 'Team-App' NOT NULL,
	"setup_code" text,
	"setup_completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "onboarded_at" timestamp with time zone;--> statement-breakpoint
-- Bestehende Installationen gelten als eingerichtet; ihre Personen als eingeführt.
INSERT INTO "instance" ("id", "setup_completed_at") SELECT 'main', CASE WHEN EXISTS (SELECT 1 FROM "user") THEN now() END;--> statement-breakpoint
UPDATE "user" SET "onboarded_at" = now();
