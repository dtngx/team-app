ALTER TABLE "calendar_event" ADD COLUMN "private" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "calendar_event" ADD COLUMN "read_only" boolean DEFAULT false NOT NULL;