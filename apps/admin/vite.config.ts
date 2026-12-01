import { adminSecurityHeaders } from '@truco/shared';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

/** Espejo de `infra/docker/nginx-admin.conf`: el panel no se cachea ni se embebe. */
const previewAdminHeaders = adminSecurityHeaders({
  production: false,
  apiOrigin: process.env['VITE_API_URL'] ?? 'http://127.0.0.1:3001',
});

/**
 * Mismo motivo que en `apps/web`: el `server` de Vite inyecta el preamble de React
 * Refresh inline y `script-src 'self'` lo bloquea, dejando el panel en blanco. Sólo
 * el dev server habilita `'unsafe-inline'`; `preview` conserva la política estricta.
 */
const serverAdminHeaders = adminSecurityHeaders({
  production: false,
  apiOrigin: process.env['VITE_API_URL'] ?? 'http://127.0.0.1:3001',
  allowInlineDevScripts: true,
});

export default defineConfig({
  plugins: [react()],
  server: {
    headers: serverAdminHeaders,
    host: '0.0.0.0',
    port: 5174,
    allowedHosts: true,
    proxy: {
      '/v1': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
  // `vite preview` (suite E2E y staging) también necesita alcanzar la API.
  preview: {
    headers: previewAdminHeaders,
    host: '0.0.0.0',
    port: 5174,
    allowedHosts: true,
    proxy: {
      '/v1': {
        target: 'http://127.0.0.1:3001',
        changeOrigin: true,
      },
    },
  },
});
