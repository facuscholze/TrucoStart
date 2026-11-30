import { Inject, Injectable } from '@nestjs/common';
import {
  encodeBase64Url,
  hmacSha256Bytes,
  SPECTATOR_LINK_MAX_TTL_MINUTES,
  SPECTATOR_MAX_PER_ROOM,
  type SpectatorAccessReason,
  type SpectatorLinkClaims,
} from '@truco/shared';
import { randomUUID } from 'node:crypto';
import { LOBBY_RUNTIME_CONFIG, type LobbyRuntimeConfig } from '../lobby/lobby.config.js';
import {
  GAME_ROOM_PROVISIONER,
  type GameRoomProvisioner,
  type SpectatorAccessSpec,
} from '../lobby/ports/game-room-provisioner.js';
import { LobbyRepository } from '../lobby/lobby.repository.js';

/**
 * Política de espectadores (M10c).
 *
 * Decidir **quién** puede mirar una mesa no puede vivir en el `game-server`: ese proceso no conoce
 * bloqueos, sanciones, privacidad ni la pertenencia a un torneo o a una liga. Vive acá, y el
 * `game-server` recibe la decisión ya tomada (o el ticket con el motivo ya resuelto).
 *
 * La política, tal como está documentada en `docs/ADMIN-GUIDE.md` y `docs/THREAT_MODEL.md`:
 *
 * | Origen de la mesa                            | Se puede mirar | Motivo             |
 * | -------------------------------------------- | -------------- | ------------------ |
 * | Mesa pública del lobby                       | Sí             | `PUBLIC_TABLE`     |
 * | Cruce de torneo **oficial**                  | Sí             | `TOURNAMENT`       |
 * | Cruce de torneo privado                      | Sólo con enlace del organizador | `SIGNED_LINK` |
 * | Partida de liga **oficial**                  | Sí             | `LEAGUE`           |
 * | Partida de liga privada                      | No             | —                  |
 * | Mesa privada                                 | Sólo dueño o enlace firmado | `OWNER_PERMISSION` / `SIGNED_LINK` |
 *
 * Encima de eso, siempre: cuenta sancionada ⇒ no mira; mesa con un bloqueo con quien mira ⇒ no
 * mira; jugadores de la propia mesa ⇒ no se miran a sí mismos (sería una segunda pantalla para
 * espiar al compañero); mesa llena ⇒ no entra.
 */

/** Códigos de motivo para auditoría y para la respuesta. */
export type SpectatorPolicyDecision =
  | { readonly allowed: true; readonly policy: SpectatorAccessReason }
  | { readonly allowed: false; readonly denialReason: SpectatorDenialCode };

export type SpectatorDenialCode =
  | 'ROOM_NOT_FOUND'
  | 'PRIVATE_ROOM'
  | 'POLICY_NOT_OPEN'
  | 'SUSPENDED'
  | 'ROOM_FULL'
  | 'USER_LIMIT'
  | 'RATE_LIMITED'
  | 'LINK_EXPIRED'
  | 'LINK_INVALID'
  | 'SELF_SPECTATING'
  | 'AUTHENTICATION_REQUIRED';

export interface TableSpectatorContext {
  readonly tableId: string;
  readonly ownerId: string;
  readonly visibility: 'PUBLIC' | 'PRIVATE';
  readonly status: string;
  readonly seatUserIds: readonly string[];
}

@Injectable()
export class SpectatorPolicyService {
  constructor(
    @Inject(LOBBY_RUNTIME_CONFIG) private readonly config: LobbyRuntimeConfig,
    @Inject(GAME_ROOM_PROVISIONER) private readonly provisioner: GameRoomProvisioner,
    @Inject(LobbyRepository) private readonly lobbyRepository: LobbyRepository,
  ) {}

  // ------------------------------------------------------------------ enlaces firmados

  /**
   * Firma el enlace de espectador de una mesa privada.
   *
   * HMAC-SHA256 sobre `roomId|exp|linkId` con el secreto de sesión: sin estado en base y sin
   * posibilidad de adivinar. El `linkId` permite revocar mirando los logs sin invalidar otros
   * enlaces del mismo dueño.
   */
  createSignedLink(
    roomId: string,
    ttlMinutes: number,
  ): { readonly path: string; readonly expiresAt: string } {
    const bounded = Math.min(Math.max(ttlMinutes, 1), SPECTATOR_LINK_MAX_TTL_MINUTES);
    const claims: SpectatorLinkClaims = {
      roomId,
      exp: Date.now() + bounded * 60_000,
      linkId: randomUUID(),
    };
    const signature = this.signLink(claims);
    const params = new URLSearchParams({
      expires: String(claims.exp),
      link: claims.linkId,
      sig: signature,
    });
    return {
      path: `/mesa/${roomId}/mirar?${params.toString()}`,
      expiresAt: new Date(claims.exp).toISOString(),
    };
  }

