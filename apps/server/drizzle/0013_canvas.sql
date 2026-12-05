ALTER TABLE "page" ADD COLUMN "preview" "bytea";--> statement-breakpoint
ALTER TABLE "page_comment" ADD COLUMN "parent_id" text;--> statement-breakpoint
ALTER TABLE "page_comment" ADD COLUMN "anchor" jsonb;--> statement-breakpoint
ALTER TABLE "page_comment" ADD CONSTRAINT "page_comment_parent_id_page_comment_id_fk" FOREIGN KEY ("parent_id") REFERENCES "public"."page_comment"("id") ON DELETE cascade ON UPDATE no action;