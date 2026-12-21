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
import { StartPage } from './pages/start/StartPage';
import { LegalPage } from './pages/start/LegalPage';
import { MakePage } from './pages/make/MakePage';
import { C64Page } from './pages/c64/C64Page';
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
 *   /c64                       → Casperaki 64's home (its desktop: MAKE here, BUILD and THINK on the gateway) (public)
 *   /make                      → Casperaki 64's MAKE: Studio and the three schools, in Casperaki 64's look (public)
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
        <Route path="/make" element={<MakePage />} />
        <Route path="/c64" element={<C64Page />} />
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
        {/* 1 in 360 Talent's details page; the Studio's is the landing page below. */}
        <Route path="/talent/*" element={<TalentInfoPage />} />
        <Route path="*" element={<LandingPage />} />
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
        <Route path="/make" element={<MakePage />} />
        <Route path="/c64" element={<C64Page />} />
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
        <Route path="*" element={<Navigate to="/studio" replace />} />
      </Routes>
      </Suspense>
      </SaverProvider>
    </SessionProvider>
  );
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
