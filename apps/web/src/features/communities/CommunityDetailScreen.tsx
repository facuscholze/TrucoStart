import type {
  BulletinPost,
  CommunityDetail,
  CommunityMember,
  CommunityRoom,
  CommunityStandingsResponse,
} from '@truco/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  createCommunityLinkRequest,
  createCommunityRoomRequest,
  decideCommunityMemberRequest,
  dissolveCommunityRequest,
  getCommunityCodeRequest,
  getCommunityDetailRequest,
  getCommunityStandingsRequest,
  joinCommunityRequest,
  joinCommunityRoomQueueRequest,
  leaveCommunityRequest,
  listBulletinRequest,
  listCommunityMembersRequest,
  listCommunityRoomsRequest,
  publishBulletinPostRequest,
  removeCommunityMemberRequest,
  rotateCommunityCodeRequest,
} from '../../lib/api-client.js';
import {
  COMMUNITY_ROLE_CAPABILITIES,
  COMMUNITY_ROLE_LABELS,
  COMMUNITY_STATUS_LABELS,
  COMMUNITY_VISIBILITY_LABELS,
  STANDING_POINTS_RULE,
  TEAM_MODE_LABELS,
  formatCommunityDate,
  formatEventDate,
} from './community-labels.js';

type Tab = 'tablon' | 'miembros' | 'clasificacion' | 'salas';

const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
  { id: 'tablon', label: 'Tablón' },
  { id: 'miembros', label: 'Miembros' },
  { id: 'clasificacion', label: 'Clasificación' },
  { id: 'salas', label: 'Salas' },
];

/**
 * Detalle de una comunidad (M11a).
 *
 * La pantalla **no decide permisos**: muestra únicamente las acciones que el rol permite y el
 * servidor vuelve a verificarlas en cada petición. Si un botón no aparece es porque el rol no
 * lo habilita; si alguien fuerza la petición, recibe 403 igual.
 */
