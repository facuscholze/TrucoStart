import type { SpectatorSnapshot } from '@truco/shared';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SpectatorView } from '../src/features/espectador/SpectatorView.js';
import type { UseSpectatorRoomResult } from '../src/features/espectador/useSpectatorRoom.js';

/**
 * M10c — vista de espectador en la web.
 *
 * Lo que se prueba acá no es que «se vea lindo»: es que (1) el retraso esté siempre a la vista con
 * texto, (2) no haya en el árbol del DOM ninguna carta que no se haya jugado, y (3) el chat sólo
 * ofrezca frases de la lista, sin campo de texto libre.
 */

afterEach(() => cleanup());

function snapshot(overrides: Partial<SpectatorSnapshot> = {}): SpectatorSnapshot {
  return {
    roomId: 'mesa-1v1-abc',
    matchId: 'match-1',
    mode: '1v1',
    rulesetCode: 'ar-corto-15-v1',
    targetScore: 15,
    status: 'IN_GAME',
    handNumber: 2,
    manoSeat: 0,
    activeSeat: 1,
    scoresByTeam: { '0': 7, '1': 4 },
    seats: [
      {
        seat: 0,
        team: 0,
        nickname: 'Martín',
        isBot: false,
        connected: true,
        folded: false,
        remainingCardCount: 2,
      },
      {
        seat: 1,
        team: 1,
        nickname: 'Sofía',
        isBot: false,
        connected: true,
        folded: false,
        remainingCardCount: 1,
      },
    ],
    plays: [
      { roundIndex: 0, seat: 0, team: 0, card: { id: '7-espadas', rank: 7, suit: 'espadas' } },
    ],
    calls: [{ family: 'ENVIDO', seat: 0, bid: 'ENVIDO', resolved: 'ACCEPTED' }],
    delaySeconds: 60,
    ...overrides,
  };
}

function room(overrides: Partial<UseSpectatorRoomResult> = {}): UseSpectatorRoomResult {
  return {
    status: 'live',
    snapshot: snapshot(),
    delaySeconds: 60,
    denialReason: null,
    closedReason: null,
    chatMessages: [],
    sendChat: vi.fn(),
    ...overrides,
  };
}

describe('M10c vista de espectador', () => {
  it('muestra el retraso con texto, no sólo con un ícono', () => {
    render(<SpectatorView roomId="mesa-1v1-abc" room={room()} onExit={() => undefined} />);
    const notice = screen.getByTestId('espectador-retraso');
    expect(notice.textContent).toContain('60 segundos');
    expect(notice.textContent?.toLowerCase()).toContain('cartas de la mano');
  });

  it('no hay en el DOM ninguna carta que no se haya jugado', () => {
    const current = snapshot();
    render(
      <SpectatorView
        roomId="mesa-1v1-abc"
        room={room({ snapshot: current })}
        onExit={() => undefined}
      />,
    );

    const plays = screen.getByTestId('espectador-jugadas');
    expect(plays.textContent).toContain('7 de espadas');

    // Sólo se nombran las cartas jugadas: dos cartas en mano y una, y no se sabe cuáles son.
    const body = document.body.textContent ?? '';
    // Formato del producto: «7 de espadas». Se cuentan las menciones y se exige exactamente una,
    // la de la carta jugada.
    const cardMentions = body.match(/(?:\d{1,2}) de (?:espadas|bastos|oros|copas)/g) ?? [];
    expect(cardMentions).toEqual(['7 de espadas']);
    expect(body).toContain('2 carta(s) en mano');
    expect(body).toContain('1 carta(s) en mano');
    // Ni la palabra de un campo privado ni textos de la vista de jugador.
    for (const forbidden of ['Mis cartas', 'Tu mano', 'Seña', 'signals']) {
      expect(body).not.toContain(forbidden);
    }
  });

  it('el chat sólo ofrece frases predefinidas y no hay campo de texto libre', async () => {
    const sendChat = vi.fn();
    render(
      <SpectatorView roomId="mesa-1v1-abc" room={room({ sendChat })} onExit={() => undefined} />,
    );
    const chat = screen.getByTestId('espectador-chat').parentElement!;
    expect(within(chat).queryByRole('textbox')).toBeNull();

    const buttons = within(chat).getAllByRole('button');
    expect(buttons.length).toBeGreaterThan(0);
    await userEvent.click(buttons[0]!);
    expect(sendChat).toHaveBeenCalledTimes(1);
    // La frase de equipo del chat de la mesa no está disponible para espectadores.
    expect(buttons.map((button) => button.textContent)).not.toContain('Voy al pie, compañero.');
  });

  it('explica la negativa sin revelar nada de la mesa', () => {
    render(
      <SpectatorView
        roomId="mesa-1v1-abc"
        room={room({ status: 'denied', snapshot: null, denialReason: 'ROOM_NOT_FOUND' })}
        onExit={() => undefined}
      />,
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('No podés mirar esta mesa');
    expect(alert.textContent).toContain('permiso del dueño');
    expect(screen.queryByTestId('espectador-jugadas')).toBeNull();
  });

  it('avisa cuando la transmisión se cerró y ofrece volver', async () => {
    const onExit = vi.fn();
    render(
      <SpectatorView
        roomId="mesa-1v1-abc"
        room={room({ status: 'closed', closedReason: 'MATCH_FINISHED' })}
        onExit={onExit}
      />,
    );
    expect(screen.getByTestId('espectador-cerrado').textContent).toContain('La partida terminó');
    await userEvent.click(screen.getByRole('button', { name: 'Volver al lobby' }));
    expect(onExit).toHaveBeenCalled();
  });
});
