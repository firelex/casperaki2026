import type { CSSProperties } from 'react';
import { ChatThread } from '@teamsuzie/ui';

import { controlsInWords, settingsInWords, type CheckResult } from './check';
import type { MixSettings, PracticeStep, ProductionLesson } from './lesson';

/** The theme tokens ChatThread draws with (as the Studio assistant's panel sets them), in this app's dark palette. */
const CHAT_THEME = {
  '--color-background': '#1e1f23',
  '--color-foreground': '#e6e7ea',
  '--color-primary': '#6fa8e8',
  '--color-border': '#34363d',
  '--color-muted': '#2a2c32',
  '--color-muted-foreground': '#9a9ca5',
  '--color-card': '#26282d',
} as CSSProperties;

/**
 * The tutor beside a lesson: a chat that explains and hints, and never gives the answer. Each message carries the
 * lesson's words, the lesson song's id and the pupil's settings in words, the controls the step offers in words and the result of the last Check, as they are when it is sent (never the check's
 * ranges or any dB value). The chat lives in this component's state only: it is gone when the page closes.
 */
export function TutorPanel({ lesson, step, settings, checkResult }: { lesson: ProductionLesson; step: PracticeStep; settings: MixSettings; checkResult: CheckResult }) {
  return (
    <section className="flex h-[480px] flex-col rounded-[12px] border border-line bg-[#1e1f23] text-white" style={CHAT_THEME} aria-label="Tutor chat">
      <div className="border-b border-black/60 px-4 py-3">
        <h2 className="text-[16px] font-semibold">Your tutor</h2>
        <p className="text-[13px] leading-snug text-white/55">Stuck? Ask what you hear, or for a hint.</p>
      </div>
      <div className="min-h-0 flex-1">
        <ChatThread
          endpoint="/api/assistant/school-chat"
          chatId={null}
          extraBody={{
            lesson: { title: lesson.title, theory: lesson.theory, task: step.task },
            songId: lesson.song,
            settings: settingsInWords(step, settings),
            controls: controlsInWords(step),
            checkResult,
          }}
          placeholder="Ask what you are hearing, or for a hint"
          // A learner sees the tutor's words only, not the lookups it makes first (e.g. read_guide {...}).
          renderToolCall={() => null}
          className="casperaki-chat h-full"
        />
      </div>
      <p className="border-t border-black/60 px-3 py-1 text-[12px] text-white/55">Your chat is not saved.</p>
    </section>
  );
}
