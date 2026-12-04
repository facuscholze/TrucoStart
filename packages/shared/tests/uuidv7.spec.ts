import { describe, expect, it } from 'vitest';
import { generateUuidV7 } from '../src/index.js';

const UUID_V7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function timestampOf(id: string): number {
  return Number.parseInt(id.replaceAll('-', '').slice(0, 12), 16);
}

describe('generateUuidV7 (ISSUE-028)', () => {
  it('ordena estrictamente los ids del mismo milisegundo, aun pasando los 4096 por ms', () => {
    const now = 1_900_000_000_000;
    const ids = Array.from({ length: 10_000 }, () => generateUuidV7(now));

    for (const id of ids) expect(id).toMatch(UUID_V7);
    for (let index = 1; index < ids.length; index += 1) {
      expect(ids[index - 1]! < ids[index]!, `posición ${index}`).toBe(true);
    }
  });

  it('el segundo id de cada milisegundo nuevo siempre va después del primero', () => {
    const start = 1_900_000_050_000;
    const outOfOrder = Array.from({ length: 50_000 }, (_, offset) => start + offset).filter(
      (now) => generateUuidV7(now) > generateUuidV7(now),
    );

    expect(outOfOrder).toEqual([]);
  });

  it('el reloj del id avanza a lo sumo lo que hizo falta para no repetir orden', () => {
    const now = 1_900_000_100_000;
    const ids = Array.from({ length: 10_000 }, () => generateUuidV7(now));

    expect(timestampOf(ids[0]!)).toBe(now);
    expect(timestampOf(ids.at(-1)!) - now).toBeLessThan(10);
    expect(timestampOf(generateUuidV7(now + 1_000))).toBe(now + 1_000);
  });

  it('un reloj que retrocede unos milisegundos no rompe el orden', () => {
    const now = 1_900_000_200_000;
    const first = generateUuidV7(now);
    const afterSkew = generateUuidV7(now - 5);

    expect(first < afterSkew).toBe(true);
  });

  it('respeta un reloj inyectado muy anterior, como el de los tests', () => {
    generateUuidV7(1_900_000_300_000);
    const past = 1_700_000_000_000;

    expect(timestampOf(generateUuidV7(past))).toBe(past);
  });

  it('ordena dos relojes fraccionarios del mismo milisegundo', () => {
    const base = 1_950_000_000_000;
    for (let i = 0; i < 2_000; i += 1) {
      const ms = base + i * 20;
      const first = generateUuidV7(ms + 0.1);
      const second = generateUuidV7(ms + 0.6);
      expect(second > first, `${first} vs ${second}`).toBe(true);
      expect(timestampOf(second)).toBe(ms);
    }
  });

  it('lleva un reloj negativo al inicio de la época', () => {
    const id = generateUuidV7(-1);

    expect(id).toMatch(UUID_V7);
    expect(timestampOf(id)).toBe(0);
  });
});
