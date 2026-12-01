import type { CommunitySummary } from '@truco/shared';
import { useCallback, useEffect, useState } from 'react';
import { createCommunityRequest, listCommunitiesRequest } from '../../lib/api-client.js';
import { COMMUNITY_VISIBILITY_LABELS, formatCommunityDate } from './community-labels.js';

type Scope = 'discover' | 'mine' | 'pending';

const SCOPES: readonly { readonly id: Scope; readonly label: string; readonly hint: string }[] = [
  {
    id: 'discover',
    label: 'Descubrir',
    hint: 'Comunidades públicas para sumarte hoy.',
  },
  {
    id: 'mine',
    label: 'Mis comunidades',
    hint: 'Donde ya sos miembro, moderador o dueño.',
  },
  {
    id: 'pending',
    label: 'Solicitudes',
    hint: 'Comunidades privadas que esperan que te aprueben.',
  },
];

/**
 * Listado de comunidades (M11a): descubrir, las mías y mis solicitudes pendientes.
 *
 * Estados explícitos de carga, error y vacío. Mobile-first: una columna, tarjetas grandes y
 * el alta en un panel que se abre desde el encabezado.
 */
export function CommunitiesScreen({
  onOpenCommunity,
}: {
  readonly onOpenCommunity: (id: string) => void;
}) {
  const [scope, setScope] = useState<Scope>('discover');
  const [search, setSearch] = useState('');
  const [items, setItems] = useState<CommunitySummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await listCommunitiesRequest({
        scope,
        limit: 30,
        ...(scope === 'discover' && search.trim().length > 0 ? { search: search.trim() } : {}),
      });
      setItems(response.items);
    } catch {
      setError('No pudimos cargar las comunidades. Probá de nuevo en un momento.');
    } finally {
      setLoading(false);
    }
  }, [scope, search]);

  useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreateError(null);
    const data = new FormData(event.currentTarget);
    const name = String(data.get('name') ?? '').trim();
    const description = String(data.get('description') ?? '').trim();
    const visibility = data.get('visibility') === 'PRIVATE' ? 'PRIVATE' : 'PUBLIC';
    if (name.length < 3) {
      setCreateError('El nombre necesita al menos 3 caracteres.');
      return;
    }
    try {
      const community = await createCommunityRequest({
        name,
        description,
        visibility,
      } as never);
      setCreating(false);
      onOpenCommunity(community.id);
    } catch (cause) {
      setCreateError(
        cause instanceof Error
          ? cause.message
          : 'No pudimos crear la comunidad. Revisá el nombre y la descripción.',
      );
    }
  }

  const activeScope = SCOPES.find((entry) => entry.id === scope);

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl break-words text-gold">Comunidades</h1>
            <p className="text-sm text-white/70">
              Juntadas, tablón de anuncios, salas privadas y clasificación interna. Sin cuotas ni
              pagos: participar es gratis.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreating((open) => !open)}
            aria-expanded={creating}
            className="rounded-full bg-gold px-4 py-2 text-sm font-semibold text-black"
          >
            {creating ? 'Cerrar' : 'Crear comunidad'}
          </button>
        </div>
      </header>

      {creating ? (
        <form
          onSubmit={handleCreate}
          className="space-y-3 rounded-2xl border border-white/15 bg-black/30 p-4"
          aria-label="Crear comunidad"
        >
          <div className="space-y-1">
            <label htmlFor="community-name" className="block text-sm font-medium text-white/85">
              Nombre
            </label>
            <input
              id="community-name"
              name="name"
              required
              minLength={3}
              maxLength={40}
              className="w-full rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-sm"
              placeholder="Los del Fondo"
            />
            <p className="text-xs text-white/50">
              Hasta 40 caracteres. No se permiten nombres que imiten a la plataforma.
            </p>
          </div>
          <div className="space-y-1">
            <label
              htmlFor="community-description"
              className="block text-sm font-medium text-white/85"
            >
              Descripción
            </label>
            <textarea
              id="community-description"
              name="description"
              maxLength={280}
              rows={3}
              className="w-full rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-sm"
              placeholder="Truco de los jueves en el club, con torneo interno cada mes."
            />
            <p className="text-xs text-white/50">Hasta 280 caracteres, sin enlaces externos.</p>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-white/85">Visibilidad</legend>
            <label className="flex items-start gap-2 text-sm text-white/80">
              <input
                type="radio"
                name="visibility"
                value="PUBLIC"
                defaultChecked
                className="mt-1"
              />
              <span>
                <span className="font-medium">Pública</span>
                <span className="block text-xs text-white/55">
                  {COMMUNITY_VISIBILITY_LABELS.PUBLIC}: cualquiera puede entrar.
                </span>
              </span>
            </label>
            <label className="flex items-start gap-2 text-sm text-white/80">
              <input type="radio" name="visibility" value="PRIVATE" className="mt-1" />
              <span>
                <span className="font-medium">Privada</span>
                <span className="block text-xs text-white/55">
                  {COMMUNITY_VISIBILITY_LABELS.PRIVATE}: se entra con código, enlace o solicitud.
                </span>
              </span>
            </label>
          </fieldset>
          {createError !== null ? (
            <p role="alert" className="text-sm text-red-300">
              {createError}
            </p>
          ) : null}
          <button
            type="submit"
            className="w-full rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-black sm:w-auto"
          >
            Crear
          </button>
        </form>
      ) : null}

      <div className="flex flex-wrap gap-2" role="group" aria-label="Sección de comunidades">
        {SCOPES.map((entry) => (
          <button
            key={entry.id}
            type="button"
            onClick={() => setScope(entry.id)}
            aria-pressed={scope === entry.id}
            className={`rounded-full px-3 py-1.5 text-sm ${
              scope === entry.id ? 'bg-gold text-black' : 'border border-white/20 text-white/80'
            }`}
          >
            {entry.label}
          </button>
        ))}
      </div>

      {scope === 'discover' ? (
        <div className="space-y-1">
          <label htmlFor="community-search" className="block text-sm text-white/70">
            Buscar por nombre
          </label>
          <input
            id="community-search"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="w-full rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-sm"
            placeholder="Club, barrio, grupo…"
          />
        </div>
      ) : null}

      <p className="text-sm text-white/60">{activeScope?.hint}</p>

      {loading ? (
        <p role="status" className="text-sm text-white/60">
          Cargando comunidades…
        </p>
      ) : error !== null ? (
        <div
          role="alert"
          className="space-y-2 rounded-xl border border-red-400/40 bg-red-500/10 p-3"
        >
          <p className="text-sm text-red-200">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="rounded-full border border-red-300/50 px-3 py-1 text-sm text-red-100"
          >
            Reintentar
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-white/15 bg-black/25 p-4 text-sm text-white/65">
          {scope === 'discover'
            ? 'No hay comunidades públicas todavía. Creá la primera y compartí el código.'
            : scope === 'mine'
              ? 'Todavía no estás en ninguna comunidad. Buscá una en «Descubrir».'
              : 'No tenés solicitudes pendientes.'}
        </p>
      ) : (
        <ul className="space-y-3">
          {items.map((community) => (
            <li key={community.id}>
              <button
                type="button"
                onClick={() => onOpenCommunity(community.id)}
                className="w-full rounded-2xl border border-white/15 bg-black/30 p-4 text-left transition hover:border-gold/60"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-display text-lg break-words text-white">{community.name}</h2>
                  <span className="rounded-full border border-white/20 px-2 py-0.5 text-xs text-white/70">
                    {COMMUNITY_VISIBILITY_LABELS[community.visibility]}
                  </span>
                </div>
                {community.description.length > 0 ? (
                  <p className="mt-1 line-clamp-2 text-sm text-white/70">{community.description}</p>
                ) : null}
                <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-white/55">
                  <div className="flex gap-1">
                    <dt>Miembros</dt>
                    <dd>
                      {community.memberCount} de {community.maxMembers}
                    </dd>
                  </div>
                  <div className="flex gap-1">
                    <dt>Creada</dt>
                    <dd>{formatCommunityDate(community.createdAt)}</dd>
                  </div>
                  {community.myRole !== null ? (
                    <div className="flex gap-1">
                      <dt>Mi rol</dt>
                      <dd>{community.myRole}</dd>
                    </div>
                  ) : null}
                  {community.myRequestPending ? (
                    <div>
                      <dd className="text-gold">Solicitud pendiente</dd>
                    </div>
                  ) : null}
                </dl>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
