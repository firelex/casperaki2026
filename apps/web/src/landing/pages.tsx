import { useAuth } from '../auth/AuthContext';
import { DawHero } from './DawHero';
import { Features } from './Features';
import { PageIntro } from './PageIntro';
import { RadioPlayer } from './RadioPlayer';
import { Chatbot } from './Chatbot';
import { SelectProducer } from './SelectProducer';
import { UserAudio } from './UserAudio';
import { MeetKarla } from './MeetKarla';
import { Videos } from './Videos';
import { landingContent } from './content';

/** Home — the DAW story: hero + feature pillars + a closing CTA. */
export function DawPage() {
  const { signIn } = useAuth();
  return (
    <>
      <DawHero />
      <Features />
      <section className="closing-cta">
        <div className="section-wrap">
          <h2 className="gradient-heading">Ready to make something?</h2>
          <button type="button" className="btn btn-gradient" onClick={signIn}>
            Start creating
          </button>
        </div>
      </section>
    </>
  );
}

/** Radio — AI-hosted station of Casperaki tracks (stub player). */
export function RadioPage() {
  const { signIn } = useAuth();
  const r = landingContent.radio;
  return (
    <>
      <PageIntro lead={r.titleLead} accent={r.titleAccent} paragraph={r.paragraph} cta={r.cta} onCta={signIn} />
      <section className="radio-section">
        <div className="section-wrap">
          <RadioPlayer />
        </div>
      </section>
    </>
  );
}

/** Pulse — engage an artist/DJ chatbot to remix their tracks. Reuses the chat
 *  demo + producer roster. */
export function PulsePage() {
  const { signIn } = useAuth();
  return (
    <>
      <PageIntro
        lead="Remix with"
        accent="Pulse"
        paragraph="Pulse lets you talk to a chatbot version of an artist or DJ and remix their tracks in their own style. Chat a direction, hear it back, refine — then take the result into the DAW."
      />
      <Chatbot onSignIn={signIn} />
      <SelectProducer onSignIn={signIn} />
    </>
  );
}

/** Showcase — a look at what prior versions produced. */
export function ShowcasePage() {
  return (
    <>
      <PageIntro
        lead="Showcase"
        accent="& sessions"
        paragraph="A look back at what earlier versions of Casperaki produced — including The San Marino sessions, where the chatbots wrote and produced ten songs that real artists then finished."
      />
      <UserAudio />
      <MeetKarla />
      <Videos />
    </>
  );
}
