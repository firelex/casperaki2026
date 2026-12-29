import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes, useParams } from 'react-router-dom';

import { SaverProvider } from './state/autosave';
import { SessionProvider } from './state/session';
import { useBrainEvents } from './state/useBrainEvents';
import { ApplyingOverlay, useApplyReadyTasks } from './state/tasks';
import { useAuth } from './auth/AuthContext';
import { LandingPage } from './pages/landing/LandingPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { SchoolSignIn } from './pages/SchoolSignIn';
import { SignInPage } from './pages/SignInPage';
import { AccountPage } from './pages/account/AccountPage';
import { ForgotPage, ResetPage, SignUpPage, VerifyPage } from './pages/account/AccountForms';
import { mayUse, SubscribePage } from './pages/account/SubscribePage';
import { TermsPage } from './pages/account/TermsPage';
import { StartPage } from './pages/start/StartPage';
import { LegalPage } from './pages/start/LegalPage';
import { MakeRoutes } from './pages/make/MakePage';
import { TeachersPage } from './pages/start/TeachersPage';
import { TeamPage } from './pages/start/TeamPage';
import { TalentInfoPage } from './pages/talent-info/TalentInfoPage';
import { ArtistPage } from './pages/tv/ArtistPage';
import { TvPage } from './pages/tv/TvPage';

// Code-split: the signed-out landing and the projects list load first; the
// editor, catalog and dev WASM pages are fetched when first opened.
const EditorPage = lazy(() => import('./pages/EditorPage').then((m) => ({ default: m.EditorPage })));
const SuggestionsPage = lazy(() => import('./pages/SuggestionsPage').then((m) => ({ default: m.SuggestionsPage })));
const MelodyLibraryPage = lazy(() => import('./pages/MelodyLibraryPage').then((m) => ({ default: m.MelodyLibraryPage })));
const SoundLibraryPage = lazy(() => import('./pages/SoundLibraryPage').then((m) => ({ default: m.SoundLibraryPage })));
const TalentPage = lazy(() => import('./talent/TalentPage').then((m) => ({ default: m.TalentPage })));
const LiveCastingPage = lazy(() => import('./talent/LiveCastingPage').then((m) => ({ default: m.LiveCastingPage })));
const NewCastingPage = lazy(() => import('./talent/NewCastingPage').then((m) => ({ default: m.NewCastingPage })));
const OldAvatarsRedirect = lazy(() => import('./talent/OldAvatarsRedirect').then((m) => ({ default: m.OldAvatarsRedirect })));
const SingersPage = lazy(() => import('./pages/SingersPage').then((m) => ({ default: m.SingersPage })));
const AvatarsPage = lazy(() => import('./pages/AvatarsPage').then((m) => ({ default: m.AvatarsPage })));
const DressingRoomPage = lazy(() => import('./pages/DressingRoomPage').then((m) => ({ default: m.DressingRoomPage })));
const RealisticDressingRoomPage = lazy(() => import('./pages/RealisticDressingRoomPage').then((m) => ({ default: m.RealisticDressingRoomPage })));
const CatalogPage = lazy(() => import('./pages/CatalogPage').then((m) => ({ default: m.CatalogPage })));
const WasmTonePage = lazy(() => import('./pages/WasmTonePage').then((m) => ({ default: m.WasmTonePage })));
const WasmRenderPage = lazy(() => import('./pages/WasmRenderPage').then((m) => ({ default: m.WasmRenderPage })));
const HumLabPage = lazy(() => import('./pages/HumLabPage').then((m) => ({ default: m.HumLabPage })));
const SchoolRoutes = lazy(() => import('./pages/SchoolRoutes').then((m) => ({ default: m.SchoolRoutes })));
const HumSongPage = lazy(() => import('./pages/HumSongPage').then((m) => ({ default: m.HumSongPage })));

