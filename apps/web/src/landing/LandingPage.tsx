import { useAuth } from '../auth/AuthContext';
import { Header } from './Header';
import { Masthead } from './Masthead';
import { Chatbot } from './Chatbot';
import { SelectProducer } from './SelectProducer';
import { UserAudio } from './UserAudio';
import { MeetKarla } from './MeetKarla';
import { Videos } from './Videos';
import { BlogListing } from './BlogListing';
import { Footer } from './Footer';
import './landing.css';

/**
 * Public marketing landing shown to signed-out visitors — a React port of the
 * Nuxt casperaki-landingpage. Replaces the old bespoke LoginPage. All CTAs
 * funnel into OIDC sign-in via `useAuth().signIn()`; once authenticated the
 * app gate (App.tsx) swaps this for the workbench.
 *
 * Sections land incrementally; Masthead (hero) is first. Chatbot,
 * SelectProducer, UserAudio, MeetKarla, Videos, and Blog follow.
 */
export function LandingPage() {
  const { signIn } = useAuth();
  return (
    <div className="cask-landing" id="top">
      <Header onSignIn={signIn} />
      <main>
        <Masthead onSignIn={signIn} />
        <Chatbot onSignIn={signIn} />
        <SelectProducer onSignIn={signIn} />
        <UserAudio />
        <MeetKarla />
        <Videos />
        <BlogListing />
      </main>
      <Footer />
    </div>
  );
}
