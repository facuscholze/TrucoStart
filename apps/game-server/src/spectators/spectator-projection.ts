import type { GameState } from '@truco/engine';
import type { GameMode, RulesetCode, SpectatorSnapshot, TableStatus } from '@truco/shared';

/**
 * Proyección de una partida hacia un espectador.
 *
 * **Es la única función que puede producir lo que ve un espectador**, y por eso vive aislada y se
 * testea sola. Reglas que respeta, en orden de importancia:
 *
 * 1. Nunca lee `initialHandsBySeat` ni `remainingHandsBySeat`. Las cartas que salen de acá son
 *    únicamente las de `completedRounds[].plays` y `currentRoundPlays`: cartas **ya jugadas**,
 *    que todo el mundo en la mesa ya vio.
 * 2. No proyecta `signalsSentThisHand`: las señas son del equipo y no se retransmiten.
 * 3. No expone `envidoChain.acceptedStaticPoints` ni `declinedPoints` mientras la mano no cerró:
 *    el puntaje del envido es información del que cantó. Sí expone **qué** se cantó y quién.
 * 4. `remainingCardCount` es el número de cartas que le quedan a cada asiento, no cuáles.
 *
 * El retraso no lo aplica esta función: se aplica entregando el estado **viejo** (el que había
 * hace `delaySeconds`). Acá sólo se decide qué campos son públicos.
 */
export interface SpectatorProjectionInput {
  readonly roomId: string;
  readonly mode: GameMode;
  readonly rulesetCode: RulesetCode | string;
  readonly status: TableStatus;
  readonly matchId: string | null;
  readonly delaySeconds: number;
  readonly state: GameState | null;
  /** Apodos por asiento; `null` mientras no se conozcan. */
  readonly nicknamesBySeat: ReadonlyMap<number, string | null>;
  /** Bots por asiento (mesas de práctica o de reemplazo). */
  readonly isBotBySeat?: ReadonlyMap<number, boolean>;
  /** Conectados por asiento, tal como los ve la sala. */
  readonly connectedBySeat?: ReadonlyMap<number, boolean>;
}

/** Estados de la cadena de envido/flor que se consideran «ya resueltos» para el público. */
function callResolution(
  status: 'OPEN' | 'PENDING' | 'RESOLVED' | 'CLOSED' | null | undefined,
): 'PENDING' | 'ACCEPTED' | 'DECLINED' | null {
  if (!status) return null;
  if (status === 'PENDING') return 'PENDING';
  if (status === 'RESOLVED') return 'ACCEPTED';
  if (status === 'CLOSED') return 'DECLINED';
  return null;
}

export function projectStateForSpectator(input: SpectatorProjectionInput): SpectatorSnapshot {
  const { state } = input;
  const delaySeconds = input.delaySeconds;

  if (!state) {
    // Mesa todavía sin repartir: se describe lo mínimo para que la pantalla no quede vacía y no se
    // invente nada (ni asientos con cartas ni marcadores).
    return {
      roomId: input.roomId,
      matchId: input.matchId,
      mode: input.mode,
      rulesetCode: String(input.rulesetCode),
      targetScore: 30,
      status: input.status,
      handNumber: 0,
      manoSeat: null,
      activeSeat: null,
      scoresByTeam: {},
      seats: [],
      plays: [],
      calls: [],
      delaySeconds,
    };
  }

  const foldedSeats = new Set(state.hand.foldedSeats);
  const plays = [
    // Sólo cartas jugadas: vueltas cerradas y la vuelta en curso, que también es pública.
    ...state.hand.completedRounds.flatMap((round) =>
      round.plays.map((play) => ({
        roundIndex: round.roundIndex,
        seat: play.seat,
        team: state.seats[play.seat]?.team ?? 0,
        card: play.card,
      })),
    ),
    ...state.hand.currentRoundPlays.map((play) => ({
      roundIndex: state.hand.currentRoundIndex,
      seat: play.seat,
      team: state.seats[play.seat]?.team ?? 0,
      card: play.card,
    })),
  ];

  const calls: SpectatorSnapshot['calls'] = [];
  if (state.hand.envidoChain) {
    calls.push({
      family: 'ENVIDO',
      seat: state.hand.envidoChain.lastCallerSeat,
      bid: state.hand.envidoChain.bids[state.hand.envidoChain.bids.length - 1] ?? 'ENVIDO',
      resolved: callResolution(state.hand.envidoStatus),
    });
  }
  if (state.hand.florChain) {
    calls.push({
      family: 'FLOR',
      seat: state.hand.florChain.lastCallerSeat,
      bid: state.hand.florChain.bids[state.hand.florChain.bids.length - 1] ?? 'FLOR',
      resolved: callResolution(state.hand.florStatus),
    });
  }
  const pendingTruco = state.hand.truco.pending;
  if (state.hand.truco.acceptedBid || pendingTruco) {
    calls.push({
      family: 'TRUCO',
      seat: pendingTruco?.callerSeat ?? 0,
      bid: pendingTruco?.bid ?? state.hand.truco.acceptedBid ?? 'TRUCO',
      resolved: pendingTruco ? 'PENDING' : state.hand.truco.acceptedBid ? 'ACCEPTED' : null,
    });
  }

  return {
    roomId: input.roomId,
    matchId: input.matchId,
    mode: input.mode,
    rulesetCode: String(input.rulesetCode),
    targetScore: state.ruleset.targetScore,
    status: input.status,
    handNumber: state.hand.handNumber,
    manoSeat: state.hand.manoSeat,
    activeSeat: state.hand.activeSeat,
    scoresByTeam: Object.fromEntries(
      Object.entries(state.scoresByTeam).map(([team, score]) => [team, Number(score)]),
    ),
    seats: state.seats.map((seat) => ({
      seat: seat.seat,
      team: seat.team,
      nickname: input.nicknamesBySeat.get(seat.seat) ?? null,
      isBot: input.isBotBySeat?.get(seat.seat) ?? false,
      connected: input.connectedBySeat?.get(seat.seat) ?? true,
      folded: foldedSeats.has(seat.seat),
      // Cuántas le quedan, no cuáles. Es el dato que la mesa muestra en el dorso de cada carta.
      remainingCardCount: state.hand.remainingHandsBySeat[seat.seat]?.length ?? 0,
    })),
    plays,
    calls,
    delaySeconds,
  };
}
