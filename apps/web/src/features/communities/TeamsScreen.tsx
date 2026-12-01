import type { Team, TeamInvitation } from '@truco/shared';
import { useCallback, useEffect, useState } from 'react';
import {
  createTeamRequest,
  disbandTeamRequest,
  inviteTeamMemberRequest,
  leaveTeamRequest,
  listTeamInvitationsRequest,
  listTeamsRequest,
  removeTeamMemberRequest,
  respondTeamInvitationRequest,
  transferTeamCaptaincyRequest,
} from '../../lib/api-client.js';
import { TEAM_MODE_LABELS, formatCommunityDate } from './community-labels.js';

/**
 * Equipos o clanes (M11a).
 *
 * Un jugador tiene **un solo equipo activo por modo**, y eso se explica en la pantalla antes
 * de que el servidor lo rechace. Las estadísticas que se ven son las que el servidor calcula
 * desde partidas reales; no hay ningún campo para «declarar» un resultado.
 */
export function TeamsScreen({ currentUserId }: { readonly currentUserId?: string }) {
  const [teams, setTeams] = useState<Team[]>([]);
  const [invitations, setInvitations] = useState<TeamInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [mode, setMode] = useState<'1v1' | '2v2'>('2v2');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [teamResponse, invitationResponse] = await Promise.all([
        listTeamsRequest(),
        listTeamInvitationsRequest(),
      ]);
      setTeams(teamResponse.items);
      setInvitations(invitationResponse.items);
    } catch {
      setError('No pudimos cargar los equipos. Probá de nuevo en un momento.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="space-y-5">
      <header className="space-y-1">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl break-words text-gold">Equipos</h1>
            <p className="text-sm text-white/70">
              Clanes para jugar de a dos y competir en torneos. Un jugador tiene un equipo activo
              por modo: uno de 1 contra 1 y otro de 2 contra 2 como máximo.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setCreating((open) => !open)}
            aria-expanded={creating}
            className="rounded-full bg-gold px-4 py-2 text-sm font-semibold text-black"
          >
            {creating ? 'Cerrar' : 'Crear equipo'}
          </button>
        </div>
      </header>

      {creating ? (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const name = String(data.get('name') ?? '').trim();
            if (name.length < 3) {
              setMessage('El nombre del equipo necesita al menos 3 caracteres.');
              return;
            }
            try {
              const team = await createTeamRequest({ name, mode } as never);
              setCreating(false);
              setMessage(`Creaste «${team.name}»: sos el capitán.`);
              await load();
            } catch (cause) {
              setMessage(cause instanceof Error ? cause.message : 'No pudimos crear el equipo.');
            }
          }}
          className="space-y-3 rounded-2xl border border-white/15 bg-black/30 p-4"
          aria-label="Crear equipo"
        >
          <div className="space-y-1">
            <label htmlFor="team-name" className="block text-sm font-medium text-white/85">
              Nombre
            </label>
            <input
              id="team-name"
              name="name"
              required
              minLength={3}
              maxLength={40}
              className="w-full rounded-xl border border-white/20 bg-black/40 px-3 py-2 text-sm"
              placeholder="Los Pibes del Barrio"
            />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium text-white/85">Modo</legend>
            {(['2v2', '1v1'] as const).map((option) => (
              <label key={option} className="flex items-center gap-2 text-sm text-white/80">
                <input
                  type="radio"
                  name="mode"
                  value={option}
                  checked={mode === option}
                  onChange={() => setMode(option)}
                />
                {TEAM_MODE_LABELS[option]}
              </label>
            ))}
          </fieldset>
          <button
            type="submit"
            className="w-full rounded-xl bg-gold px-4 py-2 text-sm font-semibold text-black sm:w-auto"
          >
            Crear
          </button>
        </form>
      ) : null}

      {message !== null ? (
        <p
          role="status"
          className="rounded-xl border border-white/20 bg-white/5 p-3 text-sm text-white/80"
        >
          {message}
        </p>
      ) : null}

      {invitations.length > 0 ? (
        <section className="space-y-2">
          <h2 className="font-display text-lg text-white">Invitaciones pendientes</h2>
          <ul className="space-y-2">
            {invitations.map((invitation) => (
              <li
                key={invitation.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-gold/40 bg-gold/5 p-3"
              >
                <div>
                  <p className="text-sm text-white/85">{invitation.teamName}</p>
                  <p className="text-xs text-white/55">
                    {TEAM_MODE_LABELS[invitation.mode]} · invita {invitation.invitedByNickname} ·
                    vence {formatCommunityDate(invitation.expiresAt)}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await respondTeamInvitationRequest(invitation.id, { accept: true });
                        setMessage(`Ya sos parte de «${invitation.teamName}».`);
                        await load();
                      } catch (cause) {
                        setMessage(
                          cause instanceof Error
                            ? cause.message
                            : 'No pudimos aceptar la invitación.',
                        );
                      }
                    }}
                    className="rounded-full bg-gold px-3 py-1 text-xs font-semibold text-black"
                  >
                    Aceptar
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await respondTeamInvitationRequest(invitation.id, { accept: false });
                        await load();
                      } catch {
                        setMessage('No pudimos rechazar la invitación.');
                      }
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

      {loading ? (
        <p role="status" className="text-sm text-white/60">
          Cargando equipos…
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
      ) : teams.length === 0 ? (
        <p className="rounded-xl border border-white/15 bg-black/25 p-4 text-sm text-white/65">
          No hay equipos todavía. Creá el primero e invitá a tus compañeros.
        </p>
      ) : (
        <ul className="space-y-3">
          {teams.map((team) => (
            <li key={team.id} className="rounded-2xl border border-white/15 bg-black/30 p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-display text-lg break-words text-white">{team.name}</h2>
                <span className="rounded-full border border-white/20 px-2 py-0.5 text-xs text-white/70">
                  {TEAM_MODE_LABELS[team.mode]}
                </span>
              </div>
              <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-white/55">
                <div className="flex gap-1">
                  <dt>Jugadas</dt>
                  <dd>{team.stats.played}</dd>
                </div>
                <div className="flex gap-1">
                  <dt>Ganadas</dt>
                  <dd>{team.stats.won}</dd>
                </div>
                <div className="flex gap-1">
                  <dt>Perdidas</dt>
                  <dd>{team.stats.lost}</dd>
                </div>
              </dl>
              <p className="mt-2 text-xs text-white/45">
                Sólo cuentan partidas terminadas con todo el plantel en la mesa y sin bots.
              </p>
              <ul className="mt-2 flex flex-wrap gap-2">
                {team.members.map((member) => (
                  <li
                    key={member.userId}
                    className="rounded-full border border-white/15 px-2 py-0.5 text-xs text-white/75"
                  >
                    {member.nickname}
                    {member.isCaptain ? ' · capitán' : ''}
                  </li>
                ))}
              </ul>
              <TeamActions
                team={team}
                currentUserId={currentUserId}
                onChanged={async (text) => {
                  setMessage(text);
                  await load();
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function TeamActions({
  team,
  currentUserId,
  onChanged,
}: {
  readonly team: Team;
  readonly currentUserId?: string;
  readonly onChanged: (message: string) => Promise<void>;
}) {
  const isCaptain = currentUserId !== undefined && team.captainUserId === currentUserId;
  const [inviteId, setInviteId] = useState('');
  const [expanded, setExpanded] = useState(false);

  if (currentUserId === undefined) return null;

  return (
    <div className="mt-3 space-y-2">
      <button
        type="button"
        onClick={() => setExpanded((open) => !open)}
        aria-expanded={expanded}
        className="text-sm text-white/60 underline-offset-2 hover:underline"
      >
        {expanded ? 'Ocultar' : 'Gestionar'}
      </button>
      {expanded ? (
        <div className="space-y-2 rounded-xl border border-white/10 bg-black/20 p-3">
          {isCaptain ? (
            <>
              <div className="space-y-1">
                <label htmlFor={`invite-${team.id}`} className="block text-xs text-white/70">
                  Invitar por identificador de jugador
                </label>
                <div className="flex flex-wrap gap-2">
                  <input
                    id={`invite-${team.id}`}
                    value={inviteId}
                    onChange={(event) => setInviteId(event.target.value)}
                    className="w-64 rounded-xl border border-white/20 bg-black/40 px-3 py-1.5 text-xs"
                    placeholder="00000000-0000-0000-0000-000000000000"
                  />
                  <button
                    type="button"
                    disabled={inviteId.trim().length === 0}
                    onClick={async () => {
                      try {
                        await inviteTeamMemberRequest(team.id, {
                          userId: inviteId.trim(),
                        } as never);
                        setInviteId('');
                        await onChanged('Invitación enviada.');
                      } catch (cause) {
                        await onChanged(
                          cause instanceof Error ? cause.message : 'No pudimos invitar.',
                        );
                      }
                    }}
                    className="rounded-full bg-gold px-3 py-1 text-xs font-semibold text-black disabled:opacity-40"
                  >
                    Invitar
                  </button>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {team.members
                  .filter((member) => member.userId !== team.captainUserId)
                  .map((member) => (
                    <button
                      key={member.userId}
                      type="button"
                      onClick={async () => {
                        try {
                          await removeTeamMemberRequest(team.id, member.userId);
                          await onChanged(`Expulsaste a ${member.nickname}.`);
                        } catch {
                          await onChanged('No pudimos expulsar al integrante.');
                        }
                      }}
                      className="rounded-full border border-red-400/40 px-3 py-1 text-xs text-red-200"
                    >
                      Expulsar a {member.nickname}
                    </button>
                  ))}
                {team.members
                  .filter((member) => member.userId !== team.captainUserId)
                  .map((member) => (
                    <button
                      key={`cap-${member.userId}`}
                      type="button"
                      onClick={async () => {
                        try {
                          await transferTeamCaptaincyRequest(team.id, member.userId);
                          await onChanged(`Ahora ${member.nickname} es capitán.`);
                        } catch {
                          await onChanged('No pudimos transferir la capitanía.');
                        }
                      }}
                      className="rounded-full border border-white/25 px-3 py-1 text-xs"
                    >
                      Dar capitanía a {member.nickname}
                    </button>
                  ))}
              </div>
              <button
                type="button"
                onClick={async () => {
                  try {
                    await disbandTeamRequest(team.id);
                    await onChanged('El equipo quedó disuelto.');
                  } catch {
                    await onChanged('No pudimos disolver el equipo.');
                  }
                }}
                className="rounded-xl border border-red-400/50 px-4 py-1.5 text-xs text-red-200"
              >
                Disolver equipo
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={async () => {
                try {
                  await leaveTeamRequest(team.id);
                  await onChanged('Saliste del equipo.');
                } catch (cause) {
                  await onChanged(
                    cause instanceof Error ? cause.message : 'No pudimos salir del equipo.',
                  );
                }
              }}
              className="rounded-full border border-white/25 px-3 py-1 text-xs"
            >
              Salir del equipo
            </button>
          )}
          <p className="text-xs text-white/40">
            El capitán no puede salir: tiene que transferir la capitanía o disolver el equipo.
          </p>
        </div>
      ) : null}
    </div>
  );
}
