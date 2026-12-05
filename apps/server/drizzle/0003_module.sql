ALTER TABLE "db_field" ADD COLUMN "key" text;--> statement-breakpoint
ALTER TABLE "page" ADD COLUMN "module" text;--> statement-breakpoint
CREATE UNIQUE INDEX "page_module" ON "page" USING btree ("workspace_id","module");