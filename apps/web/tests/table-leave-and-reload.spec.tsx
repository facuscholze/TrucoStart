import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { RoomSeatInfo, TableDetailResponse } from '@truco/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LiveMesaRoute } from '../src/features/mesa/LiveMesaRoute.js';
import { WaitingRoomScreen } from '../src/features/waiting-room/WaitingRoomScreen.js';
import { messagesEsAr } from '../src/i18n/messages.es-AR.js';
import type * as ApiClientModule from '../src/lib/api-client.js';

const TABLE_ID = '01950000-0000-7000-8000-00000000aaaa';
const ME = '01950000-0000-7000-8000-000000000001';
const RIVAL = '01950000-0000-7000-8000-000000000002';

const api = vi.hoisted(() => ({
  getTableDetail: vi.fn(),
  leaveTable: vi.fn(),
}));
const live = vi.hoisted(() => ({ seats: [] as readonly unknown[] }));

vi.mock('../src/lib/api-client.js', async (importOriginal) => ({
  ...(await importOriginal<typeof ApiClientModule>()),
  getTableDetailRequest: api.getTableDetail,
  leaveTableRequest: api.leaveTable,
}));

vi.mock('../src/features/mesa/useLiveGameRoom.js', () => {
  const noop = () => undefined;
  return {
    useLiveGameRoom: () => ({
      roomId: '01950000-0000-7000-8000-00000000aaaa',
      joinCode: null,
      connectionStatus: 'connected',
      tableStatus: 'WAITING',
      seats: live.seats,
      myUserId: '01950000-0000-7000-8000-000000000001',
      view: null,
      seedCommitment: null,
      turnDeadlineMs: null,
      isTurnWarning: false,
      peerGraceDeadlinesBySeat: new Map(),
      speechBubblesBySeat: new Map(),
      eventFeed: [],
      matchEnded: null,
      matchId: null,
      mutedUntil: null,
      toastMessage: null,
      practiceHint: null,
      onDismissHint: noop,
      onRequestHint: noop,
      onDismissToast: noop,
      onRetryConnect: noop,
      onMarkReady: noop,
      onPlayCard: noop,
      onCallBid: noop,
      onRespondCall: noop,
      onFoldHand: noop,
      onSendSignal: noop,
      onSendQuickChat: noop,
      onRequestRematch: noop,
    }),
  };
});

function seat(index: number, userId: string | null): RoomSeatInfo {
  return {
    seat: index,
    team: index % 2,
    userId,
    nickname: userId ? `Jugador${index}` : null,
    ready: false,
    connected: userId !== null,
    isBot: false,
  };
}

/** La API devuelve un objeto nuevo en cada pedido, igual que un `fetch` real. */
function detail(
  occupiedSeats: number,
  entry: TableDetailResponse['entry'] = 'BY_CODE',
): TableDetailResponse {
  return {
    id: TABLE_ID,
    roomId: TABLE_ID,
    entry,
    joinCode: entry === 'BY_CODE' ? 'ABC234' : null,
    mode: '1v1',
    status: 'WAITING',
    visibility: 'PRIVATE',
    targetScore: 30,
    flor: true,
    rulesetCode: 'ar-standard-v1',
    turnTimeoutMs: 30_000,
    maxSeats: 2,
    occupiedSeats,
    mySeat: 0,
    isOwner: true,
    isPractice: false,
    isSpectatingAllowed: false,
    createdAt: new Date(0).toISOString(),
    seats: [
      { seat: 0, team: 0, occupied: true, userId: ME, nickname: 'Yo', isOwner: true, isSelf: true },
    ],
  } as unknown as TableDetailResponse;
}

const currentUser = { id: ME, nickname: 'Yo', isGuest: false } as never;

// Estables, como en `App` (que los envuelve en `useCallback`).
const noop = () => undefined;

function waitingRoom() {
  return (
    <WaitingRoomScreen
      tableId={TABLE_ID}
      currentUser={currentUser}
      onSessionChanged={noop}
      onNavigate={noop}
    />
  );
}

