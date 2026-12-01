CREATE TABLE "communities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" varchar(40) NOT NULL,
	"description" text DEFAULT '' NOT NULL,
	"tag" varchar(5),
	"visibility" varchar(16) DEFAULT 'PUBLIC' NOT NULL,
	"status" varchar(16) DEFAULT 'ACTIVE' NOT NULL,
	"owner_id" uuid NOT NULL,
	"join_code" varchar(12),
	"join_code_rotated_at" timestamp with time zone,
	"max_members" integer DEFAULT 50 NOT NULL,
	"member_count" integer DEFAULT 0 NOT NULL,
	"suspended_reason" text,
	"suspended_at" timestamp with time zone,
	"suspended_by" uuid,
	"dissolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "communities_join_code_unique" UNIQUE("join_code"),
	CONSTRAINT "communities_status_chk" CHECK ("communities"."status" IN ('ACTIVE','SUSPENDED','DISSOLVED')),
	CONSTRAINT "communities_visibility_chk" CHECK ("communities"."visibility" IN ('PUBLIC','PRIVATE')),
	CONSTRAINT "communities_max_members_chk" CHECK ("communities"."max_members" BETWEEN 2 AND 500),
	CONSTRAINT "communities_member_count_chk" CHECK ("communities"."member_count" >= 0)
);
--> statement-breakpoint
CREATE TABLE "community_audit_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"actor_id" uuid,
	"action" varchar(48) NOT NULL,
	"target_user_id" uuid,
	"detail" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "community_bulletin_posts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"kind" varchar(16) DEFAULT 'ANNOUNCEMENT' NOT NULL,
	"body" text NOT NULL,
	"event_title" varchar(80),
	"event_starts_at" timestamp with time zone,
	"hidden" boolean DEFAULT false NOT NULL,
	"hidden_by" uuid,
	"hidden_reason" varchar(140),
	"hidden_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "bulletin_kind_chk" CHECK ("community_bulletin_posts"."kind" IN ('ANNOUNCEMENT','EVENT')),
	CONSTRAINT "bulletin_event_chk" CHECK (("community_bulletin_posts"."kind" = 'ANNOUNCEMENT' AND "community_bulletin_posts"."event_starts_at" IS NULL AND "community_bulletin_posts"."event_title" IS NULL)
        OR ("community_bulletin_posts"."kind" = 'EVENT' AND "community_bulletin_posts"."event_starts_at" IS NOT NULL AND "community_bulletin_posts"."event_title" IS NOT NULL)),
	CONSTRAINT "bulletin_body_len_chk" CHECK (char_length("community_bulletin_posts"."body") BETWEEN 1 AND 280)
);
--> statement-breakpoint
CREATE TABLE "community_members" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" varchar(16) DEFAULT 'MEMBER' NOT NULL,
	"status" varchar(16) DEFAULT 'ACTIVE' NOT NULL,
	"request_message" varchar(140),
	"decision_reason" varchar(140),
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "community_members_role_chk" CHECK ("community_members"."role" IN ('OWNER','MODERATOR','MEMBER')),
	CONSTRAINT "community_members_status_chk" CHECK ("community_members"."status" IN ('ACTIVE','PENDING','LEFT','REMOVED','REJECTED'))
);
--> statement-breakpoint
CREATE TABLE "community_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"reporter_id" uuid NOT NULL,
	"community_id" uuid,
	"bulletin_post_id" uuid,
	"target_user_id" uuid,
	"subject" varchar(16) NOT NULL,
	"reason_code" varchar(32) NOT NULL,
	"details" varchar(500),
	"status" varchar(24) DEFAULT 'OPEN' NOT NULL,
	"dedupe_key" varchar(64),
	"resolved_by" uuid,
	"resolved_at" timestamp with time zone,
	"resolution_note" varchar(500),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "community_reports_subject_chk" CHECK ("community_reports"."subject" IN ('COMMUNITY','MEMBER','BULLETIN')),
	CONSTRAINT "community_reports_target_chk" CHECK ((("community_reports"."subject" = 'COMMUNITY' AND "community_reports"."community_id" IS NOT NULL AND "community_reports"."bulletin_post_id" IS NULL AND "community_reports"."target_user_id" IS NULL)
        OR ("community_reports"."subject" = 'BULLETIN' AND "community_reports"."bulletin_post_id" IS NOT NULL AND "community_reports"."community_id" IS NULL AND "community_reports"."target_user_id" IS NULL)
        OR ("community_reports"."subject" = 'MEMBER' AND "community_reports"."target_user_id" IS NOT NULL AND "community_reports"."community_id" IS NOT NULL AND "community_reports"."bulletin_post_id" IS NULL)))
);
--> statement-breakpoint
CREATE TABLE "community_room_waitlist" (
	"id" uuid PRIMARY KEY NOT NULL,
	"room_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "community_rooms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"community_id" uuid NOT NULL,
	"name" varchar(40) NOT NULL,
	"mode" varchar(8) NOT NULL,
	"status" varchar(16) DEFAULT 'OPEN' NOT NULL,
	"active_table_id" uuid,
	"active_join_code" varchar(12),
	"max_waiting" integer DEFAULT 8 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "community_rooms_status_chk" CHECK ("community_rooms"."status" IN ('OPEN','CLOSED')),
	CONSTRAINT "community_rooms_mode_chk" CHECK ("community_rooms"."mode" IN ('1v1','2v2')),
	CONSTRAINT "community_rooms_max_waiting_chk" CHECK ("community_rooms"."max_waiting" BETWEEN 2 AND 32)
);
--> statement-breakpoint
CREATE TABLE "team_invitations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"team_id" uuid NOT NULL,
	"invited_user_id" uuid NOT NULL,
	"invited_by_user_id" uuid NOT NULL,
	"status" varchar(16) DEFAULT 'PENDING' NOT NULL,
	"responded_at" timestamp with time zone,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_invitations_status_chk" CHECK ("team_invitations"."status" IN ('PENDING','ACCEPTED','DECLINED','CANCELLED','EXPIRED'))
);
--> statement-breakpoint
CREATE TABLE "team_members" (
	"id" uuid PRIMARY KEY NOT NULL,
	"team_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"mode" varchar(8) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"left_at" timestamp with time zone,
	CONSTRAINT "team_members_mode_chk" CHECK ("team_members"."mode" IN ('1v1','2v2'))
);
--> statement-breakpoint
CREATE TABLE "team_stats_jobs" (
	"team_id" uuid NOT NULL,
	"match_id" uuid NOT NULL,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "team_stats" (
	"team_id" uuid PRIMARY KEY NOT NULL,
	"played" integer DEFAULT 0 NOT NULL,
	"won" integer DEFAULT 0 NOT NULL,
	"lost" integer DEFAULT 0 NOT NULL,
	"last_match_id" uuid,
	"recomputed_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "team_stats_non_negative_chk" CHECK ("team_stats"."played" >= 0 AND "team_stats"."won" >= 0 AND "team_stats"."lost" >= 0),
	CONSTRAINT "team_stats_sum_chk" CHECK ("team_stats"."won" + "team_stats"."lost" <= "team_stats"."played")
);
--> statement-breakpoint
CREATE TABLE "teams" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" varchar(40) NOT NULL,
	"mode" varchar(8) NOT NULL,
	"status" varchar(16) DEFAULT 'ACTIVE' NOT NULL,
	"captain_user_id" uuid NOT NULL,
	"community_id" uuid,
	"disbanded_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teams_mode_chk" CHECK ("teams"."mode" IN ('1v1','2v2')),
	CONSTRAINT "teams_status_chk" CHECK ("teams"."status" IN ('ACTIVE','DISBANDED'))
);
--> statement-breakpoint
ALTER TABLE "communities" ADD CONSTRAINT "communities_owner_id_users_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "communities" ADD CONSTRAINT "communities_suspended_by_users_id_fk" FOREIGN KEY ("suspended_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_audit_log" ADD CONSTRAINT "community_audit_log_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_audit_log" ADD CONSTRAINT "community_audit_log_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_audit_log" ADD CONSTRAINT "community_audit_log_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_bulletin_posts" ADD CONSTRAINT "community_bulletin_posts_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_bulletin_posts" ADD CONSTRAINT "community_bulletin_posts_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_bulletin_posts" ADD CONSTRAINT "community_bulletin_posts_hidden_by_users_id_fk" FOREIGN KEY ("hidden_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_members" ADD CONSTRAINT "community_members_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_members" ADD CONSTRAINT "community_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_members" ADD CONSTRAINT "community_members_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_reports" ADD CONSTRAINT "community_reports_reporter_id_users_id_fk" FOREIGN KEY ("reporter_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_reports" ADD CONSTRAINT "community_reports_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_reports" ADD CONSTRAINT "community_reports_bulletin_post_id_community_bulletin_posts_id_fk" FOREIGN KEY ("bulletin_post_id") REFERENCES "public"."community_bulletin_posts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_reports" ADD CONSTRAINT "community_reports_target_user_id_users_id_fk" FOREIGN KEY ("target_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_reports" ADD CONSTRAINT "community_reports_resolved_by_users_id_fk" FOREIGN KEY ("resolved_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_room_waitlist" ADD CONSTRAINT "community_room_waitlist_room_id_community_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."community_rooms"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_room_waitlist" ADD CONSTRAINT "community_room_waitlist_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_rooms" ADD CONSTRAINT "community_rooms_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "community_rooms" ADD CONSTRAINT "community_rooms_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_invited_user_id_users_id_fk" FOREIGN KEY ("invited_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_invitations" ADD CONSTRAINT "team_invitations_invited_by_user_id_users_id_fk" FOREIGN KEY ("invited_by_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_members" ADD CONSTRAINT "team_members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_stats_jobs" ADD CONSTRAINT "team_stats_jobs_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_stats_jobs" ADD CONSTRAINT "team_stats_jobs_match_id_matches_id_fk" FOREIGN KEY ("match_id") REFERENCES "public"."matches"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_stats" ADD CONSTRAINT "team_stats_team_id_teams_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."teams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "team_stats" ADD CONSTRAINT "team_stats_last_match_id_matches_id_fk" FOREIGN KEY ("last_match_id") REFERENCES "public"."matches"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_captain_user_id_users_id_fk" FOREIGN KEY ("captain_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teams" ADD CONSTRAINT "teams_community_id_communities_id_fk" FOREIGN KEY ("community_id") REFERENCES "public"."communities"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "communities_discovery_idx" ON "communities" USING btree ("visibility","status","created_at");--> statement-breakpoint
CREATE INDEX "communities_owner_idx" ON "communities" USING btree ("owner_id","status");--> statement-breakpoint
CREATE INDEX "community_audit_community_idx" ON "community_audit_log" USING btree ("community_id","created_at");--> statement-breakpoint
CREATE INDEX "bulletin_community_idx" ON "community_bulletin_posts" USING btree ("community_id","hidden","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "community_members_uniq" ON "community_members" USING btree ("community_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "community_members_single_owner_uniq" ON "community_members" USING btree ("community_id") WHERE "community_members"."role" = 'OWNER' AND "community_members"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "community_members_user_idx" ON "community_members" USING btree ("user_id","status");--> statement-breakpoint
CREATE INDEX "community_members_pending_idx" ON "community_members" USING btree ("community_id","status","joined_at");--> statement-breakpoint
CREATE UNIQUE INDEX "community_reports_dedupe_uniq" ON "community_reports" USING btree ("reporter_id","dedupe_key");--> statement-breakpoint
CREATE INDEX "community_reports_queue_idx" ON "community_reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "community_room_waitlist_uniq" ON "community_room_waitlist" USING btree ("room_id","user_id");--> statement-breakpoint
CREATE INDEX "community_room_waitlist_order_idx" ON "community_room_waitlist" USING btree ("room_id","joined_at");--> statement-breakpoint
CREATE UNIQUE INDEX "community_rooms_name_uniq" ON "community_rooms" USING btree ("community_id","name");--> statement-breakpoint
CREATE INDEX "community_rooms_community_idx" ON "community_rooms" USING btree ("community_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "team_invitations_pending_uniq" ON "team_invitations" USING btree ("team_id","invited_user_id") WHERE "team_invitations"."status" = 'PENDING';--> statement-breakpoint
CREATE INDEX "team_invitations_invitee_idx" ON "team_invitations" USING btree ("invited_user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_uniq" ON "team_members" USING btree ("team_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "team_members_one_active_per_mode_uniq" ON "team_members" USING btree ("user_id","mode") WHERE "team_members"."is_active" = true;--> statement-breakpoint
CREATE INDEX "team_members_team_idx" ON "team_members" USING btree ("team_id","is_active");--> statement-breakpoint
CREATE UNIQUE INDEX "team_stats_jobs_uniq" ON "team_stats_jobs" USING btree ("team_id","match_id");--> statement-breakpoint
CREATE UNIQUE INDEX "teams_community_name_uniq" ON "teams" USING btree ("community_id","name") WHERE "teams"."community_id" IS NOT NULL AND "teams"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "teams_captain_idx" ON "teams" USING btree ("captain_user_id","status");--> statement-breakpoint
CREATE INDEX "teams_community_idx" ON "teams" USING btree ("community_id","status");--> statement-breakpoint
-- Contador de lugares ocupados de una comunidad (`ACTIVE` + `PENDING`).
--
-- Existe para que el "último cupo" se resuelva con un `UPDATE` condicional atómico
-- (`... WHERE member_count < max_members`) en vez de un `SELECT` seguido de un `INSERT`,
-- que bajo concurrencia deja pasar a dos personas al mismo lugar. El trigger mantiene el
-- contador coherente frente a cualquier camino de escritura, incluido el que no pasa por
-- el servicio.
CREATE OR REPLACE FUNCTION community_members_counter_fn() RETURNS trigger AS $$
DECLARE
  target_community uuid;
  delta integer := 0;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status IN ('ACTIVE', 'PENDING') THEN delta := 1; END IF;
    target_community := NEW.community_id;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.status IN ('ACTIVE', 'PENDING') THEN delta := -1; END IF;
    target_community := OLD.community_id;
  ELSE
    IF OLD.status IN ('ACTIVE', 'PENDING') AND NEW.status NOT IN ('ACTIVE', 'PENDING') THEN
      delta := -1;
    ELSIF OLD.status NOT IN ('ACTIVE', 'PENDING') AND NEW.status IN ('ACTIVE', 'PENDING') THEN
      delta := 1;
    END IF;
    target_community := NEW.community_id;
  END IF;

  IF delta <> 0 THEN
    UPDATE "communities"
       SET "member_count" = GREATEST(0, "member_count" + delta)
     WHERE "id" = target_community;
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
DROP TRIGGER IF EXISTS community_members_counter_trg ON "community_members";
--> statement-breakpoint
CREATE TRIGGER community_members_counter_trg
  AFTER INSERT OR UPDATE OF status, community_id OR DELETE ON "community_members"
  FOR EACH ROW EXECUTE FUNCTION community_members_counter_fn();
--> statement-breakpoint
-- El nombre de una comunidad no se repite entre las activas: dos "Los del Fondo" en el
-- descubrimiento serían indistinguibles para quien busca a cuál unirse.
CREATE UNIQUE INDEX "communities_active_name_uniq"
  ON "communities" (lower("name"))
  WHERE "status" <> 'DISSOLVED';
