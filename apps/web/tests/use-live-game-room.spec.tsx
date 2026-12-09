import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WsEnvelope } from '@truco/shared';
import type * as ApiClientModule from '../src/lib/api-client.js';
import {
  SEAT_TICKET_MAX_ATTEMPTS,
  SEAT_TICKET_RETRY_BASE_DELAY_MS,
  SEAT_TICKET_RETRY_MAX_DELAY_MS,
} from '../src/lib/api-client.js';

type AuthFn = (cb: (data: { token?: string }) => void) => void | Promise<void>;

interface FakeSocketInstance {
  auth: AuthFn;
  listeners: Map<string, Set<(...args: unknown[]) => void>>;
  ioListeners: Map<string, Set<(...args: unknown[]) => void>>;
  emittedEnvelopes: WsEnvelope[];
  connectCalls: number;
  connected: boolean;
  disconnected: boolean;
}

const fakeSockets: FakeSocketInstance[] = [];

vi.mock('socket.io-client', () => ({
  io: (_url: string, opts: { auth: AuthFn }) => {
    const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
    const ioListeners = new Map<string, Set<(...args: unknown[]) => void>>();
    const emittedEnvelopes: WsEnvelope[] = [];
    const instance: FakeSocketInstance = {
      auth: opts.auth,
      listeners,
      ioListeners,
      emittedEnvelopes,
      connectCalls: 0,
      connected: false,
      disconnected: false,
    };
    fakeSockets.push(instance);

    return {
      get connected() {
        return instance.connected;
      },
      on(event: string, fn: (...args: unknown[]) => void) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
        return this;
      },
      emit(event: string, payload: unknown) {
        if (event === 'envelope') {
          emittedEnvelopes.push(payload as WsEnvelope);
        }
        return this;
      },
      connect() {
        instance.connectCalls += 1;
        return this;
      },
      disconnect() {
        instance.disconnected = true;
        return this;
      },
      io: {
        on(event: string, fn: (...args: unknown[]) => void) {
          if (!ioListeners.has(event)) ioListeners.set(event, new Set());
          ioListeners.get(event)!.add(fn);
        },
      },
    };
  },
}));

type SeatTicketStep =
  | { readonly status: number; readonly body: unknown }
  | { readonly networkError: true }
  | { readonly bodyLost: true }
  | { readonly hang: true };

const seatTicketSteps: SeatTicketStep[] = [];
const seatTicketUrls: string[] = [];
const plainMintMock = vi.fn();

const fetchMock = vi.fn((input: unknown, init?: RequestInit): Promise<unknown> => {
  const url = String(input);
  if (!url.includes('/seat-ticket')) {
    return Promise.reject(new Error(`fetch inesperado: ${url}`));
  }
  seatTicketUrls.push(url);
  const step = seatTicketSteps.shift();
  if (!step) return Promise.reject(new Error('El test no preparó otra respuesta'));
  if ('networkError' in step) return Promise.reject(new TypeError('Failed to fetch'));
  if ('bodyLost' in step) {
    return Promise.resolve({
      ok: true,
      status: 200,
      json: () => Promise.reject(new DOMException('The operation was aborted.', 'AbortError')),
    });
  }
  if ('hang' in step) {
    return new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      });
    });
  }
  return Promise.resolve({
    ok: step.status >= 200 && step.status < 300,
    status: step.status,
    json: () => Promise.resolve(step.body),
  });
});

vi.mock('../src/lib/api-client.js', async (importOriginal) => {
  const actual = await importOriginal<typeof ApiClientModule>();
  return {
    ...actual,
    ensureGuestOrActiveSession: vi.fn().mockResolvedValue({
      id: '01950000-0000-7000-8000-000000000001',
      nickname: 'FacuCordoba',
      isGuest: true,
    }),
    mintSingleUseWsTicket: (...args: unknown[]) => plainMintMock(...args),
  };
});

function makeFakeTicket(sessionId: string, jti: string): string {
  const claimsJson = JSON.stringify({
    v: 1,
    jti,
    userId: '01950000-0000-7000-8000-000000000001',
    sessionId,
    nickname: 'FacuCordoba',
    isGuest: true,
    iat: 1_700_000_000,
    exp: 1_700_000_030,
  });
  const base64url = btoa(claimsJson).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  return `${base64url}.fakesignature`;
}

