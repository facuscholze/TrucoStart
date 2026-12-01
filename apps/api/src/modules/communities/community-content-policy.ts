import { DEFAULT_BLOCKED_NICKNAME_TERMS, sanitizeForProfanityScan } from '@truco/shared';

/**
 * Política de contenido generado por usuarios (M11a).
 *
 * Todo texto que el usuario publica y otro usuario puede leer pasa por acá: nombre y
 * descripción de la comunidad, nombre del equipo, cuerpo y título del tablón. Es una
 * función pura para poder testearla sin base de datos.
 *
 * Dos filtros distintos y complementarios:
 *
 * - **Términos reservados y ofensivos** (el mismo escaneo que los apodos, con leetspeak y
 *   acentos normalizados). Evita suplantar a la plataforma («Soporte Oficial»,
 *   «Administrador»), que es el vector de phishing más obvio dentro de un producto social.
 * - **Forma del texto**: sin HTML, sin enlaces externos y con largo acotado. El tablón es
 *   un canal de la comunidad, no un tablero de spam.
 *
 * El filtro es la primera barrera, no la única: los moderadores de la plataforma pueden
 * ocultar contenido y suspender comunidades (ver `docs/THREAT_MODEL.md`). Nunca se
 * reemplazan caracteres por asteriscos ni se «corrige» el texto en silencio: se rechaza
 * con un motivo, para que el usuario sepa qué cambiar.
 */

export type ContentViolation =
  'RESERVED_TERM' | 'TOO_LONG' | 'TOO_SHORT' | 'HTML' | 'EXTERNAL_LINK' | 'EMPTY';

export interface ContentCheckResult {
  readonly ok: boolean;
  readonly violation?: ContentViolation;
  readonly message?: string;
}

const HTML_LIKE = /<[^>]*>|&[a-z]+;|&#\d+;/i;
const EXTERNAL_LINK = /(?:https?:\/\/|www\.|:\/\/|\.(?:com|net|org|ru|xyz|info)\b)/i;

const MESSAGES: Readonly<Record<ContentViolation, string>> = Object.freeze({
  RESERVED_TERM: 'El texto contiene términos reservados o no permitidos',
  TOO_LONG: 'El texto es demasiado largo',
  TOO_SHORT: 'El texto es demasiado corto',
  HTML: 'El texto no admite formato ni etiquetas',
  EXTERNAL_LINK: 'El texto no admite enlaces externos',
  EMPTY: 'El texto no puede estar vacío',
});

function fail(violation: ContentViolation, message?: string): ContentCheckResult {
  return { ok: false, violation, message: message ?? MESSAGES[violation] };
}

/**
 * Escaneo de términos prohibidos.
 *
 * Reutiliza la **misma lista y el mismo normalizador** que los apodos
 * (`sanitizeForProfanityScan` deshace acentos, separadores y leetspeak, así que `P3l0tud0`
 * no pasa donde `pelotudo` no), pero no `validateNickname`: esa función impone la forma de
 * un apodo (3–20 caracteres, sin espacios) y una descripción de 60 caracteres quedaría
 * rechazada por largo y reportada como «término reservado», que es un error de diagnóstico.
 */
function containsBlockedTerm(raw: string, extraTerms: readonly string[]): boolean {
  const scanned = sanitizeForProfanityScan(raw);
  // Los nombres admiten espacios y guiones: se escanea también el texto sin ellos.
  const collapsed = scanned.replace(/[\s_-]+/g, '');

  for (const rawTerm of [...DEFAULT_BLOCKED_NICKNAME_TERMS, ...extraTerms]) {
    const clean = sanitizeForProfanityScan(rawTerm);
    if (clean.length < 3) continue;
    if (scanned.includes(clean)) return true;
    const collapsedTerm = clean.replace(/[\s_-]+/g, '');
    if (collapsedTerm.length >= 3 && collapsed.includes(collapsedTerm)) return true;
  }
  return false;
}

export interface TextPolicyOptions {
  readonly minLength: number;
  readonly maxLength: number;
  readonly allowLinks: boolean;
  readonly fieldLabel: string;
}

export function checkUserText(
  raw: string,
  options: TextPolicyOptions,
  extraBlockedTerms: readonly string[] = [],
): ContentCheckResult {
  const value = raw.trim();
  if (value.length === 0) return fail('EMPTY', `${options.fieldLabel} no puede estar vacío`);
  if (value.length < options.minLength) {
    return fail(
      'TOO_SHORT',
      `${options.fieldLabel} necesita al menos ${options.minLength} caracteres`,
    );
  }
  if (value.length > options.maxLength) {
    return fail('TOO_LONG', `${options.fieldLabel} admite hasta ${options.maxLength} caracteres`);
  }
  if (HTML_LIKE.test(value)) return fail('HTML', `${options.fieldLabel} no admite etiquetas`);
  if (!options.allowLinks && EXTERNAL_LINK.test(value)) {
    return fail('EXTERNAL_LINK', `${options.fieldLabel} no admite enlaces externos`);
  }
  if (containsBlockedTerm(value, extraBlockedTerms)) {
    return fail('RESERVED_TERM');
  }
  return { ok: true };
}

/** Nombre de comunidad o equipo: corto, sin enlaces, sin términos reservados. */
export function checkDisplayName(
  raw: string,
  extraBlockedTerms: readonly string[] = [],
  limits: { readonly min: number; readonly max: number } = { min: 3, max: 40 },
): ContentCheckResult {
  return checkUserText(
    raw,
    {
      minLength: limits.min,
      maxLength: limits.max,
      allowLinks: false,
      fieldLabel: 'El nombre',
    },
    extraBlockedTerms,
  );
}

/** Descripción corta de comunidad. */
export function checkCommunityDescription(
  raw: string,
  extraBlockedTerms: readonly string[] = [],
): ContentCheckResult {
  const value = raw.trim();
  // La descripción puede ir vacía: es opcional por contrato.
  if (value.length === 0) return { ok: true };
  return checkUserText(
    value,
    { minLength: 1, maxLength: 280, allowLinks: false, fieldLabel: 'La descripción' },
    extraBlockedTerms,
  );
}

/** Cuerpo de un anuncio del tablón. Nunca admite enlaces externos. */
export function checkBulletinBody(
  raw: string,
  extraBlockedTerms: readonly string[] = [],
): ContentCheckResult {
  return checkUserText(
    raw,
    { minLength: 1, maxLength: 280, allowLinks: false, fieldLabel: 'El anuncio' },
    extraBlockedTerms,
  );
}

/** Título de un evento del tablón. */
export function checkBulletinEventTitle(
  raw: string,
  extraBlockedTerms: readonly string[] = [],
): ContentCheckResult {
  return checkUserText(
    raw,
    { minLength: 3, maxLength: 80, allowLinks: false, fieldLabel: 'El título del evento' },
    extraBlockedTerms,
  );
}