export function CommunityDetailScreen({
  communityId,
  onBack,
  onOpenRoom,
}: {
  readonly communityId: string;
  readonly onBack: () => void;
  readonly onOpenRoom: (roomId: string) => void;
}) {
  const [community, setCommunity] = useState<CommunityDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('tablon');
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCommunity(await getCommunityDetailRequest(communityId));
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message.length > 0
          ? cause.message
          : 'No pudimos abrir la comunidad. Puede ser privada o haber sido disuelta.',
      );
    } finally {
      setLoading(false);
    }
  }, [communityId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <p role="status" className="text-sm text-white/60">
        Cargando la comunidad…
      </p>
    );
  }

  if (error !== null || community === null) {
    return (
      <div className="space-y-3">
        <p
          role="alert"
          className="rounded-xl border border-red-400/40 bg-red-500/10 p-3 text-sm text-red-200"
        >
          {error ?? 'Comunidad no disponible.'}
        </p>
        <button
          type="button"
          onClick={onBack}
          className="rounded-full border border-white/25 px-4 py-2 text-sm"
        >
          Volver
        </button>
      </div>
    );
  }

  const isOwner = community.myRole === 'OWNER';
  const canModerate = isOwner || community.myRole === 'MODERATOR';
  const isMember = community.myRole !== null;

  return (
    <div className="space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="text-sm text-white/65 underline-offset-2 hover:underline"
      >
        ← Volver a comunidades
      </button>

      <header className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="font-display text-2xl break-words text-gold">{community.name}</h1>
          <span className="rounded-full border border-white/20 px-2 py-0.5 text-xs text-white/70">
            {COMMUNITY_VISIBILITY_LABELS[community.visibility]}
          </span>
        </div>
        {community.description.length > 0 ? (
          <p className="text-sm text-white/75">{community.description}</p>
        ) : null}
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-white/55">
          <li>
            {community.memberCount} de {community.maxMembers} lugares ocupados
          </li>
          <li>Creada el {formatCommunityDate(community.createdAt)}</li>
          {community.myRole !== null ? (
            <li>
              Tu rol:{' '}
              <strong className="text-white/80">{COMMUNITY_ROLE_LABELS[community.myRole]}</strong>
            </li>
          ) : null}
          {isOwner ? (
            <li>
              Sos dueño de {community.ownedCount} de {community.ownedLimit}
            </li>
          ) : null}
          <li>{COMMUNITY_STATUS_LABELS[community.status]}</li>
        </ul>
        {community.suspendedReason !== null ? (
          <p className="rounded-xl border border-amber-400/40 bg-amber-500/10 p-3 text-sm text-amber-100">
            La comunidad está suspendida: {community.suspendedReason}
          </p>
        ) : null}
      </header>

      {notice !== null ? (
        <p
          role="status"
          className="rounded-xl border border-white/20 bg-white/5 p-3 text-sm text-white/80"
        >
          {notice}
        </p>
      ) : null}

      <MembershipActions
        community={community}
        onChanged={async (message) => {
          setNotice(message);
          await load();
        }}
      />

      {isMember ? (
        <>
          <div
            className="flex flex-wrap gap-2"
            role="tablist"
            aria-label="Secciones de la comunidad"
          >
            {TABS.map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                id={`tab-${entry.id}`}
                aria-selected={tab === entry.id}
                aria-controls={`panel-${entry.id}`}
                onClick={() => setTab(entry.id)}
                className={`rounded-full px-3 py-1.5 text-sm ${
                  tab === entry.id ? 'bg-gold text-black' : 'border border-white/20 text-white/80'
                }`}
              >
                {entry.label}
              </button>
            ))}
          </div>

          <section
            role="tabpanel"
            id={`panel-${tab}`}
            aria-labelledby={`tab-${tab}`}
            className="space-y-4"
          >
            {tab === 'tablon' ? (
              <BulletinPanel communityId={community.id} canModerate={canModerate} />
            ) : null}
            {tab === 'miembros' ? (
              <MembersPanel
                communityId={community.id}
                canModerate={canModerate}
                isOwner={isOwner}
                onChanged={async () => {
                  await load();
                }}
              />
            ) : null}
            {tab === 'clasificacion' ? <StandingsPanel communityId={community.id} /> : null}
            {tab === 'salas' ? (
              <RoomsPanel
                communityId={community.id}
                canModerate={canModerate}
                onOpenRoom={onOpenRoom}
              />
            ) : null}
          </section>

          {isOwner ? (
            <OwnerPanel
              community={community}
              onChanged={async (message) => {
                setNotice(message);
                await load();
              }}
              onDissolved={onBack}
            />
          ) : null}
        </>
      ) : (
        <p className="rounded-xl border border-white/15 bg-black/25 p-4 text-sm text-white/65">
          El tablón, la clasificación y las salas son para miembros. Sumate para participar.
        </p>
      )}
    </div>
  );
}

