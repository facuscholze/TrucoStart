import { Injectable } from '@nestjs/common';

/** Datos mínimos de una partida terminada que sirven para cerrar un cruce de torneo. */
export interface CompletedMatchInfo {
  /** Sala (= tabla) donde se jugó; es la misma que el torneo guardó en su cruce. */
  readonly roomId: string;
  readonly matchId: string;
  /**
   * Cuentas del equipo que ganó en la mesa. El resultado se acredita por cuenta y no por número
   * de equipo: el equipo 0 de la mesa no es el local del cruce (ISSUE-040).
   */
  readonly winnerUserIds: readonly string[];
  readonly endedAt: Date;
}

/** Cierra el cruce de esa sala, si era suyo. Devuelve `false` cuando la sala no es un cruce. */
export type MatchCompletionHandler = (info: CompletedMatchInfo) => Promise<boolean>;

/**
 * Puente entre el lobby y los torneos.
 *
 * El lobby sabe cuándo termina una partida; los torneos saben qué hacer con ella. Si el
 * lobby importara el módulo de torneos habría un ciclo (torneos importa el lobby para
 * aprovisionar la sala de cada cruce), y el `forwardRef` no lo resuelve porque
 * `TournamentsModule` es dinámico: la referencia de clase apunta a los metadatos vacíos.
 *
 * Por eso el lobby sólo conoce esta interfaz y cada módulo de competencia se anota al
 * arrancar. El grafo de dependencias queda en una sola dirección.
 *
 * Es una **lista** y no un único manejador: torneos y ligas tienen cruces con el mismo
 * `room_id` como referencia y los dos quieren enterarse. Con un solo lugar, el módulo que se
 * registraba último dejaba al otro sin resultados: la partida se jugaba, quedaba persistida y
 * la tabla de la liga no se movía nunca. Lo detectó el E2E de ligas; el ADR-031 ya había
 * anotado que un segundo interesado convertía el puente en lista.
 */
@Injectable()
export class MatchCompletionBridge {
  private readonly handlers: MatchCompletionHandler[] = [];

  /**
   * Lo llama cada módulo de competencia al construirse, antes de que el lobby consuma eventos.
   *
   * Registrar dos veces el mismo manejador no duplica el aviso, y un módulo que se destruye
   * puede darse de baja con `unregister` para no quedar apuntando a un servicio cerrado.
   */
  register(handler: MatchCompletionHandler): void {
    if (!this.handlers.includes(handler)) this.handlers.push(handler);
  }

  unregister(handler: MatchCompletionHandler): void {
    const index = this.handlers.indexOf(handler);
    if (index >= 0) this.handlers.splice(index, 1);
  }

  /** Cuántos módulos están escuchando (pruebas del cableado del arranque). */
  get listenerCount(): number {
    return this.handlers.length;
  }

  /**
   * Avisa a **todos** los que escuchan y devuelve `true` si alguno se hizo cargo de la sala.
   *
   * Un manejador que falla no impide avisar a los demás ni se propaga: el resultado de la
   * partida ya está persistido y el cierre del cruce se puede reintentar sin duplicar nada
   * (es idempotente por `matchId`). Si un torneo y una liga apuntaran a la misma sala —no
   * puede pasar, cada cruce aprovisiona la suya—, el primero que la reconoce responde y el
   * otro simplemente no la encuentra.
   */
  async complete(info: CompletedMatchInfo): Promise<boolean> {
    let handled = false;
    for (const handler of [...this.handlers]) {
      try {
        if (await handler(info)) handled = true;
      } catch {
        // El manejador ya registra su propio error; acá sólo se sigue con el siguiente.
      }
    }
    return handled;
  }
}