function ticketStep(ticket: string, access: string): SeatTicketStep {
  return { status: 200, body: { ticket, expiresAt: 1_700_000_030_000, access } };
}

const NOT_FOUND_BODY = {
  error: {
    code: 'NOT_FOUND',
    message: 'La mesa solicitada no existe.',
    details: { reason: 'TABLE_NOT_FOUND' },
  },
};

import { useLiveGameRoom } from '../src/features/mesa/useLiveGameRoom.js';

describe('useLiveGameRoom — single-use ws-ticket minting, game.rejoin & table.ready rematch', () => {
  beforeEach(() => {
    fakeSockets.length = 0;
    seatTicketSteps.length = 0;
    seatTicketUrls.length = 0;
    plainMintMock.mockReset();
    fetchMock.mockClear();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('mints a fresh ws-ticket on initial connect AND on reconnect, sending game.rejoin with lastSeq', async () => {
    const sessionId = '01950000-0000-7000-8000-000000000099';
    const ticket1 = makeFakeTicket(sessionId, 'jti-1');
    const ticket2 = makeFakeTicket(sessionId, 'jti-2');

    seatTicketSteps.push(ticketStep(ticket1, 'SEAT_GRANT'), ticketStep(ticket2, 'SEAT_GRANT'));

    const roomId = '01950000-0000-7000-8000-000000000555';
    const { result, unmount } = renderHook(() =>
      useLiveGameRoom({ roomId, joinCode: 'MATE99', wsBaseUrl: 'http://127.0.0.1:3002' }),
    );

    await waitFor(() => {
      expect(fakeSockets).toHaveLength(1);
    });
    const sock = fakeSockets[0]!;

    // 1. Simulate Socket.IO invoking auth(cb) on initial connect
    let firstAuthPayload: { token?: string } | undefined;
    await act(async () => {
      await sock.auth((payload) => {
        firstAuthPayload = payload;
      });
    });
    await waitFor(() => {
      expect(firstAuthPayload).toEqual({ token: ticket1 });
    });
    expect(seatTicketUrls).toEqual([`/v1/tables/${roomId}/seat-ticket`]);

    // Trigger 'connect' -> sends initial 'table.join'
    act(() => {
      sock.connected = true;
      for (const fn of sock.listeners.get('connect') ?? []) fn();
    });
    expect(sock.emittedEnvelopes).toHaveLength(1);
    expect(sock.emittedEnvelopes[0]?.type).toBe('table.join');
    expect(sock.emittedEnvelopes[0]?.payload).toEqual({ roomId });

    // Receive game.started (seq = 4)
    const startedEnvelope: WsEnvelope = {
      eventId: '01950000-0000-7000-8000-000000000111',
      type: 'game.started',
      seq: 4,
      ts: 1_700_000_005_000,
      payload: {
        roomId,
        matchId: '01950000-0000-7000-8000-000000000777',
        rulesetId: 'AR_CLASICO_30_SIN_FLOR_V1',
        mode: '1v1',
        targetScore: 30,
        florEnabled: false,
        yourSeat: 0,
        seedCommitment: 'a'.repeat(64),
      },
    };

    act(() => {
      for (const fn of sock.listeners.get('envelope') ?? []) fn(startedEnvelope);
    });

    // 2. Simulate transport drop + Socket.IO reconnect invoking auth(cb) AGAIN
    act(() => {
      sock.connected = false;
      for (const fn of sock.listeners.get('disconnect') ?? []) fn('transport close');
      for (const fn of sock.ioListeners.get('reconnect_attempt') ?? []) fn();
    });
    expect(result.current.connectionStatus).toBe('reconnecting');

    let secondAuthPayload: { token?: string } | undefined;
    await act(async () => {
      await sock.auth((payload) => {
        secondAuthPayload = payload;
      });
    });

    // Must mint a brand-new single-use ticket (never reuse ticket1)
    await waitFor(() => {
      expect(secondAuthPayload).toEqual({ token: ticket2 });
    });
    expect(seatTicketUrls).toHaveLength(2);
    expect(secondAuthPayload?.token).not.toBe(ticket1);

    // Reconnected -> emits authoritative game.rejoin with decoded sessionId + lastSeq=4
    act(() => {
      sock.connected = true;
      for (const fn of sock.listeners.get('connect') ?? []) fn();
    });
    expect(result.current.connectionStatus).toBe('connected');
    expect(sock.emittedEnvelopes).toHaveLength(2);
    expect(sock.emittedEnvelopes[1]?.type).toBe('game.rejoin');
    expect(sock.emittedEnvelopes[1]?.payload).toEqual({
      roomId,
      sessionId,
      lastSeq: 4,
    });

    // 3. Rematch CTA emits table.ready { roomId, ready: true }
    act(() => {
      result.current.onRequestRematch();
    });
    expect(sock.emittedEnvelopes).toHaveLength(3);
    expect(sock.emittedEnvelopes[2]?.type).toBe('table.ready');
    expect(sock.emittedEnvelopes[2]?.payload).toEqual({
      roomId,
      ready: true,
    });

    unmount();
    expect(sock.disconnected).toBe(true);
  });

  async function bootRoom(roomId: string) {
    const rendered = renderHook(() =>
      useLiveGameRoom({ roomId, joinCode: null, wsBaseUrl: 'http://127.0.0.1:3002' }),
    );
    await waitFor(() => {
      expect(fakeSockets).toHaveLength(1);
    });
    return { ...rendered, sock: fakeSockets[0]! };
  }

  async function authorize(sock: FakeSocketInstance): Promise<{ token?: string } | undefined> {
    let payload: { token?: string } | undefined;
    vi.useFakeTimers();
    await act(async () => {
      await sock.auth((data) => {
        payload = data;
      });
      await vi.runAllTimersAsync();
    });
    vi.useRealTimers();
    return payload;
  }

  it('ante una falla transitoria reintenta el ticket de asiento y conecta con él', async () => {
    const ticket = makeFakeTicket('01950000-0000-7000-8000-000000000097', 'jti-retry');
    seatTicketSteps.push(
      { networkError: true },
      { status: 503, body: { error: { code: 'INTERNAL', message: 'caído' } } },
      { hang: true },
      ticketStep(ticket, 'SEAT_GRANT'),
    );
    const roomId = '01950000-0000-7000-8000-000000000557';
    const { sock, result, unmount } = await bootRoom(roomId);

    expect(SEAT_TICKET_MAX_ATTEMPTS).toBe(4);
    expect(await authorize(sock)).toEqual({ token: ticket });
    expect(seatTicketUrls).toEqual(
      Array(SEAT_TICKET_MAX_ATTEMPTS).fill(`/v1/tables/${roomId}/seat-ticket`),
    );
    expect(plainMintMock).not.toHaveBeenCalled();
    expect(sock.disconnected).toBe(false);
    expect(result.current.toastMessage).toBeNull();
    unmount();
  });

  it('un 200 cuyo cuerpo no se pudo leer cuenta como falla transitoria y se reintenta', async () => {
    const ticket = makeFakeTicket('01950000-0000-7000-8000-000000000098', 'jti-body');
    seatTicketSteps.push({ bodyLost: true }, ticketStep(ticket, 'SEAT_GRANT'));
    const roomId = '01950000-0000-7000-8000-000000000558';
    const { sock, unmount } = await bootRoom(roomId);

    expect(await authorize(sock)).toEqual({ token: ticket });
    expect(seatTicketUrls).toHaveLength(2);
    unmount();
  });

  it('si la falla transitoria no pasa, corta en el tope de intentos sin usar el ticket común', async () => {
    for (let attempt = 0; attempt <= SEAT_TICKET_MAX_ATTEMPTS; attempt++) {
      seatTicketSteps.push({ status: 502, body: null });
    }
    const roomId = '01950000-0000-7000-8000-000000000558';
    const { sock, result, unmount } = await bootRoom(roomId);

    expect(await authorize(sock)).toBeUndefined();
    expect(seatTicketUrls).toHaveLength(SEAT_TICKET_MAX_ATTEMPTS);
    expect(plainMintMock).not.toHaveBeenCalled();
    expect(sock.disconnected).toBe(true);
    expect(result.current.connectionStatus).toBe('disconnected');
    expect(result.current.toastMessage).toBeTruthy();
    unmount();
  });

  it('espera cada vez más entre intentos, hasta el tope de espera', async () => {
    for (let attempt = 0; attempt < SEAT_TICKET_MAX_ATTEMPTS; attempt++) {
      seatTicketSteps.push({ status: 503, body: null });
    }
    const { sock, unmount } = await bootRoom('01950000-0000-7000-8000-000000000562');

    vi.useFakeTimers();
    await act(async () => {
      await sock.auth(() => undefined);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(seatTicketUrls).toHaveLength(1);
    for (let failed = 1; failed < SEAT_TICKET_MAX_ATTEMPTS; failed++) {
      const waitMs = Math.min(
        SEAT_TICKET_RETRY_BASE_DELAY_MS * 2 ** (failed - 1),
        SEAT_TICKET_RETRY_MAX_DELAY_MS,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(waitMs - 1);
      });
      expect(seatTicketUrls, `antes de la espera ${failed}`).toHaveLength(failed);
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1);
      });
      expect(seatTicketUrls, `después de la espera ${failed}`).toHaveLength(failed + 1);
    }
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(seatTicketUrls).toHaveLength(SEAT_TICKET_MAX_ATTEMPTS);
    vi.useRealTimers();
    unmount();
  });

  it('un rechazo real de la API no se reintenta ni cae al ticket común', async () => {
    seatTicketSteps.push({ status: 404, body: NOT_FOUND_BODY });
    const roomId = '01950000-0000-7000-8000-000000000559';
    const { sock, result, unmount } = await bootRoom(roomId);

    expect(await authorize(sock)).toBeUndefined();
    expect(seatTicketUrls).toHaveLength(1);
    expect(plainMintMock).not.toHaveBeenCalled();
    expect(sock.disconnected).toBe(true);
    expect(result.current.connectionStatus).toBe('disconnected');
    expect(result.current.toastMessage).toBe('La mesa solicitada no existe.');
    unmount();
  });

  it('si la API confirma que la mesa no pide permiso, conecta con el ticket sin permiso que devuelve', async () => {
    const ticket = makeFakeTicket('01950000-0000-7000-8000-000000000096', 'jti-open');
    seatTicketSteps.push(ticketStep(ticket, 'OPEN_TABLE'));
    const roomId = '01950000-0000-7000-8000-000000000560';
    const { sock, unmount } = await bootRoom(roomId);

    expect(await authorize(sock)).toEqual({ token: ticket });
    expect(seatTicketUrls).toHaveLength(1);
    expect(plainMintMock).not.toHaveBeenCalled();
    unmount();
  });

  it('después de la partida reconecta con el ticket que la API confirma para el asiento anterior', async () => {
    const sessionId = '01950000-0000-7000-8000-000000000095';
    const roomId = '01950000-0000-7000-8000-000000000561';
    const during = makeFakeTicket(sessionId, 'jti-during');
    const after = makeFakeTicket(sessionId, 'jti-after');
    seatTicketSteps.push(ticketStep(during, 'SEAT_GRANT'), ticketStep(after, 'PREVIOUS_SEAT'));
    const { sock, result, unmount } = await bootRoom(roomId);

    expect(await authorize(sock)).toEqual({ token: during });
    act(() => {
      sock.connected = true;
      for (const fn of sock.listeners.get('connect') ?? []) fn();
      for (const fn of sock.listeners.get('envelope') ?? []) {
        fn({
          eventId: '01950000-0000-7000-8000-000000000112',
          type: 'game.ended',
          seq: 9,
          ts: 1_700_000_009_000,
          payload: { roomId, matchId: 'm', winnerTeam: 0, scoresByTeam: { '0': 30, '1': 12 } },
        });
      }
    });
    expect(result.current.tableStatus).toBe('FINISHED');

    act(() => {
      sock.connected = false;
      for (const fn of sock.listeners.get('disconnect') ?? []) fn('transport close');
    });
    expect(await authorize(sock)).toEqual({ token: after });
    expect(plainMintMock).not.toHaveBeenCalled();

    act(() => {
      sock.connected = true;
      for (const fn of sock.listeners.get('connect') ?? []) fn();
    });
    expect(sock.emittedEnvelopes.at(-1)).toMatchObject({
      type: 'game.rejoin',
      payload: { roomId, sessionId, lastSeq: 9 },
    });
    unmount();
  });
});