  /** Verifica un enlace firmado. Devuelve el motivo del rechazo, no un booleano suelto. */
  verifySignedLink(params: {
    readonly roomId: string;
    readonly expires: string | undefined;
    readonly linkId: string | undefined;
    readonly signature: string | undefined;
    readonly nowMs?: number;
  }):
    | { readonly valid: true }
    | { readonly valid: false; readonly reason: 'LINK_INVALID' | 'LINK_EXPIRED' } {
    const exp = Number(params.expires);
    if (!params.linkId || !params.signature || !Number.isFinite(exp) || exp <= 0) {
      return { valid: false, reason: 'LINK_INVALID' };
    }
    const expected = this.signLink({ roomId: params.roomId, exp, linkId: params.linkId });
    // Comparación en tiempo constante: la firma es el secreto del enlace.
    const a = Buffer.from(expected);
    const b = Buffer.from(params.signature);
    if (a.length !== b.length) return { valid: false, reason: 'LINK_INVALID' };
    let diff = 0;
    for (let index = 0; index < a.length; index++) diff |= a[index]! ^ b[index]!;
    if (diff !== 0) return { valid: false, reason: 'LINK_INVALID' };
    if (exp <= (params.nowMs ?? Date.now())) return { valid: false, reason: 'LINK_EXPIRED' };
    return { valid: true };
  }

  private signLink(claims: SpectatorLinkClaims): string {
    return encodeBase64Url(
      hmacSha256Bytes(
        new TextEncoder().encode(this.config.sessionSecret),
        new TextEncoder().encode(`${claims.roomId}|${claims.exp}|${claims.linkId}`),
      ),
    );
  }

  // ------------------------------------------------------------------ decisión de acceso

  /**
   * Decide si `viewerUserId` puede mirar la mesa `roomId`, y con qué motivo.
   *
   * El orden de las comprobaciones importa y está pensado para no filtrar existencia: una mesa
   * privada sin permiso responde igual que una mesa inexistente (`ROOM_NOT_FOUND`), así no se
   * puede enumerar mesas privadas probando ids.
   */
  async decide(params: {
    readonly roomId: string;
    readonly viewerUserId: string;
    readonly viewerRole: string;
    readonly signedLink?: {
      readonly expires: string | undefined;
      readonly linkId: string | undefined;
      readonly signature: string | undefined;
    };
  }): Promise<{
    readonly decision: SpectatorPolicyDecision;
    readonly delaySeconds: number;
    readonly context: TableSpectatorContext | null;
    readonly source: 'TABLE' | 'TOURNAMENT' | 'LEAGUE' | 'NONE';
  }> {
    const delaySeconds = this.config.spectatorDefaultDelaySeconds;

    const aggregate = await this.lobbyRepository.getTableWithSeats(params.roomId);
    if (!aggregate) {
      return {
        decision: { allowed: false, denialReason: 'ROOM_NOT_FOUND' },
        delaySeconds,
        context: null,
        source: 'NONE',
      };
    }

    const context: TableSpectatorContext = {
      tableId: aggregate.row.id,
      ownerId: aggregate.row.ownerId,
      visibility: aggregate.row.visibility === 'PUBLIC' ? 'PUBLIC' : 'PRIVATE',
      status: aggregate.row.status,
      seatUserIds: aggregate.activeSeats
        .map((seat: { userId: string | null }) => seat.userId)
        .filter((userId): userId is string => Boolean(userId)),
    };

    // Un jugador de la mesa no se mira a sí mismo: sería abrir una segunda pantalla con el estado
    // de su compañero, que es exactamente la fuga que M10c tiene que impedir.
    if (context.seatUserIds.includes(params.viewerUserId)) {
      return {
        decision: { allowed: false, denialReason: 'SELF_SPECTATING' },
        delaySeconds,
        context,
        source: 'NONE',
      };
    }

    let policy: SpectatorPolicyDecision;
    try {
      policy = await this.resolvePolicy({
        context,
        viewerUserId: params.viewerUserId,
        viewerRole: params.viewerRole,
        signedLink: params.signedLink,
      });
    } catch (error) {
      if (error instanceof SpectatorPolicyDenied) {
        return {
          decision: { allowed: false, denialReason: 'ROOM_NOT_FOUND' },
          delaySeconds,
          context,
          source: 'NONE',
        };
      }
      throw error;
    }

    if (!policy.allowed) {
      // Privacidad: la negativa de una mesa privada no confirma que exista.
      const denial =
        policy.denialReason === 'PRIVATE_ROOM'
          ? ({ allowed: false, denialReason: 'ROOM_NOT_FOUND' } as const)
          : policy;
      return { decision: denial, delaySeconds, context, source: 'NONE' };
    }

    return {
      decision: policy,
      delaySeconds,
      context,
      source:
        policy.policy === 'TOURNAMENT'
          ? 'TOURNAMENT'
          : policy.policy === 'LEAGUE'
            ? 'LEAGUE'
            : 'TABLE',
    };
  }

