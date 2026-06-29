import { useEffect, useRef, useState } from 'react';
import { WaveformAudioPlayer, type WaveformSrc } from './WaveformAudioPlayer';

interface Msg {
  type: 'user' | 'bot';
  message: string;
  audio?: WaveformSrc;
}

const WAVE = [0.2, 0.3, 0.4, 0.3, 0.4, 0.4, 0.5, 0.6, 0.7, 1, 0.9, 0.8, 0.85, 1, 0.9, 1, 0.9, 0.8, 0.85, 0.8, 0.85, 0.7, 0.6, 0.5, 0.4, 0.5, 0.3, 0.4];

// Conversation script. Ported from the Nuxt ChatAnimation.vue; the two audio
// clips are mapped to user-audio files that exist in /public/landing.
const QUEUE: Msg[] = [
  { type: 'user', message: 'Hello - who are you?' },
  { type: 'bot', message: 'Hey there! I’m Sarah Story, your fun-loving DJ, and I’m pumped to help you create an awesome techno track! 🎧 Techno is all about deep beats, hypnotic rhythms, and infectious energy. Tell me what vibe you’re going for, and we’ll start building the perfect tune together!' },
  { type: 'user', message: 'I’d like to make a fast paced song.' },
  { type: 'bot', message: 'Nice! A fast-paced techno track—perfect for the dance floor! Let’s aim for a BPM of around 130-140 for that driving, high-energy vibe. Want heavy basslines, hypnotic synths, or sharp hi-hats? Or should I guide you through the core beat first?' },
  { type: 'user', message: 'Okay, let’s start with the core beat.' },
  { type: 'bot', message: 'Awesome! The core beat is the foundation of any great techno track, usually built around a solid 4/4 rhythm.' },
  { type: 'user', message: 'Make it with a tempo 120 bpm more or less.' },
  { type: 'bot', message: 'Got it! Would you like to specify other elements like bass or an existing melody, or just a general idea?' },
  { type: 'user', message: "No, that's it for now." },
  { type: 'bot', message: 'Alright, how does this sound?', audio: { waveform: WAVE, file: 'neon-rain.mp3', duration: '02:53' } },
  { type: 'user', message: 'I like it but how about making it faster?' },
  { type: 'bot', message: "Okay, here's a similar clip but faster.", audio: { waveform: WAVE, file: 'dare-to-dream.mp3', duration: '03:01' } },
  { type: 'user', message: 'That sounds great, thanks!' },
  { type: 'bot', message: 'My pleasure!' },
];

const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Self-running chat typing demo. Starts when scrolled into view; types the
 *  user input char-by-char, then the bot reply word-by-word, attaching audio
 *  clips. Offers a replay at the end. React port of the Nuxt ChatAnimation.vue. */
export function ChatAnimation() {
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [inputDisabled, setInputDisabled] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [animEnabled, setAnimEnabled] = useState(true);

  const rootRef = useRef<HTMLDivElement>(null);
  const runIdRef = useRef(0);
  const startedRef = useRef(false);

  function alive(myId: number) {
    return runIdRef.current === myId;
  }

  function typeInput(text: string, myId: number) {
    return new Promise<void>((resolve) => {
      let i = 0;
      const id = setInterval(() => {
        if (!alive(myId)) {
          clearInterval(id);
          resolve();
          return;
        }
        const ch = text[i];
        setInput((prev) => prev + ch);
        i++;
        if (i >= text.length) {
          clearInterval(id);
          resolve();
        }
      }, 25);
    });
  }

  function typeBot(msgs: Msg[], idx: number, text: string, commit: () => void, myId: number) {
    return new Promise<void>((resolve) => {
      const words = text.split(' ');
      let i = 0;
      const id = setInterval(() => {
        if (!alive(myId)) {
          clearInterval(id);
          resolve();
          return;
        }
        msgs[idx].message += words[i] + ' ';
        commit();
        i++;
        if (i >= words.length) {
          clearInterval(id);
          resolve();
        }
      }, 100);
    });
  }

  async function run() {
    const myId = ++runIdRef.current;
    const msgs: Msg[] = [];
    const commit = () => setMessages([...msgs]);

    for (let i = 0; i + 1 < QUEUE.length; i += 2) {
      const userMsg = QUEUE[i];
      const botMsg = QUEUE[i + 1];

      await typeInput(userMsg.message, myId);
      if (!alive(myId)) return;
      await pause(300);
      setInput('');
      setInputDisabled(true);
      await pause(100);

      msgs.push({ ...userMsg });
      commit();
      await pause(200);

      const botIdx = msgs.push({ type: 'bot', message: '' }) - 1;
      commit();
      await pause(500);

      setAnimEnabled(false);
      await typeBot(msgs, botIdx, botMsg.message, commit, myId);
      setAnimEnabled(true);
      setInputDisabled(false);

      if (botMsg.audio) {
        msgs[botIdx].audio = botMsg.audio;
        commit();
      }
      await pause(500);
      if (!alive(myId)) return;
    }
    if (alive(myId)) setCompleted(true);
  }

  function replay() {
    runIdRef.current++; // cancel any in-flight run
    setMessages([]);
    setInput('');
    setInputDisabled(false);
    setCompleted(false);
    setAnimEnabled(true);
    setTimeout(() => void run(), 600);
  }

  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting && !startedRef.current) {
            startedRef.current = true;
            void run();
          }
        }
      },
      { threshold: 0.3 },
    );
    obs.observe(el);
    return () => {
      obs.disconnect();
      runIdRef.current++; // cancel on unmount
      startedRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div ref={rootRef}>
      <div className={`chat-box${animEnabled ? '' : ' disable-anims'}`}>
        <header className="chat-header">
          <i />
          Pulse: Chat
        </header>
        <main className="chat-main">
          <div className="chat-messages">
            {messages.map((item, index) => (
              <div className={`message-item type-${item.type}`} key={index}>
                {item.type === 'bot' && (
                  <div className="avatar">
                    <img src="/landing/img/bot-avatar.png" alt="" />
                  </div>
                )}
                <div className="message-body">
                  <span>{item.message}</span>
                  {item.audio && <WaveformAudioPlayer src={item.audio} />}
                </div>
              </div>
            ))}
          </div>
        </main>
        <footer className={`chat-footer${inputDisabled ? ' disabled' : ''}`}>
          <span>{input}</span>
          <img src="/landing/svg/icon-send.svg" alt="" />
        </footer>
      </div>

      {completed && (
        <button type="button" className="replay" onClick={replay}>
          <img src="/landing/svg/icon-refresh.svg" alt="" /> Replay demo
        </button>
      )}
    </div>
  );
}
