import { describe, expect, it } from 'vitest';
import {
  checkBulletinBody,
  checkBulletinEventTitle,
  checkCommunityDescription,
  checkDisplayName,
} from '../community-content-policy.js';

/**
 * Filtro de contenido de comunidades (M11a).
 *
 * Es la primera barrera contra suplantación y spam en el único canal que la comunidad controla.
 * Se prueba como función pura: sin base, sin red. Lo que se busca es que **rechace con un
 * motivo correcto**, no que «limpie» el texto: el usuario tiene que saber qué cambiar.
 */
describe('M11a: política de contenido de comunidades', () => {
  it('acepta nombres normales con espacios, guiones y acentos', () => {
    for (const name of ['Los del Fondo', 'Truco Ñandú', 'Club 9 de Julio', 'La_Banda']) {
      expect(checkDisplayName(name)).toMatchObject({ ok: true });
    }
  });

  it('rechaza nombres que imitan a la plataforma', () => {
    for (const name of ['Soporte Oficial', 'SOPORTE OFICIAL', 'Admin Truco', 'Moderador Oficial']) {
      expect(checkDisplayName(name)).toMatchObject({ ok: false, violation: 'RESERVED_TERM' });
    }
  });

  it('deshace leetspeak: `P3l0tud0` no pasa donde `pelotudo` no pasa', () => {
    expect(checkDisplayName('P3l0tud0s')).toMatchObject({ ok: false, violation: 'RESERVED_TERM' });
    expect(checkDisplayName('pelotudos')).toMatchObject({ ok: false, violation: 'RESERVED_TERM' });
  });

  it('no confunde un texto largo con un término prohibido', () => {
    // Regresión: la primera versión reutilizaba `validateNickname`, que limita a 20
    // caracteres, y una descripción normal se reportaba como «término reservado».
    const result = checkCommunityDescription('Juntada de truco de los viernes en el club');
    expect(result).toMatchObject({ ok: true });
  });

  it('rechaza etiquetas HTML y entidades', () => {
    expect(checkDisplayName('<b>Hola</b>')).toMatchObject({ ok: false, violation: 'HTML' });
    expect(checkDisplayName('Hola&nbsp;mundo')).toMatchObject({ ok: false, violation: 'HTML' });
  });

  it('rechaza enlaces externos en cualquier campo', () => {
    expect(checkDisplayName('Mira www.spam.com')).toMatchObject({
      ok: false,
      violation: 'EXTERNAL_LINK',
    });
    expect(checkBulletinBody('entrá a https://spam.example')).toMatchObject({
      ok: false,
      violation: 'EXTERNAL_LINK',
    });
    expect(checkBulletinEventTitle('Torneo en spam.org')).toMatchObject({
      ok: false,
      violation: 'EXTERNAL_LINK',
    });
  });

  it('respeta los largos: anuncio de 1 a 280, título de evento desde 3', () => {
    expect(checkBulletinBody('x'.repeat(280))).toMatchObject({ ok: true });
    expect(checkBulletinBody('x'.repeat(281))).toMatchObject({ ok: false, violation: 'TOO_LONG' });
    expect(checkBulletinBody('   ')).toMatchObject({ ok: false, violation: 'EMPTY' });
    expect(checkBulletinEventTitle('ab')).toMatchObject({ ok: false, violation: 'TOO_SHORT' });
    expect(checkBulletinEventTitle('Copa interna')).toMatchObject({ ok: true });
  });

  it('la descripción vacía es válida porque el campo es opcional', () => {
    expect(checkCommunityDescription('')).toMatchObject({ ok: true });
  });

  it('los términos extra del entorno se suman a los del producto', () => {
    expect(checkDisplayName('La Banda del Puerto', ['puerto'])).toMatchObject({
      ok: false,
      violation: 'RESERVED_TERM',
    });
    // Sin el término extra, el mismo nombre pasa.
    expect(checkDisplayName('La Banda del Puerto')).toMatchObject({ ok: true });
  });

  it('el motivo del rechazo es siempre legible para el jugador', () => {
    const result = checkDisplayName('<script>');
    expect(result.ok).toBe(false);
    expect(typeof result.message).toBe('string');
    expect(result.message?.length ?? 0).toBeGreaterThan(10);
  });
});
