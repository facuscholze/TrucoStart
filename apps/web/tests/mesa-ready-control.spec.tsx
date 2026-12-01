import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RoomSeatInfo } from '@truco/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GameTableView } from '../src/features/mesa/GameTableView.js';
import { messagesEsAr } from '../src/i18n/messages.es-AR.js';

/**
 * El «listo» de la mesa, como control de interfaz.
 *
 * El E2E de ligas tuvo dos `TimeoutError` seguidos esperando la mano porque el botón **se
 * renombraba a sí mismo** al apretarlo: un localizador por nombre dejaba de encontrarlo y un
 * segundo toque podía mandar `ready: true` otra vez sin que se viera nada en pantalla. El arreglo
 * no es del test: es del control. Este archivo fija el contrato nuevo.
 *
 * 1. Mientras no hay confirmación del servidor hay **un botón** con el texto «¡Estoy listo!».
 * 2. Después de confirmado, ese botón **desaparece** y queda un cartel `role="status"` con el
 *    estado y un `aria-label` propio: no hay ningún control que pueda deshacer el estado.
 * 3. Un toque mientras el envío está en curso no manda dos mensajes.
 * 4. Sin conexión el botón está deshabilitado y la pantalla lo explica.
 */

afterEach(() => cleanup());

const SEATS_UNREADY: readonly RoomSeatInfo[] = [
  {
    seat: 0,
    team: 0,
    userId: '01950000-0000-7000-8000-000000000001',
    nickname: 'FacuCordoba',
    ready: false,
    connected: true,
    isBot: false,
  },
  {
    seat: 1,
    team: 1,
    userId: '01950000-0000-7000-8000-000000000002',
    nickname: 'RivalNorte',
    ready: false,
    connected: true,
    isBot: false,
  },
];

const SEATS_READY = SEATS_UNREADY.map((seat) =>
  seat.seat === 0 ? { ...seat, ready: true } : seat,
);

function renderWaitingTable(options: {
  readonly seats: readonly RoomSeatInfo[];
  readonly connectionStatus?: 'connected' | 'reconnecting';
  readonly onMarkReady?: (ready: boolean) => void;
}) {
  return render(
    <GameTableView
      roomId="room-ready-control"
      connectionStatus={options.connectionStatus ?? 'connected'}
      tableStatus="WAITING"
      seats={options.seats}
      myUserId="01950000-0000-7000-8000-000000000001"
      view={null}
      seedCommitment={null}
      turnDeadlineMs={null}
      isTurnWarning={false}
      peerGraceDeadlinesBySeat={new Map()}
      speechBubblesBySeat={new Map()}
      eventFeed={[]}
      matchEnded={null}
      toastMessage={null}
      onDismissToast={() => undefined}
      onMarkReady={options.onMarkReady ?? (() => undefined)}
      onPlayCard={() => undefined}
      onCallBid={() => undefined}
      onRespondCall={() => undefined}
      onFoldHand={() => undefined}
      onSendSignal={() => undefined}
      onSendQuickChat={() => undefined}
      onRequestRematch={() => undefined}
      onLeaveTable={() => undefined}
    />,
  );
}

describe('mesa · control de «listo»', () => {
  it('ofrece un único botón «¡Estoy listo!» mientras el servidor no confirma', () => {
    renderWaitingTable({ seats: SEATS_UNREADY });

    const button = screen.getByRole('button', { name: messagesEsAr.mesa.markReadyCta });
    expect((button as HTMLButtonElement).disabled).toBe(false);
    expect(button.textContent).toContain(messagesEsAr.mesa.markReadyCta);
    // Todavía no hay cartel de confirmación.
    expect(screen.queryByRole('status', { name: messagesEsAr.mesa.readyConfirmedAria })).toBeNull();
  });

  it('al confirmar el servidor el botón desaparece y queda un cartel de estado', () => {
    renderWaitingTable({ seats: SEATS_READY });

    const confirmation = screen.getByRole('status', { name: messagesEsAr.mesa.readyConfirmedAria });
    expect(confirmation.textContent).toContain(messagesEsAr.mesa.readyConfirmedLabel);
    // No hay ningún botón al que un segundo toque pueda pedirle que deshaga el estado.
    expect(screen.queryByRole('button', { name: messagesEsAr.mesa.markReadyCta })).toBeNull();
    expect(screen.queryByRole('button', { name: /listo/i })).toBeNull();
  });

  it('marca el envío como pendiente y no duplica el mensaje con un doble toque', async () => {
    const onMarkReady = vi.fn();
    const user = userEvent.setup();
    renderWaitingTable({ seats: SEATS_UNREADY, onMarkReady });

    const button = screen.getByRole('button', { name: messagesEsAr.mesa.markReadyCta });
    await user.dblClick(button);

    // El servidor todavía no confirmó: el estado sigue pendiente pero el mensaje se mandó una vez.
    expect(onMarkReady).toHaveBeenCalledTimes(1);
    expect(onMarkReady).toHaveBeenCalledWith(true);
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(button.getAttribute('aria-busy')).toBe('true');
  });

  it('sin conexión el botón está deshabilitado y la pantalla explica por qué', () => {
    renderWaitingTable({ seats: SEATS_UNREADY, connectionStatus: 'reconnecting' });

    const button = screen.getByRole('button', { name: messagesEsAr.mesa.markReadyCta });
    expect((button as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(messagesEsAr.mesa.readyOfflineHint)).toBeTruthy();
  });

  it('el cartel de confirmación se anuncia solo (aria-live) y no es un control', () => {
    renderWaitingTable({ seats: SEATS_READY });

    const confirmation = screen.getByRole('status', { name: messagesEsAr.mesa.readyConfirmedAria });
    expect(confirmation.getAttribute('aria-live')).toBe('polite');
    expect(confirmation.tagName).not.toBe('BUTTON');
  });
});
