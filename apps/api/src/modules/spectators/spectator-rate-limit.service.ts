import { Inject, Injectable } from '@nestjs/common';
import { DomainApiException } from '../../common/api-exception.js';
import {
  RATE_LIMIT_STORE,
  type RateLimitStore,
} from '../../common/rate-limit/rate-limit-store.interface.js';

/**
 * Cuotas HTTP propias de espectadores (M10c).
 *
 * No reutiliza `HttpAuthRateLimiter` a propósito: ese se construye con un factory en `AuthModule`
 * y sus cuotas son las de login/registro. Acá hacen falta números más bajos (cada consulta de
 * acceso puede abrir una transmisión) y un motivo de 429 distinto. El almacén sí es el mismo
 * (`RATE_LIMIT_STORE`, global: Redis en producción, memoria en tests).
 */
@Injectable()
export class SpectatorRateLimitService {
  constructor(@Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore) {}

  async enforce(params: {
    readonly group: string;
    readonly ip: string;
    readonly userId: string;
    readonly maxPerWindow: number;
    readonly windowMs?: number;
  }): Promise<void> {
    const windowMs = params.windowMs ?? 60_000;
    const ipResult = await this.store.consumeWindow(
      `${params.group}:ip:${params.ip}`,
      params.maxPerWindow,
      windowMs,
    );
    if (!ipResult.allowed) {
      throw new DomainApiException(
        429,
        'RATE_LIMITED',
        'Demasiadas solicitudes de espectador desde esta conexión. Esperá un momento.',
        { scope: 'ip', retryAfterMs: ipResult.retryAfterMs },
      );
    }
    const accountResult = await this.store.consumeWindow(
      `${params.group}:user:${params.userId}`,
      params.maxPerWindow,
      windowMs,
    );
    if (!accountResult.allowed) {
      throw new DomainApiException(
        429,
        'RATE_LIMITED',
        'Demasiadas solicitudes de espectador para tu cuenta. Esperá un momento.',
        { scope: 'account', retryAfterMs: accountResult.retryAfterMs },
      );
    }
  }
}