  private async resolvePolicy(params: {
    readonly context: TableSpectatorContext;
    readonly viewerUserId: string;
    readonly viewerRole: string;
    readonly signedLink?: {
      readonly expires: string | undefined;
      readonly linkId: string | undefined;
      readonly signature: string | undefined;
    };
  }): Promise<SpectatorPolicyDecision> {
    const { context } = params;
    const isStaff = params.viewerRole === 'ADMIN' || params.viewerRole === 'MODERATOR';

    // 0) Sanción vigente: no mira. Va primero porque es la restricción más fuerte.
    if (!isStaff) {
      const sanctioned = await this.lobbyRepository.hasEffectiveSpectatorSanction(
        params.viewerUserId,
        new Date(),
      );
      if (sanctioned) return { allowed: false, denialReason: 'SUSPENDED' };
    }

    // 1) Bloqueo: si alguien de la mesa bloqueó a quien mira (o al revés), no se mira esa mesa.
    if (!isStaff) {
      const blocked = await this.isBlockedWithAnySeat(params.viewerUserId, context.seatUserIds);
      if (blocked) return { allowed: false, denialReason: 'PRIVATE_ROOM' };
    }

    // 2) Torneo o liga: el vínculo sala↔cruce vive acá, no en el `game-server`.
    const tournamentMatch = await this.findTournamentMatch(context.tableId);
    if (tournamentMatch) {
      await this.ensureOfficialTournamentOpen(tournamentMatch.tournamentId);
      return { allowed: true, policy: 'TOURNAMENT' };
    }
    const leagueMatch = await this.findLeagueMatch(context.tableId);
    if (leagueMatch) {
      const leagueIsOfficial = await this.ensureOfficialLeagueOpen(leagueMatch.leagueId);
      if (leagueIsOfficial) return { allowed: true, policy: 'LEAGUE' };
    }

    // 3) Mesa pública.
    if (context.visibility === 'PUBLIC') return { allowed: true, policy: 'PUBLIC_TABLE' };

    // 4) Mesa privada: dueño, staff, o enlace firmado vigente.
    if (context.ownerId === params.viewerUserId || isStaff) {
      return { allowed: true, policy: 'OWNER_PERMISSION' };
    }
    // Sólo cuenta como enlace si vino alguno de los tres parámetros: un objeto con los tres
    // campos en `undefined` es lo que llega cuando la mesa se consulta sin enlace, y tratarlo
    // como enlace vacío rechazaba mesas privadas legítimas del propio dueño.
    const hasLink =
      params.signedLink !== undefined &&
      Boolean(params.signedLink.expires || params.signedLink.linkId || params.signedLink.signature);
    if (params.signedLink && hasLink) {
      const verified = this.verifySignedLink({
        roomId: context.tableId,
        expires: params.signedLink.expires,
        linkId: params.signedLink.linkId,
        signature: params.signedLink.signature,
      });
      if (verified.valid) return { allowed: true, policy: 'SIGNED_LINK' };
      // Un enlace inválido tampoco confirma que la mesa exista: mismo motivo que una privada.
      return { allowed: false, denialReason: 'PRIVATE_ROOM' };
    }
    return { allowed: false, denialReason: 'PRIVATE_ROOM' };
  }

  private async isBlockedWithAnySeat(
    viewerUserId: string,
    seatUserIds: readonly string[],
  ): Promise<boolean> {
    for (const seatUserId of seatUserIds) {
      if (seatUserId === viewerUserId) continue;
      if (await this.lobbyRepository.isBlockedEitherDirection(viewerUserId, seatUserId))
        return true;
    }
    return false;
  }

