import { type DynamicModule, Module } from '@nestjs/common';
import { ADMIN_RUNTIME_CONFIG, buildAdminRuntimeConfig } from '../admin/admin.config.js';
import { AdminAuthService } from '../admin/admin-auth.service.js';
import { AdminRepository } from '../admin/admin.repository.js';
import { PasswordHasher } from '../auth/security/password-hasher.js';
import { AuditModule } from '../audit/audit.module.js';
import { AuditRepository } from '../audit/audit.repository.js';
import { LobbyModule } from '../lobby/lobby.module.js';
import {
  buildCommunitiesRuntimeConfig,
  COMMUNITIES_RUNTIME_CONFIG,
  type CommunitiesRuntimeConfig,
} from './communities.config.js';
import { CommunitiesRepository } from './communities.repository.js';
import { CommunitiesService } from './communities.service.js';
import { CommunitiesController } from './communities.controller.js';
import { AdminCommunitiesController } from './admin-communities.controller.js';
import { CommunitiesAdminService } from './communities-admin.service.js';
import { CommunityTeamsController, TeamsController } from './teams.controller.js';
import { TeamsRepository } from './teams.repository.js';
import { TeamsService } from './teams.service.js';

export interface CommunitiesModuleOptions {
  readonly runtimeConfig?: Partial<CommunitiesRuntimeConfig>;
}

/**
 * Módulo de comunidades y equipos (M11a).
 *
 * Depende del lobby por el mismo motivo que torneos y ligas: **reutiliza** su gateway de
 * notificaciones de M9a en vez de abrir un canal paralelo, y su repositorio para consultar
 * mesas cuando una sala permanente abre partida.
 */
@Module({})
export class CommunitiesModule {
  static register(options: CommunitiesModuleOptions = {}): DynamicModule {
    const config = buildCommunitiesRuntimeConfig(options.runtimeConfig);
    return {
      module: CommunitiesModule,
      imports: [LobbyModule, AuditModule],
      controllers: [
        AdminCommunitiesController,
        CommunitiesController,
        TeamsController,
        CommunityTeamsController,
      ],
      providers: [
        { provide: COMMUNITIES_RUNTIME_CONFIG, useValue: config },
        CommunitiesRepository,
        CommunitiesService,
        // Las piezas del panel se proveen explícitamente en vez de importar `AdminModule`:
        // importarlo registraría otra vez sus controladores y Fastify rechazaría las rutas
        // duplicadas. `AdminCommunitiesController` usa `AdminAuthGuard`, que necesita este
        // servicio y esta configuración — sin ellos Nest no arranca (causa real del fallo de
        // boot detectado al integrar el panel).
        { provide: ADMIN_RUNTIME_CONFIG, useValue: buildAdminRuntimeConfig({}) },
        AdminRepository,
        PasswordHasher,
        AdminAuthService,
        AuditRepository,
        CommunitiesAdminService,
        TeamsRepository,
        TeamsService,
      ],
      exports: [CommunitiesService, TeamsService, COMMUNITIES_RUNTIME_CONFIG],
    };
  }
}
