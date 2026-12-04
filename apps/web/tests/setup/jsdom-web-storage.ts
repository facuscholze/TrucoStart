/**
 * Desde Node 25, `globalThis.localStorage` y `sessionStorage` existen como getters de Node que
 * devuelven `undefined` sin `--localstorage-file`. Vitest no pisa una propiedad global que ya
 * existe, así que el storage de jsdom quedaba tapado (ISSUE-026). Se instala el de jsdom.
 */
const dom = (globalThis as { jsdom?: { window: Window } }).jsdom;
if (!dom) throw new Error('jsdom-web-storage.ts requiere el entorno jsdom de Vitest.');

for (const name of ['localStorage', 'sessionStorage'] as const) {
  Object.defineProperty(globalThis, name, {
    value: dom.window[name],
    configurable: true,
    enumerable: true,
    writable: false,
  });
}