/**
 * Routes mirror rory-fe's three screens (LoginView, ProjectsView, Editor):
 *
 *   /                          → the start page: the reveal, Studio and Showcase (public)
 *   (/c64 is Casperaki 64's public page: built in firelex/casperaki64 apps/site, served by the brain, not a route here)
 *   /make…                     → Casperaki 64's MAKE: make·music (Studio's door, Learn) and make·words (pages/make, public)
 *   /showcase                  → Showcase: the music videos (public); /tv redirects there (old links)
 *   /showcase/:artist          → a pop star's page: backstory, video, model card, press kit (public)
 *   /team                      → the founders, their bios and why they made Casperaki (public)
 *   /studio                    → Casperaki Studio: Projects (listing + Create CTA)
 *   /sounds                    → Sounds (the sound library)
 *   /catalog                   → Sample catalog (admins: source names, audit)
 *   /talent                    → 1 in 360 Talent: Your castings (in the making, ready to watch, failed), New casting
 *   /talent/new                → a new casting: your singer, the song, the back story (and the rapper when needed)
 *   /talent/casting/:songId    → a casting, played live
 *   /talent/singers            → Your singers (the user's avatars: a look and a singing voice)
 *   /talent/singers/new, /talent/singers/:id → the dressing room (a new singer, or one to edit)
 *   /talent/singers/realistic/new, /talent/singers/realistic/:id → the realistic dressing room (admins)
 *   /avatars…                  → redirect to the same address under /talent/singers (the designer moved there)
 *   /schools/piano, /schools/drums → a school's volumes
 *   /schools/…/:volume         → a volume's exercises (an unknown one: an error naming it)
 *   /schools/…/:volume/:exercise → an exercise: score, instrument, practice controls
 *   /editor                    → redirect to Projects (/studio)
 *   /editor/:songId            → redirect to Timeline tab
 *   /editor/:songId/sound      → redirects to the track view (the library is /sounds)
 *   /editor/:songId/timeline   → Editor · Song tab (the tracks)
 *   /editor/:songId/video      → Editor · Music Video tab
 *   /editor/:songId/structure  → redirects to the track view (Structure was folded in)
 *   /lab/hum                   → Hum lab (beat tracking test bench for "hum a song")
 *   /account…                  → casperaki.com's own accounts (pages/account): /account/signup, /account/signin (as
 *                                /sign-in), the emailed links /account/verify and /account/reset, /account/forgot,
 *                                /account/terms (a draft), and /account (the account and its subscription)
 *
 * An app account (casperaki.com's own, or Casperaki 64's through the MAKE bridge: user.account) without
 * entitlements.make (neither a Casperaki nor a Casperaki 64 subscription) sees the subscribe page (SubscribePage)
 * instead of the paid pages (the brain answers 402 there). make·music is the Studio's own pages (MAKE's desk opens
 * /studio and /editor), so a Casperaki 64 subscription opens them too. The gateway's (household's) logins, the demo
 * account and OIDC users have no account and are never held back.
 *
 * Signed-out users see the public pages, a sign-in page for the schools, and
 * Studio's landing (LandingPage) at every other address. Signed-in users get the full route tree wrapped in
 * <SessionProvider>; the public pages are in it too, so that going there from
 * the editor keeps the saver and the tasks running.
 */
/** The brain's events for the signed-in user (state/useBrainEvents.ts) and applying finished tasks. */
function BrainEvents() {
  useBrainEvents();
  // Finished background tasks go into their songs while nothing plays (state/tasks.tsx).
  useApplyReadyTasks();
  return <ApplyingOverlay />;
}