  private async findTournamentMatch(
    tableId: string,
  ): Promise<{ readonly tournamentId: string } | null> {
    const found = await this.lobbyRepository.findTournamentMatchByRoomId(tableId);
    return found ? { tournamentId: found.tournamentId } : null;
  }

  private async findLeagueMatch(tableId: string): Promise<{ readonly leagueId: string } | null> {
    return this.lobbyRepository.findLeagueMatchByRoomId(tableId);
  }

  private async ensureOfficialTournamentOpen(tournamentId: string): Promise<void> {
    // Los torneos oficiales son públicos por definición (los crea el staff y se listan en el
    // calendario); los privados de club no se retransmiten.
    const tournament = await this.lobbyRepository.findTournamentVisibility(tournamentId);
    if (tournament?.visibility === 'PRIVATE') {
      throw new SpectatorPolicyDenied('PRIVATE_ROOM');
    }
  }

  private async ensureOfficialLeagueOpen(leagueId: string): Promise<boolean> {
    return this.lobbyRepository.isLeagueOfficial(leagueId);
  }

  /**
   * Motivo de acceso **independiente de quien mira**: público, torneo, liga o privada.
   *
   * Hace falta para reabrir la ventana de la mesa cuando el dueño toca sus ajustes sin degradar el
   * motivo: una mesa de un torneo oficial tiene que seguir siendo `TOURNAMENT` aunque la abra su
   * dueño, porque lo que la hace pública es el torneo y no el dueño.
   */
  async resolveBasePolicy(roomId: string): Promise<SpectatorAccessReason | null> {
    const aggregate = await this.lobbyRepository.getTableWithSeats(roomId);
    if (!aggregate) return null;
    const tournamentMatch = await this.lobbyRepository.findTournamentMatchByRoomId(roomId);
    if (tournamentMatch) {
      const tournament = await this.lobbyRepository.findTournamentVisibility(
        tournamentMatch.tournamentId,
      );
      if (tournament?.visibility !== 'PRIVATE') return 'TOURNAMENT';
    }
    const leagueMatch = await this.lobbyRepository.findLeagueMatchByRoomId(roomId);
    if (leagueMatch && (await this.lobbyRepository.isLeagueOfficial(leagueMatch.leagueId))) {
      return 'LEAGUE';
    }
    return aggregate.row.visibility === 'PUBLIC' ? 'PUBLIC_TABLE' : null;
  }

  // ------------------------------------------------------------------ apertura de la mesa

  /**
   * Aplica al `game-server` la ventana de espectadores que corresponde a una mesa.
   *
   * Se llama cuando la mesa se crea/actualiza y cuando el dueño cambia la política. Si la mesa no
   * debe tener espectadores, se cierra la ventana (`openToPublic: false`), no se deja abierta por
   * omisión: el valor por defecto es "nadie mira".
   */
  async applyToGameServer(input: {
    readonly roomId: string;
    readonly openToPublic: boolean;
    readonly policy: SpectatorAccessReason | null;
    readonly delaySeconds?: number;
  }): Promise<void> {
    const spec: SpectatorAccessSpec = {
      openToPublic: input.openToPublic,
      policy: input.openToPublic ? (input.policy ?? 'OWNER_PERMISSION') : null,
      delaySeconds: input.delaySeconds ?? this.config.spectatorDefaultDelaySeconds,
    };
    await this.provisioner.setSpectatorAccess(input.roomId, spec);
  }

  /** Quién está mirando la mesa, leído del `game-server` (fuente de verdad de la presencia). */
  async readPresence(roomId: string): Promise<{
    count: number;
    maxSpectators: number;
    spectators: Array<{
      spectatorId: string;
      nickname: string | null;
      joinedAt: string;
      policy: SpectatorAccessReason;
    }>;
  }> {
    const described = await this.provisioner.describeSpectators(roomId);
    return {
      count: described?.count ?? 0,
      maxSpectators: described?.maxSpectators ?? SPECTATOR_MAX_PER_ROOM,
      spectators: described?.spectators ?? [],
    };
  }

  /** Retraso configurado por el producto (por defecto 60 s). */
  get defaultDelaySeconds(): number {
    return this.config.spectatorDefaultDelaySeconds;
  }
}

/** Excepción interna para cortar la resolución de política sin envolverla en HTTP. */
class SpectatorPolicyDenied extends Error {
  constructor(readonly denialReason: SpectatorDenialCode) {
    super(denialReason);
  }
}
