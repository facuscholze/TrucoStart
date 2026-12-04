import type { TimeIdCursor } from '@truco/shared';
import { type AnyColumn, type SQL, and, desc, eq, lt, or } from 'drizzle-orm';

/** Columnas de fecha e id con las que un listado se pagina con `TimeIdCursor`. */
export interface TimeIdColumns {
  readonly at: AnyColumn;
  readonly id: AnyColumn;
}

export function newestFirst(columns: TimeIdColumns): SQL[] {
  return [desc(columns.at), desc(columns.id)];
}

/** Filas que van después del cursor en el orden de `newestFirst`. */
export function afterCursor(columns: TimeIdColumns, cursor: TimeIdCursor): SQL {
  return or(lt(columns.at, cursor.at), and(eq(columns.at, cursor.at), lt(columns.id, cursor.id)))!;
}
