-- ISSUE-045: buscar el cruce de una sala sin recorrer la tabla. Lo usan `findMatchByRoomId` de
-- torneos y ligas (cada `match.completed`), `seatAssignedByCompetition` (cada `table.seatVacated`)
-- y `findTournamentMatchByRoomId` / `findLeagueMatchByRoomId` (espectadores). Parcial porque un
-- cruce sin sala nunca se busca por sala.
CREATE INDEX "league_matches_room_idx" ON "league_matches" USING btree ("room_id") WHERE "league_matches"."room_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "tournament_matches_room_idx" ON "tournament_matches" USING btree ("room_id") WHERE "tournament_matches"."room_id" IS NOT NULL;