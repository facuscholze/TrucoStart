import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  BulletinPostBodySchema,
  COMMUNITY_ROLE_PERMISSIONS,
  COMMUNITY_ROLE_RANK,
  COMMUNITY_STATUS_TRANSITIONS,
  canCommunity,
  canTransitionCommunity,
  communityPermissionsFor,
  communityStandingPoints,
  occupiesCommunitySlot,
  outranksCommunityRole,
  type CommunityRole,
  type CommunityStatus,
} from '../src/community/community.schema.js';
import {
  CreateBulletinPostRequestSchema,
  CreateCommunityRequestSchema,
  CreateTeamRequestSchema,
  JoinCommunityRequestSchema,
  UpdateCommunityRequestSchema,
} from '../src/community/community.rest.js';

const ROLES: readonly CommunityRole[] = ['OWNER', 'MODERATOR', 'MEMBER'];
const STATUSES: readonly CommunityStatus[] = ['ACTIVE', 'SUSPENDED', 'DISSOLVED'];

describe('Comunidades — permisos por rol', () => {
  it('un miembro nunca obtiene un permiso de moderador ni de dueño', () => {
    // La regla de producto más importante: la autoridad no se hereda hacia abajo.
    expect(communityPermissionsFor('MEMBER')).toEqual([]);
    for (const permission of communityPermissionsFor('MODERATOR')) {
      expect(canCommunity('MEMBER', permission)).toBe(false);
    }
  });

  it('sólo el dueño transfiere la propiedad y disuelve', () => {
    for (const role of ['MODERATOR', 'MEMBER'] as const) {
      expect(canCommunity(role, 'community:transfer')).toBe(false);
      expect(canCommunity(role, 'community:dissolve')).toBe(false);
    }
    expect(canCommunity('OWNER', 'community:transfer')).toBe(true);
    expect(canCommunity('OWNER', 'community:dissolve')).toBe(true);
  });

  it('un moderador no se auto-promueve ni cambia roles', () => {
    // Si pudiera, dos moderadores podrían escalar a dueño sin pasar por el dueño.
    expect(canCommunity('MODERATOR', 'community:manage_roles')).toBe(false);
    expect(canCommunity('OWNER', 'community:manage_roles')).toBe(true);
  });

  it('sin rol no hay permisos', () => {
    for (const permission of COMMUNITY_ROLE_PERMISSIONS.OWNER) {
      expect(canCommunity(null, permission)).toBe(false);
    }
  });

  it('los permisos de cada rol son un subconjunto de los del dueño', () => {
    const owner = new Set(COMMUNITY_ROLE_PERMISSIONS.OWNER);
    for (const role of ROLES) {
      for (const permission of communityPermissionsFor(role)) {
        expect(owner.has(permission)).toBe(true);
      }
    }
  });

  it('propiedad: la autoridad es un orden total y transitivo', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...ROLES),
        fc.constantFrom(...ROLES),
        fc.constantFrom(...ROLES),
        (a, b, c) => {
          // Irreflexivo: nadie tiene más autoridad que sí mismo.
          expect(outranksCommunityRole(a, a)).toBe(false);
          // Asimétrico: no pueden superarse mutuamente.
          if (outranksCommunityRole(a, b)) expect(outranksCommunityRole(b, a)).toBe(false);
          // Transitivo, coherente con el rango numérico.
          if (outranksCommunityRole(a, b) && outranksCommunityRole(b, c)) {
            expect(outranksCommunityRole(a, c)).toBe(true);
          }
          expect(outranksCommunityRole(a, b)).toBe(COMMUNITY_ROLE_RANK[a] > COMMUNITY_ROLE_RANK[b]);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('los estados sólo avanzan por transiciones declaradas y DISSOLVED es terminal', () => {
    expect(canTransitionCommunity('ACTIVE', 'DISSOLVED')).toBe(true);
    expect(canTransitionCommunity('DISSOLVED', 'ACTIVE')).toBe(false);
    expect(canTransitionCommunity('DISSOLVED', 'SUSPENDED')).toBe(false);
    expect(COMMUNITY_STATUS_TRANSITIONS.DISSOLVED).toEqual([]);
    for (const from of STATUSES) {
      for (const to of STATUSES) {
        if (canTransitionCommunity(from, to)) {
          expect(COMMUNITY_STATUS_TRANSITIONS[from]).toContain(to);
        }
      }
    }
  });

  it('PENDING ocupa lugar del cupo; salir o ser expulsado lo libera', () => {
    expect(occupiesCommunitySlot('ACTIVE')).toBe(true);
    expect(occupiesCommunitySlot('PENDING')).toBe(true);
    for (const status of ['LEFT', 'REMOVED', 'REJECTED'] as const) {
      expect(occupiesCommunitySlot(status)).toBe(false);
    }
  });
});

describe('Comunidades — validación de entrada', () => {
  it('rechaza campos extra en el cuerpo de creación', () => {
    const parsed = CreateCommunityRequestSchema.safeParse({
      name: 'Los del Fondo',
      role: 'OWNER',
    });
    expect(parsed.success).toBe(false);
  });

  it('aplica los valores por defecto de visibilidad y descripción', () => {
    const parsed = CreateCommunityRequestSchema.parse({ name: 'Peña del Truco' });
    expect(parsed.visibility).toBe('PUBLIC');
    expect(parsed.description).toBe('');
  });

  it('rechaza nombres demasiado cortos o con espacios sobrantes', () => {
    expect(CreateCommunityRequestSchema.safeParse({ name: 'ab' }).success).toBe(false);
    expect(CreateCommunityRequestSchema.parse({ name: '  Peña  ' }).name).toBe('Peña');
  });

  it('la etiqueta admite sólo letras y números y hasta cinco caracteres', () => {
    const build = (tag: string) => UpdateCommunityRequestSchema.safeParse({ tag });
    expect(build('ABC12').success).toBe(true);
    expect(build('ABC123').success).toBe(false);
    expect(build('A B').success).toBe(false);
  });

  it('el tablón rechaza enlaces externos y HTML con forma de URL', () => {
    for (const body of [
      'Mirá https://spam.example',
      'entrá a www.spam.example',
      'ftp://archivo',
      'texto http://x',
    ]) {
      expect(BulletinPostBodySchema.safeParse(body).success).toBe(false);
    }
    expect(BulletinPostBodySchema.safeParse('Torneo interno el sábado').success).toBe(true);
  });

  it('el tablón no acepta cuerpos vacíos ni más largos que el máximo', () => {
    expect(BulletinPostBodySchema.safeParse('   ').success).toBe(false);
    expect(BulletinPostBodySchema.safeParse('a'.repeat(281)).success).toBe(false);
    expect(BulletinPostBodySchema.safeParse('a'.repeat(280)).success).toBe(true);
  });

  it('un evento exige título y fecha, un anuncio no', () => {
    const announcement = CreateBulletinPostRequestSchema.safeParse({
      body: 'Arranca la liga interna',
    });
    expect(announcement.success).toBe(true);
    expect(
      CreateBulletinPostRequestSchema.safeParse({ kind: 'EVENT', body: 'Nos juntamos' }).success,
    ).toBe(false);
    expect(
      CreateBulletinPostRequestSchema.safeParse({
        kind: 'EVENT',
        body: 'Nos juntamos',
        eventTitle: 'Noche de truco',
        eventStartsAt: '2027-03-01T21:00:00.000Z',
      }).success,
    ).toBe(true);
  });

  it('unirse es una unión discriminada: cada método exige su propio dato', () => {
    expect(JoinCommunityRequestSchema.safeParse({ method: 'public' }).success).toBe(true);
    expect(JoinCommunityRequestSchema.safeParse({ method: 'code' }).success).toBe(false);
    expect(JoinCommunityRequestSchema.safeParse({ method: 'code', code: 'ABC123' }).success).toBe(
      true,
    );
    expect(
      JoinCommunityRequestSchema.safeParse({
        method: 'link',
        expires: '1790000000000',
        link: '00000000-0000-7000-8000-000000000000',
        sig: 'a'.repeat(43),
      }).success,
    ).toBe(true);
    // Mezclar datos de dos métodos no es un método válido.
    expect(JoinCommunityRequestSchema.safeParse({ method: 'public', code: 'ABC123' }).success).toBe(
      false,
    );
  });

  it('el nombre de equipo respeta los límites del contrato', () => {
    expect(CreateTeamRequestSchema.safeParse({ name: 'ab', mode: '2v2' }).success).toBe(false);
    expect(CreateTeamRequestSchema.safeParse({ name: 'Los Pibes', mode: '3v3' }).success).toBe(
      false,
    );
    expect(CreateTeamRequestSchema.safeParse({ name: 'Los Pibes', mode: '2v2' }).success).toBe(
      true,
    );
  });
});

describe('Comunidades — clasificación interna', () => {
  it('los puntos premian ganar y no dependen del orden de las partidas', () => {
    fc.assert(
      fc.property(
        fc.array(fc.boolean(), { maxLength: 50 }),
        fc.array(fc.boolean(), { maxLength: 50 }),
        (first, second) => {
          const wins = [...first, ...second].filter(Boolean).length;
          const losses = first.length + second.length - wins;
          // Sumar por separado o en conjunto da el mismo puntaje.
          const split =
            communityStandingPoints(first.filter(Boolean).length, first.filter((x) => !x).length) +
            communityStandingPoints(second.filter(Boolean).length, second.filter((x) => !x).length);
          expect(split).toBe(communityStandingPoints(wins, losses));
          // Ganar siempre vale más que perder.
          expect(communityStandingPoints(wins + 1, losses)).toBeGreaterThan(
            communityStandingPoints(wins, losses),
          );
        },
      ),
      { numRuns: 100 },
    );
  });

  it('sin partidas el puntaje es cero y nunca es negativo', () => {
    expect(communityStandingPoints(0, 0)).toBe(0);
    fc.assert(
      fc.property(
        fc.nat({ max: 1000 }),
        fc.nat({ max: 1000 }),
        (won, lost) => communityStandingPoints(won, lost) >= 0,
      ),
      { numRuns: 100 },
    );
  });
});
