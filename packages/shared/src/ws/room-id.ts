import { z } from 'zod';

/**
 * Identificador de sala (`roomId`).
 *
 * Vive en su propio módulo, no en `client-events.schema.ts`, porque tanto los eventos de cliente
 * como los contratos de espectador lo usan: si el de espectador importara de los eventos y los
 * eventos del de espectador, quedaría un ciclo de módulos que en ESM rompe el arranque con un
 * `ReferenceError` de zona muerta temporal (nos pasó: el worker de tests moría al importar).
 */
export const RoomIdSchema = z
  .string()
  .trim()
  .min(3)
  .max(64)
  .regex(/^[a-zA-Z0-9_-]+$/, 'roomId solo admite caracteres alfanuméricos, guion y guion bajo');
