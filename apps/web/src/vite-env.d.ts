/// <reference types="vite/client" />

/**
 * Variables de entorno del build de la web.
 *
 * `VITE_DEV_MESA` habilita el playground de la mesa de desarrollo (`/dev/mesa`) en un build de
 * producción. Existe sólo para las auditorías de accesibilidad, que necesitan las escenas de
 * seis asientos en `vite preview` (el servidor de desarrollo no es lo que se audita). Cualquier
 * otro valor que no sea `'1'` deja el playground absolutamente fuera del bundle: `App.tsx`
 * compara con `=== '1'` y Vite pliega la constante, así que el `import()` dinámico desaparece.
 *
 * La declaración vive acá —y no en un `as string | undefined` suelto— para que TypeScript
 * avise si alguien escribe una condición distinta de la que el build sabe plegar.
 */
interface ImportMetaEnv {
  readonly VITE_DEV_MESA?: '1' | undefined;
}
