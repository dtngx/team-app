CREATE TABLE "outlook_link" (
	"event_id" text NOT NULL,
	"user_id" text NOT NULL,
	"outlook_id" text NOT NULL,
	"i_cal_u_id" text,
	CONSTRAINT "outlook_link_event_id_user_id_pk" PRIMARY KEY("event_id","user_id")
);
--> statement-breakpoint
CREATE TABLE "outlook_mailbox" (
	"user_id" text PRIMARY KEY NOT NULL,
	"tenant_id" text NOT NULL,
	"address" text NOT NULL,
	"paused" boolean DEFAULT false NOT NULL,
	"delta_link" text,
	"delta_since" timestamp with time zone,
	"last_sync_at" timestamp with time zone,
	"error" text
);
--> statement-breakpoint
CREATE TABLE "outlook_tenant" (
	"tenant_id" text PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"connected_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outlook_tenant_workspaceId_unique" UNIQUE("workspace_id")
);
--> statement-breakpoint
DROP INDEX "calendar_event_outlook_tenant_outlook_id_index";--> statement-breakpoint
ALTER TABLE "outlook_link" ADD CONSTRAINT "outlook_link_event_id_calendar_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."calendar_event"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlook_link" ADD CONSTRAINT "outlook_link_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlook_mailbox" ADD CONSTRAINT "outlook_mailbox_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlook_mailbox" ADD CONSTRAINT "outlook_mailbox_tenant_id_outlook_tenant_tenant_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."outlook_tenant"("tenant_id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlook_tenant" ADD CONSTRAINT "outlook_tenant_workspace_id_workspace_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspace"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outlook_tenant" ADD CONSTRAINT "outlook_tenant_connected_by_user_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "outlook_link_user_id_outlook_id_index" ON "outlook_link" USING btree ("user_id","outlook_id");--> statement-breakpoint
CREATE INDEX "outlook_link_i_cal_u_id_index" ON "outlook_link" USING btree ("i_cal_u_id");--> statement-breakpoint
ALTER TABLE "calendar_event" DROP COLUMN "outlook_tenant";--> statement-breakpoint
ALTER TABLE "calendar_event" DROP COLUMN "outlook_id";