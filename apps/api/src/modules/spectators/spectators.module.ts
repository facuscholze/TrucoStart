import { Module } from '@nestjs/common';
import { SpectatorController } from './spectator.controller.js';
import { SpectatorPolicyService } from './spectator-policy.service.js';
import { SpectatorRateLimitService } from './spectator-rate-limit.service.js';

/**
 * Espectadores (M10c).
 *
 * No importa módulos: `LobbyModule` es global y ya expone `LobbyRepository` (con las tablas de
 * mesas, cruces de torneo y de liga, sanciones y bloqueos) y `GAME_ROOM_PROVISIONER`; `AuthModule`
 * también es global y expone la cuota HTTP. Importar `LobbyModule.register()` acá crearía una
 * **segunda** instancia del lobby, con su propio gateway y su propia conexión a Redis.
 */
@Module({
  controllers: [SpectatorController],
  providers: [SpectatorPolicyService, SpectatorRateLimitService],
  exports: [SpectatorPolicyService],
})
export class SpectatorsModule {}
