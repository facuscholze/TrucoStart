import { z } from 'zod';

/**
 * Cursor `<ms>~<id>` de los listados que ordenan por fecha y desempatan por id, porque los ids
 * de dos réplicas no tienen orden entre sí (ISSUE-028).
 */
export interface TimeIdCursor {
  readonly at: Date;
  readonly id: string;
}

const TIME_ID_CURSOR_PATTERN =
  /^(\d{1,15})~([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

export function encodeTimeIdCursor(cursor: TimeIdCursor): string {
  return `${cursor.at.getTime()}~${cursor.id}`;
}

/** `nextCursor` de una respuesta: el cliente lo devuelve tal cual. */
export const TimeIdCursorStringSchema = z.string().regex(TIME_ID_CURSOR_PATTERN);

export const TimeIdCursorSchema = TimeIdCursorStringSchema.transform((value): TimeIdCursor => {
  const [, ms, id] = TIME_ID_CURSOR_PATTERN.exec(value)!;
  return { at: new Date(Number(ms)), id: id!.toLowerCase() };
});