function MembershipActions({
  community,
  onChanged,
}: {
  readonly community: CommunityDetail;
  readonly onChanged: (message: string) => Promise<void>;
}) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (community.myRole !== null) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busy || community.myRole === 'OWNER'}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await leaveCommunityRequest(community.id);
              await onChanged('Saliste de la comunidad.');
            } catch {
              setError('No pudimos salir de la comunidad.');
            } finally {
              setBusy(false);
            }
          }}
          className="rounded-full border border-white/25 px-4 py-2 text-sm disabled:opacity-40"
        >
          Salir de la comunidad
        </button>
        {community.myRole === 'OWNER' ? (
          <p className="text-xs text-white/50">
            Como dueño no podés salir: transferí la propiedad o disolvé la comunidad.
          </p>
        ) : null}
      </div>
    );
  }

  if (community.myRequestPending) {
    return (
      <div className="space-y-2 rounded-xl border border-white/15 bg-black/25 p-3">
        <p className="text-sm text-white/75">
          Tu solicitud está pendiente: un moderador tiene que aprobarla.
        </p>
        <button
          type="button"
          onClick={async () => {
            setBusy(true);
            try {
              await leaveCommunityRequest(community.id);
              await onChanged('Retiraste tu solicitud.');
            } catch {
              setError('No pudimos retirar la solicitud.');
            } finally {
              setBusy(false);
            }
          }}
          className="rounded-full border border-white/25 px-4 py-2 text-sm"
        >
          Retirar solicitud
        </button>
        {error !== null ? <p className="text-sm text-red-300">{error}</p> : null}
      </div>
    );
  }

  return (
    <div className="space-y-3 rounded-2xl border border-white/15 bg-black/25 p-4">
      {community.visibility === 'PUBLIC' ? (
        <button
          type="button"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(null);
            try {
              await joinCommunityRequest(community.id, { method: 'public' });
              await onChanged('Ya sos miembro de la comunidad.');
            } catch (cause) {
              setError(cause instanceof Error ? cause.message : 'No pudimos unirte.');
            } finally {
              setBusy(false);
            }
          }}
          className="w-full rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-black sm:w-auto"
        >
          Unirme
        </button>
      ) : (
        <>
          <div className="space-y-1">
            <label htmlFor="join-code" className="block text-sm text-white/75">
              Código de invitación
            </label>
            <div className="flex flex-wrap gap-2">
              <input
                id="join-code"
                value={code}
                onChange={(event) => setCode(event.target.value.toUpperCase())}
                maxLength={12}
                className="w-40 rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-sm tracking-widest"
                placeholder="ABCD2345"
              />
              <button
                type="button"
                disabled={busy || code.trim().length < 4}
                onClick={async () => {
                  setBusy(true);
                  setError(null);
                  try {
                    const result = await joinCommunityRequest(community.id, {
                      method: 'code',
                      code: code.trim(),
                    });
                    await onChanged(
                      result.status === 'PENDING'
                        ? 'Pedido enviado: esperá la aprobación de un moderador.'
                        : 'Ya sos miembro de la comunidad.',
                    );
                  } catch (cause) {
                    setError(cause instanceof Error ? cause.message : 'El código no es válido.');
                  } finally {
                    setBusy(false);
                  }
                }}
                className="rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-black disabled:opacity-40"
              >
                Entrar con código
              </button>
            </div>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              setError(null);
              try {
                await joinCommunityRequest(community.id, { method: 'request' });
                await onChanged('Solicitud enviada: un moderador tiene que aprobarla.');
              } catch (cause) {
                setError(
                  cause instanceof Error ? cause.message : 'No pudimos enviar la solicitud.',
                );
              } finally {
                setBusy(false);
              }
            }}
            className="rounded-full border border-white/25 px-4 py-2 text-sm"
          >
            Pedir ingreso
          </button>
        </>
      )}
      {error !== null ? (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      ) : null}
    </div>
  );
}

