import {
  type AuthUserSummary,
  LEGAL_DOCUMENT_SLUGS,
  LEGAL_MIN_AGE_DEFAULT,
  type LegalDocumentSlug,
} from '@truco/shared';
import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { AppShell } from './components/AppShell.js';
import { RouteFallback } from './components/RouteFallback.js';
import { OnboardingModal } from './components/OnboardingModal.js';
import type { AuthTab } from './features/auth/AuthScreen.js';
import { SocialRealtimeProvider } from './features/social/SocialRealtimeProvider.js';
import { HomeScreen } from './features/home/HomeScreen.js';
import {
  createGuestSessionRequest,
  getLegalStatusRequest,
  getMeRequest,
} from './lib/api-client.js';
import {
  applyPreferencesToDocument,
  loadClientPreferences,
  markOnboardingSeen,
} from './lib/preferences.js';

/**
 * Playground de la mesa de desarrollo: **nunca** entra al bundle de producción.
 *
 * La condición es una comparación literal con `'1'` (y no `import.meta.env.DEV`) porque Vite
 * pliega la constante en el build y elimina el `import()` dinámico: con `import.meta.env.DEV`
 * el chunk del playground se emitía igual si el build corría sin `NODE_ENV=production` (por
 * ejemplo `NODE_ENV=test`, que es lo que exporta el job de CI), y la guarda del bundle lo
 * detectaba con razón. `VITE_DEV_MESA=1` es la única excepción, para las auditorías de axe de
 * la mesa de seis en `vite preview`.
 */
const DEV_MESA_ENABLED = import.meta.env.VITE_DEV_MESA === '1';

const DevMesaLazy = DEV_MESA_ENABLED ? lazy(() => import('./dev/DevMesaBotPlayground.js')) : null;

const LiveMesaRouteLazy = lazy(() =>
  import('./features/mesa/LiveMesaRoute.js').then((m) => ({ default: m.LiveMesaRoute })),
);
const SpectatorRouteLazy = lazy(() =>
  import('./features/espectador/SpectatorRoute.js').then((m) => ({ default: m.SpectatorRoute })),
);
const LobbyScreenLazy = lazy(() =>
  import('./features/lobby/LobbyScreen.js').then((m) => ({ default: m.LobbyScreen })),
);
const LeaderboardScreenLazy = lazy(() =>
  import('./features/ratings/LeaderboardScreen.js').then((m) => ({ default: m.LeaderboardScreen })),
);
const WaitingRoomScreenLazy = lazy(() =>
  import('./features/waiting-room/WaitingRoomScreen.js').then((m) => ({
    default: m.WaitingRoomScreen,
  })),
);
const PlayerProfileScreenLazy = lazy(() =>
  import('./features/profile/PlayerProfileScreen.js').then((m) => ({
    default: m.PlayerProfileScreen,
  })),
);
const SocialScreenLazy = lazy(() =>
  import('./features/social/SocialScreen.js').then((m) => ({ default: m.SocialScreen })),
);
const ProgressionScreenLazy = lazy(() =>
  import('./features/progression/ProgressionScreen.js').then((m) => ({
    default: m.ProgressionScreen,
  })),
);
const ProfileScreenLazy = lazy(() =>
  import('./features/profile/ProfileScreen.js').then((m) => ({ default: m.ProfileScreen })),
);
const LearnScreenLazy = lazy(() =>
  import('./features/learn/LearnScreen.js').then((m) => ({ default: m.LearnScreen })),
);
const ScorerScreenLazy = lazy(() =>
  import('./features/scorer/ScorerScreen.js').then((m) => ({ default: m.ScorerScreen })),
);
const AuthScreenLazy = lazy(() =>
  import('./features/auth/AuthScreen.js').then((m) => ({ default: m.AuthScreen })),
);
const LegalScreenLazy = lazy(() =>
  import('./features/legal/LegalScreen.js').then((m) => ({ default: m.LegalScreen })),
);
const TournamentsScreenLazy = lazy(() =>
  import('./features/tournaments/TournamentsScreen.js').then((m) => ({
    default: m.TournamentsScreen,
  })),
);
const CommunitiesScreenLazy = lazy(() =>
  import('./features/communities/CommunitiesScreen.js').then((m) => ({
    default: m.CommunitiesScreen,
  })),
);
const CommunityDetailScreenLazy = lazy(() =>
  import('./features/communities/CommunityDetailScreen.js').then((m) => ({
    default: m.CommunityDetailScreen,
  })),
);
const TeamsScreenLazy = lazy(() =>
  import('./features/communities/TeamsScreen.js').then((m) => ({ default: m.TeamsScreen })),
);
const LeaguesScreenLazy = lazy(() =>
  import('./features/leagues/LeaguesScreen.js').then((m) => ({ default: m.LeaguesScreen })),
);
const LeagueDetailScreenLazy = lazy(() =>
  import('./features/leagues/LeagueDetailScreen.js').then((m) => ({
    default: m.LeagueDetailScreen,
  })),
);
const TournamentDetailScreenLazy = lazy(() =>
  import('./features/tournaments/TournamentDetailScreen.js').then((m) => ({
    default: m.TournamentDetailScreen,
  })),
);