// `act` asíncrono vacía renders, efectos y respuestas resueltas hasta que no queda trabajo.
const settle = () => act(async () => {});

beforeEach(() => {
  api.getTableDetail.mockReset();
  api.leaveTable.mockReset().mockResolvedValue({ left: true });
});

afterEach(() => cleanup());

describe('sala de espera · recarga del detalle', () => {
  it('con un asiento libre pide el detalle una cantidad acotada de veces', async () => {
    live.seats = [seat(0, ME), seat(1, null)];
    api.getTableDetail.mockImplementation(async () => detail(1));

    render(waitingRoom());
    await settle();

    expect(api.getTableDetail.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('con un bot que la base no cuenta tampoco entra en bucle', async () => {
    live.seats = [seat(0, ME), { ...seat(1, RIVAL), isBot: true }];
    api.getTableDetail.mockImplementation(async () => detail(1));

    render(waitingRoom());
    await settle();

    expect(api.getTableDetail.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('vuelve a pedir el detalle cuando cambia quién está sentado', async () => {
    live.seats = [seat(0, ME), seat(1, null)];
    api.getTableDetail.mockImplementation(async () => detail(1));
    const view = render(waitingRoom());
    await settle();
    const before = api.getTableDetail.mock.calls.length;

    live.seats = [seat(0, ME), seat(1, RIVAL)];
    view.rerender(waitingRoom());
    await settle();

    expect(api.getTableDetail.mock.calls.length).toBe(before + 1);
  });
});

describe('sala de espera · invitar amigos (ISSUE-057)', () => {
  const inviteHeading = () =>
    screen.queryByRole('heading', { name: messagesEsAr.social.tableInviteFriendsHeading });

  it('la ofrece en una mesa del lobby con un asiento libre', async () => {
    live.seats = [seat(0, ME), seat(1, null)];
    api.getTableDetail.mockImplementation(async () => detail(1, 'BY_CODE'));
    render(waitingRoom());
    await settle();

    expect(inviteHeading()).not.toBeNull();
  });

  it('no la ofrece en una mesa que sentó el sistema, aunque tenga un asiento libre', async () => {
    live.seats = [seat(0, ME), seat(1, null)];
    api.getTableDetail.mockImplementation(async () => detail(1, 'SYSTEM_ASSIGNED'));
    render(waitingRoom());
    await settle();

    expect(screen.getByText(messagesEsAr.waitingRoom.title)).toBeDefined();
    expect(inviteHeading()).toBeNull();
  });
});

describe('mesa en vivo · «Salir»', () => {
  it('en práctica libera el asiento antes de volver al lobby', async () => {
    live.seats = [seat(0, ME), { ...seat(1, RIVAL), isBot: true }];
    const onNavigateHome = vi.fn();
    render(
      <LiveMesaRoute
        roomId={TABLE_ID}
        joinCode={null}
        isPractice
        onNavigateHome={onNavigateHome}
      />,
    );

    await userEvent.click(screen.getByRole('button', { name: messagesEsAr.mesa.leaveTable }));

    await waitFor(() => expect(onNavigateHome).toHaveBeenCalledTimes(1));
    expect(api.leaveTable).toHaveBeenCalledWith(TABLE_ID);
  });

  it('en una partida entre personas no abandona el asiento (queda la reconexión)', async () => {
    live.seats = [seat(0, ME), seat(1, RIVAL)];
    const onNavigateHome = vi.fn();
    render(<LiveMesaRoute roomId={TABLE_ID} joinCode={null} onNavigateHome={onNavigateHome} />);

    await userEvent.click(screen.getByRole('button', { name: messagesEsAr.mesa.leaveTable }));

    await waitFor(() => expect(onNavigateHome).toHaveBeenCalledTimes(1));
    expect(api.leaveTable).not.toHaveBeenCalled();
  });
});
