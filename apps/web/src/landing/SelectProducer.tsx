import { landingContent } from './content';

/** Producer persona cards. React port of the Nuxt home/SelectProducer.vue,
 *  rebuilt as a clean responsive grid (the original leaned on a scaled-rem
 *  Tailwind setup we don't replicate). Each card funnels into sign-in. */
export function SelectProducer({ onSignIn }: { onSignIn: () => void }) {
  const { producers } = landingContent;
  return (
    <section className="producers">
      <div className="section-wrap">
        <h2 className="gradient-heading">{producers.heading}</h2>
        <p className="intro">{producers.intro}</p>

        <div className="prod-grid">
          {producers.items.map((p) => (
            <button type="button" key={p.id} className="prod-card gradient-border" onClick={onSignIn}>
              <div className="prod-image" style={{ backgroundImage: `url('${p.img}')` }}>
                <h3>{p.name}</h3>
              </div>
              <div className="prod-desc">
                <p>{p.desc}</p>
              </div>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
