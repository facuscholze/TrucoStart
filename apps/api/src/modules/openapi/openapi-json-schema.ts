import { z } from 'zod';

/**
 * Conversión de un contrato Zod a JSON Schema para el documento OpenAPI publicado.
 *
 * Los módulos de competencia (torneos M10a, ligas M10b) tienen cuerpos con decenas de campos,
 * límites y nulos repartidos entre `@truco/shared` y la API. Escribirlos otra vez a mano en el
 * documento significaba que un cambio de contrato sólo llegaba al OpenAPI si alguien se acordaba,
 * y el test de paridad —que compara el documento con el endpoint— no lo detectaba porque ambos
 * lados copiaban la misma omisión.
 *
 * Acá el JSON Schema sale del **mismo** esquema que valida las peticiones. Dos detalles:
 *
 * - `io: 'input'` describe lo que el cliente puede mandar (los campos con `.default()` no son
 *   obligatorios); `io: 'output'` describe lo que el servidor devuelve (esos campos sí están).
 * - `draft-07` es el dialecto que `zod` emite completo; OpenAPI 3.1 acepta JSON Schema 2020-12 y
 *   los subconjuntos que usa el documento son válidos en ambos.
 */
export function jsonSchemaOf(schema: z.ZodTypeAny, io: 'input' | 'output' = 'input') {
  const json = z.toJSONSchema(schema, { io, target: 'draft-7' }) as Record<string, unknown>;
  // Un `$schema` por cada esquema del documento no aporta nada y agranda el archivo varias veces.
  delete json['$schema'];
  return json;
}

/** `$ref` local a un esquema del documento. */
export const schemaRef = (name: string) => ({ $ref: `#/components/schemas/${name}` });

/** Respuesta JSON con un esquema con nombre. */
export const jsonResponse = (description: string, name: string) => ({
  description,
  content: { 'application/json': { schema: schemaRef(name) } },
});

/** Respuesta JSON con un esquema en línea (envoltorios de pocos campos). */
export const inlineResponse = (description: string, schema: Record<string, unknown>) => ({
  description,
  content: { 'application/json': { schema } },
});

/** Respuesta de error uniforme del producto. */
export const errorResponse = (description: string) => jsonResponse(description, 'ApiErrorResponse');

/** Cuerpo JSON obligatorio con un esquema con nombre. */
export const jsonBody = (name: string, required = true) => ({
  required,
  content: { 'application/json': { schema: schemaRef(name) } },
});

/** Parámetro de ruta UUID. */
export const uuidPath = (name: string) => ({
  name,
  in: 'path',
  required: true,
  schema: { type: 'string', format: 'uuid' },
});

/** Parámetro de query entero con rango y valor por defecto. */
export const intQuery = (name: string, min: number, max: number, defaultValue?: number) => ({
  name,
  in: 'query',
  required: false,
  schema: {
    type: 'integer',
    minimum: min,
    maximum: max,
    ...(defaultValue !== undefined ? { default: defaultValue } : {}),
  },
});

/** Objeto cerrado en línea, para envoltorios de respuesta de pocos campos. */
export function inlineObject(properties: Record<string, unknown>, required?: readonly string[]) {
  return {
    type: 'object',
    additionalProperties: false,
    required: required ? [...required] : Object.keys(properties),
    properties,
  };
}

export const PLAYER_SECURITY = [{ accessCookie: [] }];
export const ADMIN_SECURITY = [{ adminAccessCookie: [] }];

const TIME_ID_CURSOR_PATTERN = '^\\d{1,15}~[0-9a-fA-F-]{36}$';

/** `nextCursor` con forma de `TimeIdCursor` de `@truco/shared`. */
export const nullableTimeIdCursor = { type: ['string', 'null'], pattern: TIME_ID_CURSOR_PATTERN };

/** Parámetro `cursor` que recibe el `nextCursor` de la página anterior. */
export const timeIdCursorQuery = {
  name: 'cursor',
  in: 'query',
  required: false,
  description: '`nextCursor` de la página anterior: `<ms>~<id>`.',
  schema: { type: 'string', pattern: TIME_ID_CURSOR_PATTERN },
};
