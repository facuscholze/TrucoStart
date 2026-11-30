import {
  QUICK_CHAT_PHRASES,
  SPECTATOR_CHAT_PHRASE_IDS,
  type SpectatorChatPhraseId,
} from '@truco/shared';
import { messagesEsAr } from '../../i18n/messages.es-AR.js';
import type { UseSpectatorRoomResult } from './useSpectatorRoom.js';

/**
 * Vista de espectador.
 *
 * Muestra **sólo** lo que llega en el snapshot: asientos (ocupación, apodo, equipo), cartas ya
 * jugadas y cantos. No hay un lugar en el componente donde poner cartas propias o ajenas, porque
 * el contrato no las trae.
 *
 * Diseñada para 360 px: una columna, texto de 14–16 px, sin scroll horizontal. El indicador del
 * retraso es lo primero que se lee: el espectador tiene que saber que está mirando el pasado.
 */

const copy = messagesEsAr.espectador;

export interface SpectatorViewProps {
  readonly roomId: string;
  readonly room: UseSpectatorRoomResult;
  readonly onExit: () => void;
}

export function SpectatorView({ roomId, room, onExit }: SpectatorViewProps): JSX.Element {
  const { status, snapshot, delaySeconds, denialReason, closedReason, chatMessages, sendChat } =
    room;

  return (
    <main
      className="min-h-screen w-full overflow-x-hidden bg-surface px-3 py-4 text-ivory sm:px-6"
      aria-labelledby="espectador-heading"
      data-testid="espectador-vista"
    >
      <header className="mx-auto flex w-full max-w-3xl flex-col gap-2">
        <p className="text-xs uppercase tracking-wide text-white/60">{copy.badge}</p>
        <h1 id="espectador-heading" className="text-xl font-semibold sm:text-2xl">
          {copy.title}
        </h1>
        {/*
          El retraso va arriba y con texto, no sólo con un ícono: es la información que evita que
          alguien crea que está viendo la partida en vivo (y que intente usarla para soplar).
        */}
        <p
          className="rounded-md border border-white/20 bg-black/30 px-3 py-2 text-sm text-ivory"
          data-testid="espectador-retraso"
          role="note"
        >
          {copy.delayNotice(delaySeconds)}
        </p>
        <p className="break-all text-xs text-white/60">{copy.roomLabel(roomId)}</p>
      </header>

      {status === 'denied' && (
        <section
          className="mx-auto mt-6 w-full max-w-3xl rounded-lg border border-white/20 bg-black/30 p-4"
          role="alert"
          data-testid="espectador-denegado"
        >
          <h2 className="text-lg font-semibold">{copy.deniedTitle}</h2>
          <p className="mt-1 text-sm text-white/70">{copy.deniedBody}</p>
          {denialReason && (
            <p className="mt-2 text-xs text-white/60">{copy.deniedReason(denialReason)}</p>
          )}
          <button
            type="button"
            onClick={onExit}
            className="mt-4 min-h-11 rounded-md border border-white/30 px-4 py-2 text-sm font-semibold"
          >
            {copy.exitCta}
          </button>
        </section>
      )}

      {status !== 'denied' && (
        <section className="mx-auto mt-5 w-full max-w-3xl space-y-4">
          {!snapshot && (
            <p className="text-sm text-white/70" role="status">
              {copy.waitingSnapshot}
            </p>
          )}

          {snapshot && (
            <>
              <div
                className="rounded-lg border border-white/20 bg-black/30 p-3"
                data-testid="espectador-tanteador"
              >
                <h2 className="text-base font-semibold">{copy.scoreTitle}</h2>
                <ul className="mt-2 flex flex-wrap gap-3 text-sm">
                  {Object.entries(snapshot.scoresByTeam).map(([team, score]) => (
                    <li key={team} className="rounded bg-white/10 px-2 py-1">
                      {copy.teamLabel(team)}: <strong>{score}</strong>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-white/60">
                  {copy.handLabel(snapshot.handNumber)}
                  {snapshot.status === 'FINISHED' ? ` · ${copy.finishedLabel}` : ''}
                </p>
              </div>

              <div className="rounded-lg border border-white/20 bg-black/30 p-3">
                <h2 className="text-base font-semibold">{copy.seatsTitle}</h2>
                <ul className="mt-2 space-y-2 text-sm">
                  {snapshot.seats.map((seat) => (
                    <li
                      key={seat.seat}
                      className="flex flex-wrap items-center justify-between gap-2 rounded bg-white/5 px-2 py-1"
                    >
                      <span className="min-w-0 truncate">
                        {seat.nickname ?? copy.emptySeat} · {copy.teamLabel(String(seat.team))}
                      </span>
                      <span className="text-xs text-white/60">
                        {copy.cardsLeft(seat.remainingCardCount)}
                        {seat.folded ? ` · ${copy.foldedLabel}` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="rounded-lg border border-white/20 bg-black/30 p-3">
                <h2 className="text-base font-semibold">{copy.playsTitle}</h2>
                {snapshot.plays.length === 0 ? (
                  <p className="mt-2 text-sm text-white/70">{copy.noPlays}</p>
                ) : (
                  <ul className="mt-2 space-y-1 text-sm" data-testid="espectador-jugadas">
                    {snapshot.plays.map((play, index) => (
                      <li key={`${play.roundIndex}-${play.seat}-${index}`}>
                        {copy.playLabel(
                          play.roundIndex + 1,
                          play.seat,
                          play.card.rank,
                          play.card.suit,
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {snapshot.calls.length > 0 && (
                <div className="rounded-lg border border-white/20 bg-black/30 p-3">
                  <h2 className="text-base font-semibold">{copy.callsTitle}</h2>
                  <ul className="mt-2 space-y-1 text-sm">
                    {snapshot.calls.map((call, index) => (
                      <li key={`${call.family}-${index}`}>
                        {copy.callLabel(call.family, call.seat, call.bid)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}

          <div className="rounded-lg border border-white/20 bg-black/30 p-3">
            <h2 className="text-base font-semibold">{copy.chatTitle}</h2>
            <p className="mt-1 text-xs text-white/60">{copy.chatHint}</p>
            <ul className="mt-2 space-y-1 text-sm" data-testid="espectador-chat">
              {chatMessages.map((message) => (
                <li key={message.id}>
                  <strong>{message.nickname}:</strong> {message.text}
                </li>
              ))}
            </ul>
            <div className="mt-3 flex flex-wrap gap-2">
              {QUICK_CHAT_PHRASES.filter((phrase) =>
                (SPECTATOR_CHAT_PHRASE_IDS as readonly string[]).includes(phrase.id),
              ).map((phrase) => (
                <button
                  key={phrase.id}
                  type="button"
                  onClick={() => sendChat(phrase.id as SpectatorChatPhraseId)}
                  className="min-h-11 rounded-md border border-white/30 px-3 py-1 text-sm"
                >
                  {phrase.text}
                </button>
              ))}
            </div>
          </div>

          {status === 'closed' && (
            <p className="text-sm text-white/70" role="status" data-testid="espectador-cerrado">
              {copy.closedNotice(closedReason ?? 'ROOM_CLOSED')}
            </p>
          )}

          <button
            type="button"
            onClick={onExit}
            className="min-h-11 w-full rounded-md border border-white/30 px-4 py-2 text-sm font-semibold sm:w-auto"
          >
            {copy.exitCta}
          </button>
        </section>
      )}
    </main>
  );
}
