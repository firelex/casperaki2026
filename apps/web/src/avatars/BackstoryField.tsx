// A singer's backstory in the designer (anime and realistic): a text area with its counter, "Draft with AI" (the brain
// writes one from the singer's name, voice and look) and "Polish with AI" (the brain improves the text in the box).
// While the brain writes, the button shows a spinner; when it fails, its message is shown.
import { useState } from 'react';

import { avatarsApi, BACKSTORY_MAX, type BackstoryDraftRequest } from '../api/avatars';

const message = (err: unknown) => (err instanceof Error ? err.message : String(err));

export interface BackstoryFieldProps {
  readonly value: string;
  readonly onChange: (text: string) => void;
  /** The singer's name as typed (both buttons need one). */
  readonly name: string;
  /** What a draft is written from: the singer as the designer shows it now. */
  readonly draftRequest: () => BackstoryDraftRequest;
  /** The AI calls (tests pass fakes). */
  readonly api?: { draft: (req: BackstoryDraftRequest) => Promise<string>; polish: (name: string, text: string) => Promise<string> };
}

/** Why a button cannot be pressed now, or undefined when it can. */
export function aiProblem(kind: 'draft' | 'polish', name: string, text: string): string | undefined {
  if (!name.trim()) return 'Give the singer a name first.';
  if (kind === 'polish' && !text.trim()) return 'Write something to polish first.';
  if (kind === 'polish' && text.length > BACKSTORY_MAX) return `The backstory is longer than ${BACKSTORY_MAX} characters.`;
  return undefined;
}

function Spinner() {
  return <span aria-hidden="true" className="inline-block h-3 w-3 animate-spin rounded-full border-2 border-white/30 border-t-white" />;
}

export function BackstoryField({ value, onChange, name, draftRequest, api = { draft: avatarsApi.draftBackstory, polish: avatarsApi.polishBackstory } }: BackstoryFieldProps) {
  const [busy, setBusy] = useState<'draft' | 'polish' | null>(null);
  const [error, setError] = useState<string | undefined>(undefined);
  const run = async (kind: 'draft' | 'polish') => {
    setError(undefined);
    setBusy(kind);
    try {
      onChange(kind === 'draft' ? await api.draft(draftRequest()) : await api.polish(name.trim(), value));
    } catch (err) {
      setError(`The backstory could not be ${kind === 'draft' ? 'drafted' : 'polished'}: ${message(err)}`);
    } finally {
      setBusy(null);
    }
  };
  const over = value.length > BACKSTORY_MAX;
  const button = (kind: 'draft' | 'polish', label: string) => {
    const problem = aiProblem(kind, name, value);
    return (
      <button
        type="button"
        data-ai={kind}
        title={problem}
        disabled={busy !== null || problem !== undefined}
        className="inline-flex items-center gap-2 rounded-full border border-white/30 px-3 py-1 text-[13px] text-white/85 hover:border-white/60 disabled:opacity-40"
        onClick={() => void run(kind)}
      >
        {busy === kind ? <Spinner /> : null}
        {busy === kind ? (kind === 'draft' ? 'Drafting…' : 'Polishing…') : label}
      </button>
    );
  };
  return (
    <div className="flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-[13px] text-white/75">
        Backstory (optional): who the singer is and where they come from. Castings start with it.
        <textarea
          value={value}
          maxLength={BACKSTORY_MAX}
          rows={5}
          disabled={busy !== null}
          className="rounded-[8px] border border-line bg-[#141518] px-3 py-2 text-[14px] text-white outline-none focus:border-white/40 disabled:opacity-60"
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        {button('draft', 'Draft with AI')}
        {button('polish', 'Polish with AI')}
        <span className={`ml-auto font-mono text-[12px] ${over ? 'text-err' : 'text-white/50'}`} data-counter>
          {value.length} / {BACKSTORY_MAX}
        </span>
      </div>
      {error ? (
        <p className="text-[13px] text-err" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
