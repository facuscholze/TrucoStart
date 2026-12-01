import type {
  AdminCommunityAuditResponse,
  AdminCommunityListResponse,
  AdminCommunitySummary,
  CommunityStatus,
} from '@truco/shared';
import { useState, type FormEvent } from 'react';
import { Button, Card, EmptyState, Field, inputClass, StatusPill } from './primitives.js';

const STATUS_LABELS: Record<CommunityStatus, string> = {
  ACTIVE: 'Activa',
  SUSPENDED: 'Suspendida',
  DISSOLVED: 'Disuelta',
};

const STATUS_TONE: Record<CommunityStatus, 'neutral' | 'sky' | 'gold' | 'danger' | 'success'> = {
  ACTIVE: 'success',
  SUSPENDED: 'danger',
  DISSOLVED: 'neutral',
};

const FILTERS: ReadonlyArray<{ readonly label: string; readonly value: CommunityStatus | '' }> = [
  { label: 'Todas', value: '' },
  { label: 'Activas', value: 'ACTIVE' },
  { label: 'Suspendidas', value: 'SUSPENDED' },
  { label: 'Disueltas', value: 'DISSOLVED' },
];

/** Motivo mínimo del servidor: 5 caracteres. Se avisa antes de mandar el formulario. */
const MIN_REASON = 5;

/**
 * Moderación de comunidades (M11a).
 *
 * Tres diferencias con el panel de ligas que importan y se ven en la pantalla:
 *
 * - **Suspender es reversible, disolver no.** Los botones están separados y el disolver pide
 *   confirmación escrita, para que no se dispare por un clic apurado.
 * - **El motivo es obligatorio** en las tres acciones: el servidor lo exige y lo guarda en la
 *   auditoría; la pantalla no deja mandar un motivo vacío.
 * - **Nada se borra.** Ocultar una publicación solo la marca; la vista lo dice.
 */