type ParsedAppRoute =
  | { kind: 'dev-mesa' }
  | { kind: 'live-mesa'; roomId: string; joinCode: string | null; isPractice: boolean }
  | {
      kind: 'spectator';
      roomId: string;
      link: { expires: string; link: string; sig: string } | null;
    }
  | { kind: 'waiting-room'; tableId: string }
  | { kind: 'lobby'; inviteOrCode: string | null }
  | { kind: 'ranking' }
  | { kind: 'profile' }
  | { kind: 'social' }
  | { kind: 'progression' }
  | { kind: 'tournaments' }
  | { kind: 'tournament-detail'; tournamentId: string }
  | { kind: 'leagues' }
  | { kind: 'league-detail'; leagueId: string }
  | { kind: 'communities' }
  | { kind: 'community-detail'; communityId: string }
  | { kind: 'teams' }
  | { kind: 'player-profile'; userId: string }
  | { kind: 'learn' }
  | { kind: 'scorer' }
  | {
      kind: 'auth';
      tab?: AuthTab;
      resetToken: string | null;
      verifyToken: string | null;
    }
  | { kind: 'legal'; slug: LegalDocumentSlug | null }
  | { kind: 'home' };

function parseRoute(pathname: string, search: string): ParsedAppRoute {
  if (DEV_MESA_ENABLED && pathname === '/dev/mesa') {
    return { kind: 'dev-mesa' };
  }

  const params = new URLSearchParams(search);

  /**
   * `/mesa/:id/mirar` es la vista de espectador, y va **antes** que `/mesa/:id`: si no, el patrón
   * de la mesa en vivo no matchea (tiene un segmento más) pero conviene que el orden lo diga.
   *
   * Los tres parámetros del enlace firmado (`expires`, `link`, `sig`) se conservan tal cual para
   * mandarlos a la API: la firma se valida en el servidor, nunca en el navegador.
   */
  const spectatorMatch = /^\/mesa\/([a-zA-Z0-9_-]{3,64})\/mirar$/.exec(pathname);
  if (spectatorMatch?.[1]) {
    const expires = params.get('expires');
    const link = params.get('link');
    const sig = params.get('sig');
    return {
      kind: 'spectator',
      roomId: spectatorMatch[1],
      link: expires && link && sig ? { expires, link, sig } : null,
    };
  }

  const mesaMatch = /^\/mesa\/([a-zA-Z0-9_-]{3,64})$/.exec(pathname);
  if (mesaMatch?.[1]) {
    return {
      kind: 'live-mesa',
      roomId: mesaMatch[1],
      joinCode: params.get('code'),
      isPractice: params.get('practice') === '1',
    };
  }

  const salaMatch = /^\/sala\/([a-zA-Z0-9_-]{3,64})$/.exec(pathname);
  if (salaMatch?.[1]) {
    return { kind: 'waiting-room', tableId: salaMatch[1] };
  }

  if (pathname === '/lobby' || pathname === '/unirse') {
    return {
      kind: 'lobby',
      inviteOrCode: params.get('invite') ?? params.get('code'),
    };
  }

  if (pathname === '/ranking') {
    return { kind: 'ranking' };
  }

  if (pathname === '/progreso') {
    return { kind: 'progression' };
  }

  if (pathname === '/torneos') {
    return { kind: 'tournaments' };
  }

  if (pathname === '/ligas') {
    return { kind: 'leagues' };
  }

  const ligaMatch = /^\/ligas\/([a-zA-Z0-9-]{8,64})$/.exec(pathname);
  if (ligaMatch?.[1]) {
    return { kind: 'league-detail', leagueId: ligaMatch[1] };
  }

  if (pathname === '/comunidades') {
    return { kind: 'communities' };
  }

  const comunidadMatch = /^\/comunidades\/([a-zA-Z0-9-]{8,64})$/.exec(pathname);
  if (comunidadMatch?.[1]) {
    return { kind: 'community-detail', communityId: comunidadMatch[1] };
  }

  if (pathname === '/equipos') {
    return { kind: 'teams' };
  }

  const torneoMatch = /^\/torneos\/([a-zA-Z0-9-]{8,64})$/.exec(pathname);
  if (torneoMatch?.[1]) {
    return { kind: 'tournament-detail', tournamentId: torneoMatch[1] };
  }

  if (pathname === '/perfil') {
    return { kind: 'profile' };
  }

  if (pathname === '/amigos') {
    return { kind: 'social' };
  }

  const jugadorMatch = /^\/jugador\/([a-zA-Z0-9_-]{3,64})$/.exec(pathname);
  if (jugadorMatch?.[1]) {
    return { kind: 'player-profile', userId: jugadorMatch[1] };
  }

  if (pathname === '/aprender') {
    return { kind: 'learn' };
  }

  if (pathname === '/anotador') {
    return { kind: 'scorer' };
  }

  // Páginas legales: índice en /legal y un documento por slug conocido.
  if (pathname === '/legal' || pathname === '/legal/') {
    return { kind: 'legal', slug: null };
  }
  const legalMatch = /^\/legal\/([a-z-]{3,32})$/.exec(pathname);
  if (legalMatch?.[1] && (LEGAL_DOCUMENT_SLUGS as readonly string[]).includes(legalMatch[1])) {
    return { kind: 'legal', slug: legalMatch[1] as LegalDocumentSlug };
  }

  if (
    pathname === '/acceso' ||
    pathname === '/login' ||
    pathname === '/registro' ||
    pathname === '/recuperar'
  ) {
    const rawTab = params.get('tab');
    const inferredTab: AuthTab | undefined =
      rawTab === 'login' || rawTab === 'register' || rawTab === 'promote' || rawTab === 'recover'
        ? rawTab
        : pathname === '/registro'
          ? 'register'
          : pathname === '/recuperar'
            ? 'recover'
            : pathname === '/login'
              ? 'login'
              : undefined;
    const baseAuth: ParsedAppRoute = {
      kind: 'auth',
      resetToken: params.get('resetToken'),
      verifyToken: params.get('verifyToken'),
    };
    return inferredTab ? { ...baseAuth, tab: inferredTab } : baseAuth;
  }

  return { kind: 'home' };
}

