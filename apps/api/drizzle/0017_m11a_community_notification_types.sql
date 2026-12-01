-- M11a: los avisos de comunidad y equipo son tipos de notificación social de M9a.
-- Mismo patrón que 0012 y 0015: la restricción original se definió en SQL directo, así que
-- drizzle no la conoce. Se reemplaza explícitamente (idempotente) conservando el conjunto
-- anterior y sumando los cinco tipos nuevos.
ALTER TABLE "social_notifications" DROP CONSTRAINT IF EXISTS "social_notifications_type_check";
--> statement-breakpoint
ALTER TABLE "social_notifications" ADD CONSTRAINT "social_notifications_type_check" CHECK ("social_notifications"."type" IN (
        'FRIEND_REQUEST', 'FRIEND_REQUEST_ACCEPTED', 'FRIEND_REQUEST_REJECTED',
        'TABLE_INVITATION', 'TABLE_INVITATION_ACCEPTED', 'TABLE_INVITATION_DECLINED',
        'CHALLENGE', 'CHALLENGE_ACCEPTED', 'CHALLENGE_DECLINED',
        'TOURNAMENT_ROUND_STARTED', 'TOURNAMENT_MATCH_READY',
        'LEAGUE_ROUND_OPEN', 'LEAGUE_MATCH_PENDING', 'LEAGUE_SEASON_FINISHED',
        'COMMUNITY_REQUEST_APPROVED', 'COMMUNITY_REQUEST_REJECTED', 'COMMUNITY_ROLE_CHANGED',
        'TEAM_INVITATION_RECEIVED', 'TEAM_INVITATION_ACCEPTED'
      ));
