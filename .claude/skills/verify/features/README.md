# Mapa de funcionalidades

Fuente de las rutas: `parseRoute` en `apps/web/src/App.tsx`.

| Funcionalidad               | Archivo                              | Recorrido en `drive.mjs` |
| --------------------------- | ------------------------------------ | ------------------------ |
| Mesa privada 1v1 por código | [mesa-privada.md](./mesa-privada.md) | `mesa-privada`           |
| Práctica contra el bot      | [practica.md](./practica.md)         | `practica`               |
| Anotador sin conexión       | [anotador.md](./anotador.md)         | `anotador`               |
| Acceso y sesión             | [acceso.md](./acceso.md)             | parcial (solo invitado)  |

Sin mapear todavía: ranking (`/ranking`), torneos (`/torneos`), ligas (`/ligas`), amigos
(`/amigos`), perfil y progreso (`/perfil`, `/progreso`), espectador (`/mesa/:id/mirar`), aprender
(`/aprender`), legales (`/legal`) y el panel admin. Para torneos, ligas y espectador hay specs en
`apps/web/e2e/`.
