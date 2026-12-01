import { type DynamicModule, Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { LobbyModule } from '../lobby/lobby.module.js';
import {
  buildCommunitiesRuntimeConfig,
  COMMUNITIES_RUNTIME_CONFIG,
  type CommunitiesRuntimeConfig,
} from './communities.config.js';
import { CommunitiesRepository } from './communities.repository.js';
import { CommunitiesService } from './communities.service.js';
import { CommunitiesController } from './communities.controller.js';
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
      controllers: [CommunitiesController, TeamsController, CommunityTeamsController],
      providers: [
        { provide: COMMUNITIES_RUNTIME_CONFIG, useValue: config },
        CommunitiesRepository,
        CommunitiesService,
        TeamsRepository,
        TeamsService,
      ],
      exports: [CommunitiesService, TeamsService, COMMUNITIES_RUNTIME_CONFIG],
    };
  }
}