export function App() {
  const [locationState, setLocationState] = useState(() => ({
    pathname: typeof window !== 'undefined' ? window.location.pathname : '/',
    search: typeof window !== 'undefined' ? window.location.search : '',
  }));

  const [currentUser, setCurrentUser] = useState<AuthUserSummary | null>(null);
  const [sessionLoading, setSessionLoading] = useState<boolean>(true);
  const [onboardingOpen, setOnboardingOpen] = useState<boolean>(false);
  const [onboardingBusy, setOnboardingBusy] = useState<boolean>(false);
  /**
   * Edad mínima vigente, informada por la API. Arranca en el valor por defecto
   * para poder pintar la pantalla aunque la API todavía no haya respondido; si
   * la API falla, se mantiene el default conservador (nunca queda en 0).
   */
  const [legalMinAge, setLegalMinAge] = useState<number>(LEGAL_MIN_AGE_DEFAULT);

  useEffect(() => {
    applyPreferencesToDocument(loadClientPreferences());
  }, []);

  useEffect(() => {
    let active = true;
    void getLegalStatusRequest()
      .then((status) => {
        if (active && Number.isInteger(status.minAge) && status.minAge > 0) {
          setLegalMinAge(status.minAge);
        }
      })
      .catch(() => {
        // Se conserva el mínimo por defecto: es el valor más conservador.
      });
    return () => {
      active = false;
    };
  }, []);

  const navigate = useCallback((to: string) => {
    if (typeof window === 'undefined') return;
    window.history.pushState({}, '', to);
    setLocationState({
      pathname: window.location.pathname,
      search: window.location.search,
    });
    window.scrollTo?.({ top: 0 });
  }, []);
  const handleSessionChanged = useCallback((user: AuthUserSummary | null) => {
    setCurrentUser(user);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onPopState = () => {
      setLocationState({
        pathname: window.location.pathname,
        search: window.location.search,
      });
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    let active = true;
    void getMeRequest()
      .then((me) => {
        if (!active) return;
        setCurrentUser(me.user);
      })
      .catch(() => {
        // Sin sesión previa activa: el jugador puede elegir invitado, login o registro libremente
      })
      .finally(() => {
        if (active) setSessionLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const route = parseRoute(locationState.pathname, locationState.search);

  if (route.kind === 'dev-mesa' && DevMesaLazy) {
    return (
      <SocialRealtimeProvider enabled={currentUser !== null}>
        <Suspense fallback={<div className="min-h-screen bg-surface text-ivory p-6" />}>
          <DevMesaLazy onExitHome={() => navigate('/')} />
        </Suspense>
      </SocialRealtimeProvider>
    );
  }

  if (route.kind === 'spectator') {
    return (
      <Suspense fallback={<div className="min-h-screen bg-surface text-ivory p-6" />}>
        <SpectatorRouteLazy
          roomId={route.roomId}
          link={route.link}
          onExit={() => navigate('/lobby')}
        />
      </Suspense>
    );
  }

  if (route.kind === 'live-mesa') {
    return (
      <SocialRealtimeProvider enabled={currentUser !== null}>
        <Suspense fallback={<div className="min-h-screen bg-surface text-ivory p-6" />}>
          <LiveMesaRouteLazy
            roomId={route.roomId}
            joinCode={route.joinCode}
            isPractice={route.isPractice}
            onNavigateHome={() => navigate('/lobby')}
            onNavigate={navigate}
          />
        </Suspense>
      </SocialRealtimeProvider>
    );
  }

  if (route.kind === 'waiting-room') {
    return (
      <SocialRealtimeProvider enabled={currentUser !== null}>
        <Suspense
          fallback={
            <AppShell activeSection="lobby" currentUser={currentUser} onNavigate={navigate}>
              <RouteFallback />
            </AppShell>
          }
        >
          <WaitingRoomScreenLazy
            tableId={route.tableId}
            currentUser={currentUser}
            onSessionChanged={handleSessionChanged}
            onNavigate={navigate}
          />
        </Suspense>
      </SocialRealtimeProvider>
    );
  }

  const activeSection =
    route.kind === 'lobby'
      ? 'lobby'
      : route.kind === 'ranking'
        ? 'ranking'
        : route.kind === 'learn'
          ? 'learn'
          : route.kind === 'scorer'
            ? 'scorer'
            : route.kind === 'profile' || route.kind === 'player-profile'
              ? 'profile'
              : route.kind === 'social'
                ? 'social'
                : route.kind === 'tournaments' || route.kind === 'tournament-detail'
                  ? 'tournaments'
                  : route.kind === 'leagues' || route.kind === 'league-detail'
                    ? 'leagues'
                    : route.kind === 'progression'
                      ? 'progression'
                      : route.kind === 'auth'
                        ? 'auth'
                        : 'home';

  return (
    <SocialRealtimeProvider enabled={currentUser !== null}>
      <AppShell activeSection={activeSection} currentUser={currentUser} onNavigate={navigate}>
        <Suspense
          fallback={
            <RouteFallback
              reserveViewport={route.kind === 'learn'}
              reserveRankingContent={route.kind === 'ranking'}
              reserveLobbyContent={route.kind === 'lobby'}
            />
          }
        >
          {route.kind === 'home' && (
            <HomeScreen
              currentUser={currentUser}
              sessionLoading={sessionLoading}
              onSessionChanged={handleSessionChanged}
              onNavigate={navigate}
              onOpenOnboarding={() => setOnboardingOpen(true)}
            />
          )}

          {route.kind === 'lobby' && (
            <LobbyScreenLazy
              currentUser={currentUser}
              initialInviteOrCode={route.inviteOrCode}
              onSessionChanged={handleSessionChanged}
              onNavigate={navigate}
            />
          )}

          {route.kind === 'ranking' && <LeaderboardScreenLazy onNavigate={navigate} />}

          {route.kind === 'progression' && (
            <ProgressionScreenLazy currentUser={currentUser} onNavigate={navigate} />
          )}

          {route.kind === 'tournaments' && (
            <TournamentsScreenLazy onOpenTournament={(id) => navigate(`/torneos/${id}`)} />
          )}

          {route.kind === 'leagues' && (
            <LeaguesScreenLazy onOpenLeague={(id) => navigate(`/ligas/${id}`)} />
          )}

          {route.kind === 'communities' && (
            <CommunitiesScreenLazy onOpenCommunity={(id) => navigate(`/comunidades/${id}`)} />
          )}

          {route.kind === 'community-detail' && (
            <CommunityDetailScreenLazy
              communityId={route.communityId}
              onBack={() => navigate('/comunidades')}
              onOpenRoom={(roomId) => navigate(`/mesa/${roomId}`)}
            />
          )}

          {route.kind === 'teams' && (
            <TeamsScreenLazy currentUserId={currentUser?.id ?? undefined} />
          )}

          {route.kind === 'league-detail' && (
            <LeagueDetailScreenLazy
              leagueId={route.leagueId}
              currentUserId={currentUser?.id ?? undefined}
              onOpenRoom={(roomId) => navigate(`/mesa/${roomId}`)}
              onWatchRoom={(roomId) => navigate(`/mesa/${roomId}/mirar`)}
              onBack={() => navigate('/ligas')}
            />
          )}

          {route.kind === 'tournament-detail' && (
            <TournamentDetailScreenLazy
              tournamentId={route.tournamentId}
              currentUserId={currentUser?.id ?? null}
              onNavigate={navigate}
            />
          )}

          {route.kind === 'social' && (
            <SocialScreenLazy
              currentUser={currentUser}
              onSessionChanged={handleSessionChanged}
              onNavigate={navigate}
            />
          )}

          {route.kind === 'profile' && (
            <ProfileScreenLazy
              currentUser={currentUser}
              onSessionChanged={handleSessionChanged}
              onNavigate={navigate}
            />
          )}

          {route.kind === 'player-profile' && (
            <PlayerProfileScreenLazy
              userId={route.userId}
              currentUserId={currentUser?.id ?? null}
              onNavigate={navigate}
            />
          )}

          {route.kind === 'learn' && <LearnScreenLazy />}

          {route.kind === 'scorer' && <ScorerScreenLazy />}

          {route.kind === 'legal' && (
            <LegalScreenLazy activeSlug={route.slug} minAge={legalMinAge} onNavigate={navigate} />
          )}

          {route.kind === 'auth' && (
            <AuthScreenLazy
              currentUser={currentUser}
              {...(route.tab ? { initialTab: route.tab } : {})}
              initialResetToken={route.resetToken}
              initialVerifyToken={route.verifyToken}
              legalMinAge={legalMinAge}
              onSessionChanged={handleSessionChanged}
              onNavigate={navigate}
            />
          )}
        </Suspense>

        <OnboardingModal
          open={onboardingOpen}
          busy={onboardingBusy}
          onClose={() => {
            markOnboardingSeen();
            setOnboardingOpen(false);
          }}
          onGoToLogin={() => {
            markOnboardingSeen();
            setOnboardingOpen(false);
            navigate('/acceso');
          }}
          onEnterAsGuest={() => {
            setOnboardingBusy(true);
            void createGuestSessionRequest()
              .then((res) => {
                markOnboardingSeen();
                setCurrentUser(res.user);
                setOnboardingOpen(false);
                navigate('/lobby');
              })
              .catch(() => {
                setOnboardingOpen(false);
                navigate('/acceso');
              })
              .finally(() => setOnboardingBusy(false));
          }}
        />
      </AppShell>
    </SocialRealtimeProvider>
  );
}