export function App() {
  const { user, isLoading } = useAuth();
  if (isLoading) return <BootSplash />;
  if (!user) {
    return (
      <Routes>
        <Route path="/" element={<StartPage />} />
        <Route path="/make/*" element={<MakeRoutes />} />
        <Route path="/showcase" element={<TvPage />} />
        <Route path="/showcase/:artist" element={<ArtistPage />} />
        <Route path="/imprint" element={<LegalPage title="Imprint" />} />
        <Route path="/privacy" element={<LegalPage title="Privacy" />} />
        <Route path="/terms" element={<LegalPage title="Terms" />} />
        <Route path="/teachers" element={<TeachersPage />} />
        <Route path="/team" element={<TeamPage />} />
        <Route path="/tv" element={<Navigate to="/showcase" replace />} />
        <Route path="/schools/*" element={<SchoolSignIn />} />
        <Route path="/sign-in" element={<SignInPage />} />
        <Route path="/account/signin" element={<SignInPage />} />
        <Route path="/account/signup" element={<SignUpPage />} />
        <Route path="/account/verify" element={<VerifyPage />} />
        <Route path="/account/forgot" element={<ForgotPage />} />
        <Route path="/account/reset" element={<ResetPage />} />
        <Route path="/account/terms" element={<TermsPage />} />
        <Route path="/account" element={<Navigate to="/account/signin?return_to=%2Faccount" replace />} />
        {/* 1 in 360 Talent's details page; the Studio's is the landing page below. */}
        <Route path="/talent/*" element={<TalentInfoPage />} />
        <Route path="*" element={<LandingPage />} />
      </Routes>
    );
  }

  // An app account whose subscription covers nothing here: the public pages, its account and the subscribe page only
  // (the brain refuses the rest with 402, so the session's background work is not started).
  if (!mayUse(user.account)) {
    return (
      <Routes>
        <Route path="/" element={<StartPage />} />
        <Route path="/showcase" element={<TvPage />} />
        <Route path="/showcase/:artist" element={<ArtistPage />} />
        <Route path="/imprint" element={<LegalPage title="Imprint" />} />
        <Route path="/privacy" element={<LegalPage title="Privacy" />} />
        <Route path="/terms" element={<LegalPage title="Terms" />} />
        <Route path="/teachers" element={<TeachersPage />} />
        <Route path="/team" element={<TeamPage />} />
        <Route path="/tv" element={<Navigate to="/showcase" replace />} />
        {accountRoutes()}
        <Route path="*" element={<SubscribePage />} />
      </Routes>
    );
  }

  return (
    <SessionProvider>
      {/* Saves the editor's song: the autosave, Save, and the saves before tasks (state/autosave.tsx). */}
      <SaverProvider>
      <BrainEvents />
      <Suspense fallback={<PageSplash />}>
      <Routes>
        <Route path="/" element={<StartPage />} />
        <Route path="/make/*" element={<MakeRoutes />} />
        <Route path="/showcase" element={<TvPage />} />
        <Route path="/showcase/:artist" element={<ArtistPage />} />
        <Route path="/imprint" element={<LegalPage title="Imprint" />} />
        <Route path="/privacy" element={<LegalPage title="Privacy" />} />
        <Route path="/terms" element={<LegalPage title="Terms" />} />
        <Route path="/teachers" element={<TeachersPage />} />
        <Route path="/team" element={<TeamPage />} />
        <Route path="/tv" element={<Navigate to="/showcase" replace />} />
        <Route path="/studio" element={<ProjectsPage />} />
        {/* The sound library lists source names: admins only. */}
        <Route path="/sounds" element={<SoundLibraryPage />} />
        <Route path="/singers" element={<SingersPage />} />
        {/* 1 in 360 Talent, for every signed-in user: the castings, a new casting, the live show, and the singer
            designer (moved from Studio's /avatars, which redirects there). */}
        <Route path="/talent" element={<TalentPage />} />
        <Route path="/talent/new" element={<NewCastingPage />} />
        <Route path="/talent/casting/:songId" element={<LiveCastingPage />} />
        <Route path="/talent/singers" element={<AvatarsPage />} />
        <Route path="/talent/singers/new" element={<DressingRoomPage />} />
        {/* Realistic avatars (MakeHuman, built on the server): an admin tool, reached by its address only (the owner,
            2026-11-28: performers stay anime; realistic people are for the casting judges). */}
        {user.isAdmin ? <Route path="/talent/singers/realistic/new" element={<RealisticDressingRoomPage />} /> : null}
        {user.isAdmin ? <Route path="/talent/singers/realistic/:avatarId" element={<RealisticDressingRoomPage />} /> : null}
        <Route path="/talent/singers/:avatarId" element={<DressingRoomPage />} />
        <Route path="/avatars" element={<OldAvatarsRedirect />} />
        <Route path="/avatars/*" element={<OldAvatarsRedirect />} />
        <Route path="/melodies" element={<MelodyLibraryPage />} />
        <Route path="/schools/*" element={<SchoolRoutes />} />
        {user.isAdmin ? <Route path="/catalog" element={<CatalogPage />} /> : null}
        {/* Suggestions (admins): the pattern lab and the Pro-mode mix changes. */}
        {user.isAdmin ? <Route path="/suggestions" element={<SuggestionsPage />} /> : null}
        {user.isAdmin ? <Route path="/patterns" element={<Navigate to="/suggestions" replace />} /> : null}
        {/* dev-only WASM spikes stay reachable when signed in */}
        <Route path="/lab/hum" element={<HumLabPage />} />
        <Route path="/hum" element={<HumSongPage />} />
        <Route path="/wasm-tone" element={<WasmTonePage />} />
        <Route path="/wasm-render" element={<WasmRenderPage />} />
        <Route path="/editor" element={<Navigate to="/studio" replace />} />
        <Route path="/editor/:songId" element={<Navigate to="timeline" replace />} />
        <Route path="/editor/:songId/sound" element={<Navigate to="../timeline" relative="path" replace />} />
        <Route path="/editor/:songId/timeline" element={<EditorPage tab="timeline" />} />
        <Route path="/editor/:songId/video" element={<EditorPage tab="video" />} />
        <Route path="/editor/:songId/history" element={<EditorPage tab="history" />} />
        {/* The Structure view was folded into the track view (sections are edited from the ruler). */}
        <Route path="/editor/:songId/structure" element={<StructureRedirect />} />
        <Route path="/sign-in" element={<Navigate to="/studio" replace />} />
        {accountRoutes()}
        <Route path="*" element={<Navigate to="/studio" replace />} />
      </Routes>
      </Suspense>
      </SaverProvider>
    </SessionProvider>
  );
}

/** casperaki.com's account pages for a signed-in user (the emailed links work signed in too). */
function accountRoutes() {
  return [
    <Route key="account" path="/account" element={<AccountPage />} />,
    <Route key="signin" path="/account/signin" element={<Navigate to="/account" replace />} />,
    <Route key="signup" path="/account/signup" element={<Navigate to="/account" replace />} />,
    <Route key="verify" path="/account/verify" element={<VerifyPage />} />,
    <Route key="reset" path="/account/reset" element={<ResetPage />} />,
    <Route key="forgot" path="/account/forgot" element={<ForgotPage />} />,
    <Route key="terms" path="/account/terms" element={<TermsPage />} />,
  ];
}

function BootSplash() {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-bg text-sm text-muted">
      Loading…
    </div>
  );
}

function PageSplash() {
  return (
    <div className="fixed inset-0 flex items-center justify-center bg-bg text-sm text-muted">
      Loading…
    </div>
  );
}

/** Old Structure links open the track view, where sections are now edited. */
function StructureRedirect() {
  const { songId } = useParams<{ songId: string }>();
  return <Navigate to={`/editor/${songId}/timeline`} replace />;
}