function BulletinPanel({
  communityId,
  canModerate,
}: {
  readonly communityId: string;
  readonly canModerate: boolean;
}) {
  const [posts, setPosts] = useState<BulletinPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPosts((await listBulletinRequest(communityId)).items);
    } catch {
      setError('No pudimos cargar el tablón.');
    } finally {
      setLoading(false);
    }
  }, [communityId]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-3">
      {canModerate ? (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            setFormError(null);
            const data = new FormData(event.currentTarget);
            const body = String(data.get('body') ?? '').trim();
            const isEvent = data.get('kind') === 'EVENT';
            const eventTitle = String(data.get('eventTitle') ?? '').trim();
            const eventDate = String(data.get('eventStartsAt') ?? '');
            if (body.length === 0 || body.length > 280) {
              setFormError('El anuncio necesita entre 1 y 280 caracteres.');
              return;
            }
            if (isEvent && (eventTitle.length < 3 || eventDate.length === 0)) {
              setFormError('Un evento necesita título y fecha.');
              return;
            }
            try {
              await publishBulletinPostRequest(communityId, {
                kind: isEvent ? 'EVENT' : 'ANNOUNCEMENT',
                body,
                ...(isEvent
                  ? { eventTitle, eventStartsAt: new Date(eventDate).toISOString() }
                  : {}),
              } as never);
              await load();
            } catch (cause) {
              setFormError(
                cause instanceof Error ? cause.message : 'No pudimos publicar en el tablón.',
              );
            }
          }}
          className="space-y-2 rounded-2xl border border-white/15 bg-black/25 p-4"
          aria-label="Publicar en el tablón"
        >
          <div className="space-y-1">
            <label htmlFor="bulletin-body" className="block text-sm text-white/80">
              Anuncio
            </label>
            <textarea
              id="bulletin-body"
              name="body"
              rows={3}
              maxLength={280}
              required
              className="w-full rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-sm"
              placeholder="Se arma la mesa de los jueves a las 21."
            />
            <p className="text-xs text-white/50">Texto corto, sin imágenes ni enlaces externos.</p>
          </div>
          <label className="flex items-center gap-2 text-sm text-white/75">
            <input type="checkbox" name="kind" value="EVENT" /> Es un evento programado
          </label>
          <div className="grid gap-2 sm:grid-cols-2">
            <input
              name="eventTitle"
              maxLength={80}
              placeholder="Título del evento"
              className="rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-sm"
            />
            <input
              name="eventStartsAt"
              type="datetime-local"
              className="rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-sm"
            />
          </div>
          {formError !== null ? (
            <p role="alert" className="text-sm text-red-300">
              {formError}
            </p>
          ) : null}
          <button
            type="submit"
            className="rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-black"
          >
            Publicar
          </button>
        </form>
      ) : null}

      {loading ? (
        <p role="status" className="text-sm text-white/60">
          Cargando el tablón…
        </p>
      ) : error !== null ? (
        <p role="alert" className="text-sm text-red-300">
          {error}
        </p>
      ) : posts.length === 0 ? (
        <p className="rounded-xl border border-white/15 bg-black/25 p-4 text-sm text-white/60">
          El tablón está vacío. {canModerate ? 'Publicá el primer anuncio.' : 'Volvé pronto.'}
        </p>
      ) : (
        <ul className="space-y-2">
          {posts.map((post) => (
            <li key={post.id} className="rounded-2xl border border-white/15 bg-black/25 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-xs uppercase tracking-wide text-gold/90">
                  {post.kind === 'EVENT' ? 'Evento' : 'Anuncio'}
                </span>
                <span className="text-xs text-white/45">
                  {formatCommunityDate(post.createdAt)} · {post.authorNickname}
                </span>
              </div>
              {post.eventTitle !== null ? (
                <h3 className="mt-1 font-display text-base text-white">{post.eventTitle}</h3>
              ) : null}
              <p className="mt-1 whitespace-pre-line text-sm text-white/80">{post.body}</p>
              {post.eventStartsAt !== null ? (
                <p className="mt-2 text-xs text-white/60">
                  Cuándo: {formatEventDate(post.eventStartsAt)}
                </p>
              ) : null}
              {post.hidden ? (
                <p className="mt-2 text-xs text-amber-200">Oculto por moderación</p>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function MembersPanel({
  communityId,
  canModerate,
  isOwner,
  onChanged,
}: {
  readonly communityId: string;
  readonly canModerate: boolean;
  readonly isOwner: boolean;
  readonly onChanged: () => Promise<void>;
}) {
  const [members, setMembers] = useState<CommunityMember[]>([]);
  const [pending, setPending] = useState<CommunityMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await listCommunityMembersRequest(communityId);
      setMembers(response.items);
      if (canModerate) {
        const pendingResponse = await listCommunityMembersRequest(`${communityId}?status=PENDING`);
        setPending(pendingResponse.items);
      }
    } catch {
      setError('No pudimos cargar los miembros.');
    } finally {
      setLoading(false);
    }
  }, [communityId, canModerate]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <p role="status" className="text-sm text-white/60">
        Cargando miembros…
      </p>
    );
  }
  if (error !== null) {
    return (
      <p role="alert" className="text-sm text-red-300">
        {error}
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {canModerate && pending.length > 0 ? (
        <section className="space-y-2">
          <h2 className="font-display text-lg text-white">Solicitudes pendientes</h2>
          <ul className="space-y-2">
            {pending.map((member) => (
              <li
                key={member.userId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/15 bg-black/25 p-3"
              >
                <span className="text-sm text-white/85">{member.nickname}</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      await decideCommunityMemberRequest(communityId, member.userId, {
                        decision: 'APPROVE',
                      });
                      await onChanged();
                    }}
                    className="rounded-full bg-gold px-3 py-1 text-xs font-semibold text-black"
                  >
                    Aprobar
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await decideCommunityMemberRequest(communityId, member.userId, {
                        decision: 'REJECT',
                        reason: 'No cumple las reglas de la comunidad',
                      });
                      await onChanged();
                    }}
                    className="rounded-full border border-white/25 px-3 py-1 text-xs"
                  >
                    Rechazar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="space-y-2">
        <h2 className="font-display text-lg text-white">Miembros</h2>
        <ul className="space-y-2">
          {members.map((member) => (
            <li
              key={member.userId}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/15 bg-black/25 p-3"
            >
              <div>
                <p className="text-sm text-white/85">{member.nickname}</p>
                <p className="text-xs text-white/50">
                  {COMMUNITY_ROLE_LABELS[member.role]} · desde{' '}
                  {formatCommunityDate(member.joinedAt)}
                </p>
              </div>
              {isOwner && member.role === 'MEMBER' ? (
                <button
                  type="button"
                  onClick={async () => {
                    const { changeCommunityRoleRequest } = await import('../../lib/api-client.js');
                    await changeCommunityRoleRequest(communityId, member.userId, {
                      role: 'MODERATOR',
                    });
                    await onChanged();
                  }}
                  className="rounded-full border border-white/25 px-3 py-1 text-xs"
                >
                  Hacer moderador
                </button>
              ) : null}
              {canModerate && member.role !== 'OWNER' ? (
                <button
                  type="button"
                  onClick={async () => {
                    await removeCommunityMemberRequest(communityId, member.userId);
                    await onChanged();
                  }}
                  className="rounded-full border border-red-400/40 px-3 py-1 text-xs text-red-200"
                >
                  Expulsar
                </button>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="text-xs text-white/45">
          {COMMUNITY_ROLE_CAPABILITIES.OWNER} Un moderador no cambia roles ni transfiere la
          comunidad.
        </p>
      </section>
    </div>
  );
}

function StandingsPanel({ communityId }: { readonly communityId: string }) {
  const [standings, setStandings] = useState<CommunityStandingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      try {
        const response = await getCommunityStandingsRequest(communityId);
        if (!cancelled) setStandings(response);
      } catch {
        if (!cancelled) setError('No pudimos cargar la clasificación.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [communityId]);

  if (loading) {
    return (
      <p role="status" className="text-sm text-white/60">
        Calculando la clasificación…
      </p>
    );
  }
  if (error !== null) {
    return (
      <p role="alert" className="text-sm text-red-300">
        {error}
      </p>
    );
  }
  if (standings === null || standings.items.length === 0) {
    return (
      <p className="rounded-xl border border-white/15 bg-black/25 p-4 text-sm text-white/60">
        Todavía no hay partidas entre miembros en los últimos {standings?.windowDays ?? 90} días.
        Jugá una mesa con alguien de la comunidad y aparecerá acá.
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <p className="text-xs text-white/55">
        Últimos {standings.windowDays} días. {STANDING_POINTS_RULE} Sólo cuentan partidas terminadas
        entre miembros de la comunidad, sin bots ni práctica.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[28rem] text-left text-sm">
          <caption className="sr-only">Clasificación interna de la comunidad</caption>
          <thead className="text-xs uppercase tracking-wide text-white/50">
            <tr>
              <th scope="col" className="py-2">
                #
              </th>
              <th scope="col" className="py-2">
                Jugador
              </th>
              <th scope="col" className="py-2 text-right">
                Jugadas
              </th>
              <th scope="col" className="py-2 text-right">
                Ganadas
              </th>
              <th scope="col" className="py-2 text-right">
                Puntos
              </th>
            </tr>
          </thead>
          <tbody>
            {standings.items.map((row, index) => (
              <tr key={row.userId} className="border-t border-white/10">
                <td className="py-2 text-white/60">{index + 1}</td>
                <td className="py-2 text-white/85">{row.nickname}</td>
                <td className="py-2 text-right text-white/70">{row.played}</td>
                <td className="py-2 text-right text-white/70">{row.won}</td>
                <td className="py-2 text-right font-semibold text-gold">{row.points}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RoomsPanel({
  communityId,
  canModerate,
  onOpenRoom,
}: {
  readonly communityId: string;
  readonly canModerate: boolean;
  readonly onOpenRoom: (roomId: string) => void;
}) {
  const [rooms, setRooms] = useState<CommunityRoom[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRooms((await listCommunityRoomsRequest(communityId)).items);
    } catch {
      setError('No pudimos cargar las salas.');
    } finally {
      setLoading(false);
    }
  }, [communityId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (loading) {
    return (
      <p role="status" className="text-sm text-white/60">
        Cargando salas…
      </p>
    );
  }
  if (error !== null) {
    return (
      <p role="alert" className="text-sm text-red-300">
        {error}
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {canModerate ? (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const name = String(data.get('name') ?? '').trim();
            if (name.length < 3) return;
            try {
              await createCommunityRoomRequest(communityId, {
                name,
                mode: data.get('mode') === '2v2' ? '2v2' : '1v1',
              });
              await load();
            } catch {
              setError('No pudimos crear la sala.');
            }
          }}
          className="flex flex-wrap items-end gap-2 rounded-2xl border border-white/15 bg-black/25 p-4"
          aria-label="Crear sala permanente"
        >
          <div className="flex-1 space-y-1">
            <label htmlFor="room-name" className="block text-sm text-white/80">
              Nombre de la sala
            </label>
            <input
              id="room-name"
              name="name"
              required
              minLength={3}
              maxLength={40}
              className="w-full rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-sm"
              placeholder="Mesa de los jueves"
            />
          </div>
          <div className="space-y-1">
            <label htmlFor="room-mode" className="block text-sm text-white/80">
              Modo
            </label>
            <select
              id="room-mode"
              name="mode"
              className="rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-sm"
            >
              <option value="1v1">{TEAM_MODE_LABELS['1v1']}</option>
              <option value="2v2">{TEAM_MODE_LABELS['2v2']}</option>
            </select>
          </div>
          <button
            type="submit"
            className="rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-black"
          >
            Crear sala
          </button>
        </form>
      ) : null}

      {message !== null ? (
        <p role="status" className="text-sm text-white/75">
          {message}
        </p>
      ) : null}

      {rooms.length === 0 ? (
        <p className="rounded-xl border border-white/15 bg-black/25 p-4 text-sm text-white/60">
          No hay salas permanentes todavía.
        </p>
      ) : (
        <ul className="space-y-2">
          {rooms.map((room) => (
            <li
              key={room.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/15 bg-black/25 p-3"
            >
              <div>
                <p className="text-sm text-white/85">{room.name}</p>
                <p className="text-xs text-white/50">
                  {TEAM_MODE_LABELS[room.mode]} · {room.waitingCount} en espera de {room.maxWaiting}
                </p>
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const result = await joinCommunityRoomQueueRequest(communityId, room.id);
                      setMessage(
                        result.position > 0
                          ? `Estás en la espera, posición ${result.position}.`
                          : 'Ya estabas en la lista de espera.',
                      );
                      await load();
                    } catch (cause) {
                      setMessage(
                        cause instanceof Error ? cause.message : 'No pudimos entrar a la espera.',
                      );
                    }
                  }}
                  className="rounded-full border border-white/25 px-3 py-1 text-xs"
                >
                  Entrar a la espera
                </button>
                {room.activeTableId !== null ? (
                  <button
                    type="button"
                    onClick={() => onOpenRoom(room.activeTableId as string)}
                    className="rounded-full bg-gold px-3 py-1 text-xs font-semibold text-black"
                  >
                    Ir a la mesa
                  </button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function OwnerPanel({
  community,
  onChanged,
  onDissolved,
}: {
  readonly community: CommunityDetail;
  readonly onChanged: (message: string) => Promise<void>;
  readonly onDissolved: () => void;
}) {
  const [code, setCode] = useState<string | null>(null);
  const [link, setLink] = useState<string | null>(null);
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);

  return (
    <details className="rounded-2xl border border-white/15 bg-black/25 p-4">
      <summary className="cursor-pointer text-sm font-semibold text-white/85">
        Administración de la comunidad
      </summary>
      <div className="mt-3 space-y-4">
        <section className="space-y-2">
          <h3 className="text-sm font-medium text-white/85">Invitaciones</h3>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={async () => {
                try {
                  setCode((await getCommunityCodeRequest(community.id)).code);
                } catch {
                  setError('No pudimos obtener el código.');
                }
              }}
              className="rounded-full border border-white/25 px-3 py-1 text-xs"
            >
              Ver código
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  setCode((await rotateCommunityCodeRequest(community.id)).code);
                } catch {
                  setError('No pudimos rotar el código.');
                }
              }}
              className="rounded-full border border-white/25 px-3 py-1 text-xs"
            >
              Rotar código
            </button>
            <button
              type="button"
              onClick={async () => {
                try {
                  const created = await createCommunityLinkRequest(community.id);
                  setLink(`${window.location.origin}${created.path}`);
                } catch {
                  setError('No pudimos generar el enlace.');
                }
              }}
              className="rounded-full border border-white/25 px-3 py-1 text-xs"
            >
              Generar enlace
            </button>
          </div>
          {code !== null ? (
            <p className="text-sm text-white/80">
              Código: <span className="font-mono tracking-widest text-gold">{code}</span>
            </p>
          ) : null}
          {link !== null ? (
            <p className="break-all text-xs text-white/65">
              Enlace: <span className="text-gold">{link}</span>
            </p>
          ) : null}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-medium text-white/85">Disolver la comunidad</h3>
          <p className="text-xs text-white/55">
            Se cierra para siempre y el código deja de servir. Las partidas y el historial no se
            borran.
          </p>
          <div className="flex flex-wrap gap-2">
            <label htmlFor="dissolve-confirm" className="sr-only">
              Escribí DISOLVER para confirmar
            </label>
            <input
              id="dissolve-confirm"
              value={confirm}
              onChange={(event) => setConfirm(event.target.value)}
              className="w-40 rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-sm"
              placeholder="DISOLVER"
            />
            <button
              type="button"
              disabled={confirm !== 'DISOLVER'}
              onClick={async () => {
                try {
                  await dissolveCommunityRequest(community.id);
                  onDissolved();
                } catch {
                  setError('No pudimos disolver la comunidad.');
                }
              }}
              className="rounded-xl border border-red-400/50 px-4 py-2 text-sm text-red-200 disabled:opacity-40"
            >
              Disolver
            </button>
          </div>
        </section>

        <button
          type="button"
          onClick={async () => {
            await onChanged('Datos actualizados.');
          }}
          className="text-xs text-white/50 underline-offset-2 hover:underline"
        >
          Refrescar datos
        </button>

        {error !== null ? (
          <p role="alert" className="text-sm text-red-300">
            {error}
          </p>
        ) : null}
      </div>
    </details>
  );
}
