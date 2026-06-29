import { GlowBackground } from './GlowBackground';
import { ChatAnimation } from './ChatAnimation';
import { landingContent } from './content';

/** Chatbot demo section: the live typing chat on the left, a DJ panel on the
 *  right, and a "Ready to chat?" CTA. React port of the Nuxt home/Chatbot.vue.
 *  DJ links and the CTA funnel into sign-in. */
export function Chatbot({ onSignIn }: { onSignIn: () => void }) {
  const { djs } = landingContent;
  return (
    <section className="chatbot-demo">
      <GlowBackground
        oneStyles={{ top: '75%', left: '20vw', opacity: 0.08 }}
        twoStyles={{ top: '75%', left: '-20vw', opacity: 0.06 }}
      />

      <div className="section-wrap">
        <div className="main">
          <div className="chat">
            <ChatAnimation />
          </div>

          <div className="podcast">
            <h3 className="gradient-heading">
              {djs.heading} <span>{djs.headingAccent}</span>
            </h3>

            <div className="dj-grid">
              {djs.items.map((dj) => (
                <div className="dj-card" key={dj.name}>
                  <h3 className="dj-name">{dj.name}</h3>
                  <div className="dj-image">
                    {/* External Pulse staging photos may be unavailable; hide a
                        broken image so only the triangle artwork shows. */}
                    <img
                      src={dj.image}
                      alt={dj.name}
                      onError={(e) => {
                        e.currentTarget.style.display = 'none';
                      }}
                    />
                  </div>
                  <button type="button" className="dj-chat" onClick={onSignIn}>
                    Chat Now
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="call-to-action">
          <h3 className="gradient-heading">Ready to chat?</h3>
          <button type="button" className="btn btn-gradient" onClick={onSignIn}>
            Let&apos;s get started
          </button>
        </div>
      </div>
    </section>
  );
}
