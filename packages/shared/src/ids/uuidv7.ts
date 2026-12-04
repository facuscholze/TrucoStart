/** Retroceso de reloj que se absorbe sin perder el orden; uno mayor es un reloj inyectado. */
const MAX_CLOCK_ROLLBACK_MS = 10_000;
const COUNTER_MAX = 0x0fff;

let lastTimestampMs = -Infinity;
let counter = 0;

/**
 * UUIDv7 de RFC 9562: 48 bits de milisegundos, 12 bits de contador y 62 bits al azar.
 * Mientras los llamadores del proceso compartan un reloj que no retroceda más de 10 s, los ids salen
 * en orden estricto (método 1 de la sección 6.2): el contador arranca al azar en la mitad baja y, si
 * se agota, el id toma el milisegundo siguiente. Entre procesos no hay orden: lo que dependa del
 * orden usa una columna de tiempo (ISSUE-028).
 */
export function generateUuidV7(nowMs = Date.now()): string {
  const rand = globalThis.crypto.getRandomValues(new Uint8Array(10));
  const ms = Math.max(0, Math.floor(nowMs));

  if (ms > lastTimestampMs || ms < lastTimestampMs - MAX_CLOCK_ROLLBACK_MS) {
    lastTimestampMs = ms;
    counter = ((rand[0]! << 8) | rand[1]!) & (COUNTER_MAX >> 1);
  } else if (counter < COUNTER_MAX) {
    counter += 1;
  } else {
    lastTimestampMs += 1;
    counter = 0;
  }

  const bytes = new Uint8Array(16);
  const tsHi = Math.floor(lastTimestampMs / 0x100000000);
  const tsLo = lastTimestampMs >>> 0;

  bytes[0] = (tsHi >>> 8) & 0xff;
  bytes[1] = tsHi & 0xff;
  bytes[2] = (tsLo >>> 24) & 0xff;
  bytes[3] = (tsLo >>> 16) & 0xff;
  bytes[4] = (tsLo >>> 8) & 0xff;
  bytes[5] = tsLo & 0xff;

  bytes[6] = 0x70 | ((counter >>> 8) & 0x0f);
  bytes[7] = counter & 0xff;

  bytes[8] = 0x80 | (rand[2]! & 0x3f);
  bytes.set(rand.subarray(3, 10), 9);

  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}
