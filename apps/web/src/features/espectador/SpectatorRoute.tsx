import { useSpectatorRoom, type SpectatorLinkParams } from './useSpectatorRoom.js';
import { SpectatorView } from './SpectatorView.js';

/**
 * Ruta `/mesa/:roomId/mirar`.
 *
 * El enlace firmado (si vino) se pasa tal cual a la API; la firma se valida del lado del servidor.
 * No hay sesión de juego acá: si la persona no tiene cuenta, la API responde 401 y la vista lo
 * explica en lugar de abrir un socket anónimo.
 */
export interface SpectatorRouteProps {
  readonly roomId: string;
  readonly link: SpectatorLinkParams | null;
  readonly onExit: () => void;
}

export function SpectatorRoute({ roomId, link, onExit }: SpectatorRouteProps): JSX.Element {
  const room = useSpectatorRoom({ roomId, link });
  return <SpectatorView roomId={roomId} room={room} onExit={onExit} />;
}
