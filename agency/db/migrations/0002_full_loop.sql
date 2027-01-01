CREATE TABLE "memory" (
	"id" serial PRIMARY KEY NOT NULL,
	"department_id" text,
	"text" text NOT NULL,
	"task_id" integer,
	"kept" boolean DEFAULT true NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "release" (
	"id" serial PRIMARY KEY NOT NULL,
	"task_id" integer NOT NULL,
	"commit" text NOT NULL,
	"step" text DEFAULT 'queued' NOT NULL,
	"note" text DEFAULT '' NOT NULL,
	"pull_request" integer,
	"merge_commit" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"step_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "agent_limit_usd" double precision;--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "task_limit_usd" double precision;--> statement-breakpoint
ALTER TABLE "runner" ADD COLUMN "can_release" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "memory" ADD CONSTRAINT "memory_department_id_department_id_fk" FOREIGN KEY ("department_id") REFERENCES "public"."department"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "memory" ADD CONSTRAINT "memory_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "release" ADD CONSTRAINT "release_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task"("id") ON DELETE no action ON UPDATE no action;