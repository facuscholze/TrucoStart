import {
  type SpectatorChatPhraseId,
  type SpectatorClosedReason,
  type SpectatorSnapshot,
  type WsEnvelope,
} from '@truco/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { io as createSocketIoClient, type Socket } from 'socket.io-client';
import { getSpectatorAccessRequest, mintSpectatorWsTicket } from '../../lib/api-client.js';

/**
 * Conexión de espectador.
 *
 * Tres cosas que este hook **no** hace, a propósito: no pide un asiento, no manda acciones de
 * juego y no guarda cartas. Sólo pide el ticket (`spectator-ticket`), escucha
 * `spectator.snapshot` / `spectator.chat` / `spectator.closed` y manda `spectator.chat` con una
 * frase de la lista. Si el servidor recibe cualquier otra cosa de este socket, la rechaza.
 */

export type SpectatorConnectionStatus =
  'idle' | 'checking' | 'connecting' | 'live' | 'closed' | 'denied';

export interface SpectatorLinkParams {
  readonly expires: string;
  readonly link: string;
  readonly sig: string;
}

export interface UseSpectatorRoomOptions {
  readonly roomId: string;
  readonly link?: SpectatorLinkParams | null;
  readonly wsBaseUrl?: string;
  /** Permite montar el hook sólo cuando la pantalla decide mirar (por defecto, sí). */
  readonly enabled?: boolean;
}

export interface UseSpectatorRoomResult {
  readonly status: SpectatorConnectionStatus;
  readonly snapshot: SpectatorSnapshot | null;
  readonly delaySeconds: number;
  readonly denialReason: string | null;
  readonly closedReason: SpectatorClosedReason | null;
  readonly chatMessages: ReadonlyArray<{ id: string; nickname: string; text: string }>;
  readonly sendChat: (phraseId: SpectatorChatPhraseId) => void;
}

export function useSpectatorRoom({
  roomId,
  link = null,
  wsBaseUrl,
  enabled = true,
}: UseSpectatorRoomOptions): UseSpectatorRoomResult {
  const [status, setStatus] = useState<SpectatorConnectionStatus>(enabled ? 'checking' : 'idle');
  const [snapshot, setSnapshot] = useState<SpectatorSnapshot | null>(null);
  const [delaySeconds, setDelaySeconds] = useState<number>(60);
  const [denialReason, setDenialReason] = useState<string | null>(null);
  const [closedReason, setClosedReason] = useState<SpectatorClosedReason | null>(null);
  const [chatMessages, setChatMessages] = useState<
    ReadonlyArray<{ id: string; nickname: string; text: string }>
  >([]);
  const socketRef = useRef<Socket | null>(null);

  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    let socket: Socket | null = null;

    const connect = async (): Promise<void> => {
      setStatus('checking');
      try {
        const access = await getSpectatorAccessRequest(roomId, link);
        if (cancelled) return;
        setDelaySeconds(access.delaySeconds);
        if (!access.allowed) {
          setDenialReason(access.denialReason);
          setStatus('denied');
          return;
        }
        setStatus('connecting');
        const ticket = await mintSpectatorWsTicket(roomId, link);
        if (cancelled) return;

        socket = createSocketIoClient(wsBaseUrl ?? '/', {
          path: '/socket.io',
          transports: ['websocket'],
          auth: { token: ticket.ticket },
          reconnection: true,
          reconnectionAttempts: 5,
        });
        socketRef.current = socket;

        socket.on('connect', () => setStatus('live'));
        socket.on('disconnect', () =>
          setStatus((current) => (current === 'closed' ? current : 'connecting')),
        );
        socket.on('connect_error', () => setStatus('denied'));

        socket.on('envelope', (raw: unknown) => {
          const envelope = raw as WsEnvelope;
          if (envelope?.type === 'spectator.snapshot') {
            const incoming = envelope.payload as unknown as SpectatorSnapshot;
            // Se pisa con el último: el servidor ya entrega con retraso, el cliente no reordena.
            setSnapshot(incoming);
            setDelaySeconds(incoming.delaySeconds);
            return;
          }
          if (envelope?.type === 'spectator.chat') {
            const payload = envelope.payload as {
              spectatorId?: string;
              nickname?: string;
              text?: string;
            };
            setChatMessages((current) =>
              [
                ...current,
                {
                  id: `${envelope.eventId}`,
                  nickname: payload.nickname ?? 'Espectador',
                  text: payload.text ?? '',
                },
              ].slice(-30),
            );
            return;
          }
          if (envelope?.type === 'spectator.closed') {
            setClosedReason((envelope.payload as { reason: SpectatorClosedReason }).reason);
            setStatus('closed');
          }
        });
      } catch (error) {
        if (cancelled) return;
        setDenialReason(
          error instanceof Error ? error.message : 'No se pudo abrir la transmisión.',
        );
        setStatus('denied');
      }
    };

    void connect();

    return () => {
      cancelled = true;
      socket?.close();
      socketRef.current = null;
    };
  }, [roomId, enabled, wsBaseUrl, link?.expires, link?.link, link?.sig]);

  const sendChat = useCallback(
    (phraseId: SpectatorChatPhraseId) => {
      const socket = socketRef.current;
      if (!socket?.connected) return;
      socket.emit('envelope', {
        eventId:
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `spc-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
        ts: Date.now(),
        type: 'spectator.chat',
        payload: { roomId, phraseId },
      });
    },
    [roomId],
  );

  return { status, snapshot, delaySeconds, denialReason, closedReason, chatMessages, sendChat };
}