export function CommunitiesAdminView({
  data,
  filters,
  audit,
  busy,
  error,
  onFilterChange,
  onOpenAudit,
  onCloseAudit,
  onSuspend,
  onUnsuspend,
  onDissolve,
  onHidePost,
}: {
  readonly data: AdminCommunityListResponse;
  readonly filters: { readonly status?: CommunityStatus | undefined };
  readonly audit: AdminCommunityAuditResponse | null;
  readonly busy: boolean;
  readonly error: string | null;
  readonly onFilterChange: (status?: CommunityStatus) => void;
  readonly onOpenAudit: (communityId: string) => void;
  readonly onCloseAudit: () => void;
  readonly onSuspend: (communityId: string, reason: string) => void;
  readonly onUnsuspend: (communityId: string) => void;
  readonly onDissolve: (communityId: string, reason: string) => void;
  readonly onHidePost: (communityId: string, postId: string, reason: string) => void;
}) {
  return (
    <div className="space-y-4">
      <Card
        title="Comunidades"
        subtitle="Moderación del contenido de las comunidades: tablón, miembros y disolución. Toda acción exige motivo y queda auditada."
      >
        <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar por estado">
          {FILTERS.map((filter) => (
            <button
              key={filter.value}
              type="button"
              onClick={() => onFilterChange(filter.value === '' ? undefined : filter.value)}
              aria-pressed={(filters.status ?? '') === filter.value}
              className={`rounded-full px-3 py-1.5 text-sm ${
                (filters.status ?? '') === filter.value
                  ? 'bg-gold text-black'
                  : 'border border-white/20 text-white/80'
              }`}
            >
              {filter.label}
            </button>
          ))}
        </div>

        {error !== null ? (
          <p role="alert" className="mt-3 rounded-lg bg-red-500/10 p-2 text-sm text-red-200">
            {error}
          </p>
        ) : null}

        {data.items.length === 0 ? (
          <EmptyState>No hay comunidades que coincidan con el filtro.</EmptyState>
        ) : (
          <ul className="mt-3 space-y-3">
            {data.items.map((community) => (
              <li key={community.id}>
                <CommunityRow
                  community={community}
                  busy={busy}
                  onOpenAudit={onOpenAudit}
                  onSuspend={onSuspend}
                  onUnsuspend={onUnsuspend}
                  onDissolve={onDissolve}
                  onHidePost={onHidePost}
                />
              </li>
            ))}
          </ul>
        )}
      </Card>

      {audit !== null ? (
        <Card
          title="Bitácora de la comunidad"
          subtitle="Acciones de los dueños y del staff, de la más reciente a la más antigua."
        >
          <Button variant="ghost" onClick={onCloseAudit} disabled={busy}>
            Cerrar bitácora
          </Button>
          {audit.items.length === 0 ? (
            <EmptyState>La comunidad no tiene acciones registradas.</EmptyState>
          ) : (
            <ul className="mt-3 space-y-2 text-sm">
              {audit.items.map((entry) => (
                <li key={entry.id} className="rounded-lg border border-white/10 p-2">
                  <p className="font-medium text-white/85">{entry.action}</p>
                  <p className="text-xs text-white/55">
                    {new Date(entry.createdAt).toLocaleString('es-AR')}
                    {entry.actorId === null ? ' · acción de la plataforma' : ''}
                  </p>
                  {entry.detail !== null ? (
                    <pre className="mt-1 overflow-x-auto text-xs text-white/50">
                      {JSON.stringify(entry.detail)}
                    </pre>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}
    </div>
  );
}

function CommunityRow({
  community,
  busy,
  onOpenAudit,
  onSuspend,
  onUnsuspend,
  onDissolve,
  onHidePost,
}: {
  readonly community: AdminCommunitySummary;
  readonly busy: boolean;
  readonly onOpenAudit: (communityId: string) => void;
  readonly onSuspend: (communityId: string, reason: string) => void;
  readonly onUnsuspend: (communityId: string) => void;
  readonly onDissolve: (communityId: string, reason: string) => void;
  readonly onHidePost: (communityId: string, postId: string, reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const [confirmName, setConfirmName] = useState('');
  const [postId, setPostId] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  function requireReason(): string | null {
    if (reason.trim().length < MIN_REASON) {
      setLocalError(`El motivo necesita al menos ${MIN_REASON} caracteres.`);
      return null;
    }
    setLocalError(null);
    return reason.trim();
  }

  function handleSuspend(event: FormEvent) {
    event.preventDefault();
    const value = requireReason();
    if (value !== null) onSuspend(community.id, value);
  }

  function handleDissolve(event: FormEvent) {
    event.preventDefault();
    if (confirmName !== community.name) {
      setLocalError('Escribí el nombre exacto de la comunidad para confirmar.');
      return;
    }
    const value = requireReason();
    if (value !== null) onDissolve(community.id, value);
  }

  function handleHide(event: FormEvent) {
    event.preventDefault();
    if (postId.trim().length === 0) {
      setLocalError('Indicá el identificador de la publicación a ocultar.');
      return;
    }
    const value = requireReason();
    if (value !== null) onHidePost(community.id, postId.trim(), value);
  }

  return (
    <div className="rounded-xl border border-white/15 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-medium text-white/90">{community.name}</p>
          <p className="text-xs text-white/55">
            Dueño: {community.ownerNickname} ·{' '}
            {community.visibility === 'PUBLIC' ? 'Pública' : 'Privada'} · {community.memberCount}/
            {community.maxMembers} miembros
          </p>
          <p className="text-xs text-white/45">
            Creada el {new Date(community.createdAt).toLocaleDateString('es-AR')} · Reportes
            abiertos: {community.reportCount}
          </p>
        </div>
        <StatusPill tone={STATUS_TONE[community.status]}>
          {STATUS_LABELS[community.status]}
        </StatusPill>
      </div>

      {community.suspendedReason !== null ? (
        <p className="mt-2 rounded-lg bg-amber-500/10 p-2 text-xs text-amber-100">
          Motivo de la suspensión: {community.suspendedReason}
        </p>
      ) : null}

      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <Field
          label="Motivo de la acción"
          hint={`Al menos ${MIN_REASON} caracteres; queda en la auditoría.`}
        >
          <textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={2}
            className={inputClass}
            placeholder="Contenido reportado por varias cuentas"
          />
        </Field>

        <div className="flex flex-wrap items-start gap-2">
          <Button variant="ghost" onClick={() => onOpenAudit(community.id)} disabled={busy}>
            Ver bitácora
          </Button>
          {community.status === 'ACTIVE' ? (
            <form onSubmit={handleSuspend}>
              <Button type="submit" variant="primary" disabled={busy}>
                Suspender
              </Button>
            </form>
          ) : null}
          {community.status === 'SUSPENDED' ? (
            <Button variant="primary" onClick={() => onUnsuspend(community.id)} disabled={busy}>
              Levantar suspensión
            </Button>
          ) : null}
        </div>
      </div>

      {community.status !== 'DISSOLVED' ? (
        <form
          onSubmit={handleDissolve}
          className="mt-3 space-y-2 rounded-lg border border-red-400/30 p-2"
        >
          <p className="text-xs text-red-200">
            Disolver es definitivo: la comunidad se cierra, el código se invalida y el historial se
            conserva.
          </p>
          <Field label={`Escribí «${community.name}» para confirmar`}>
            <input
              value={confirmName}
              onChange={(event) => setConfirmName(event.target.value)}
              className={inputClass}
              autoComplete="off"
            />
          </Field>
          <Button type="submit" variant="danger" disabled={busy}>
            Disolver comunidad
          </Button>
        </form>
      ) : null}

      <form onSubmit={handleHide} className="mt-3 space-y-2 rounded-lg border border-white/10 p-2">
        <p className="text-xs text-white/55">
          Ocultar una publicación del tablón: no se borra, queda marcada para revisión.
        </p>
        <Field label="Identificador de la publicación">
          <input
            value={postId}
            onChange={(event) => setPostId(event.target.value)}
            className={inputClass}
            placeholder="00000000-0000-0000-0000-000000000000"
          />
        </Field>
        <Button type="submit" variant="ghost" disabled={busy}>
          Ocultar publicación
        </Button>
      </form>

      {localError !== null ? (
        <p role="alert" className="mt-2 text-sm text-red-200">
          {localError}
        </p>
      ) : null}
    </div>
  );
}
