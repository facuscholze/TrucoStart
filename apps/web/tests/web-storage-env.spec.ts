import { describe, expect, it } from 'vitest';

describe('storage del entorno de pruebas (ISSUE-026)', () => {
  it('localStorage y sessionStorage son los de jsdom y funcionan', () => {
    for (const storage of [window.localStorage, window.sessionStorage]) {
      storage.setItem('clave', 'valor');
      expect(storage.getItem('clave')).toBe('valor');
      storage.clear();
      expect(storage.length).toBe(0);
    }
    expect(globalThis.localStorage).toBe(window.localStorage);
  });
});
