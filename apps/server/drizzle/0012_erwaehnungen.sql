CREATE TABLE "page_mention" (
	"source_id" text NOT NULL,
	"target_kind" text NOT NULL,
	"target_id" text NOT NULL,
	"via" text NOT NULL,
	"created_by_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "page_mention_source_id_target_kind_target_id_via_pk" PRIMARY KEY("source_id","target_kind","target_id","via")
);
--> statement-breakpoint
ALTER TABLE "notification" ADD COLUMN "via" text;--> statement-breakpoint
ALTER TABLE "page_mention" ADD CONSTRAINT "page_mention_source_id_page_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."page"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_mention" ADD CONSTRAINT "page_mention_created_by_id_user_id_fk" FOREIGN KEY ("created_by_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_mention_target_kind_target_id_index" ON "page_mention" USING btree ("target_kind","target_id");