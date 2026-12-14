import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChatThread, Dialog, DialogContent, DialogDescription, DialogTitle, MarkdownMessage, type ChatToolCall } from '@teamsuzie/ui';

import type { Song } from '@casperaki/song-schema';

import { LYRICS_CHAT_ENDPOINT, lyricsApi, type LyricPart } from '../../api/lyrics';
import type { BackgroundTask } from '../../api/tasks';
import type { TrackEdit } from '../../api/tracks';
import { fnv1a } from '../../audio/useLiveTransport';
import { useLyricsDraft, type LyricsDraft } from '../../state/lyricsDrafts';
import { CHAT_THEME } from '../AssistantPanel';

// The Lyrics window (owner 2026-12-05): while Write lyrics runs, its words come in as they are written, its reasoning in
// a tab of its own (owner 2026-12-11); then the song's
// words by part, each line editable (Enter or leaving the line saves it), with a chat beside them that changes them on
// request ("make verse 2 sadder"). A changed line keeps the melody: the rhythm bends only where the words no longer
// fit (setLyrics). Changed words make the sung takes of those sections out of date until they are sung again.

/** What the window shows while the song's Write lyrics task runs, or has finished and is being put in. */
export function writingStatus(task: Pick<BackgroundTask, 'state'>, draft: LyricsDraft | undefined): string {
  if (task.state === 'ready') return 'Written. Putting the words into the song…';
  if (draft === undefined) return 'Starting the lyric writer…';
  const words = draft.sections.length > 0;
  if (draft.round === 1) return words ? 'Writing…' : 'Thinking…';
  return words ? `Fixing the lines the checks refused (try ${draft.round})…` : `Thinking about the lines the checks refused (try ${draft.round})…`;
}

/** What an answer's reasoning is headed with: the first draft, then each try at the lines the checks refused. */
export const answerLabel = (i: number): string => (i === 0 ? 'First draft' : `Try ${i + 1}: the lines the checks refused`);

/** The lyric writer's reasoning, one block per answer (owner 2026-12-11: a Reasoning tab beside the Lyrics, both
 *  scrollable). While it is written (`live`), the newest text stays in view unless the reader has scrolled up. */
export function ReasoningView({ answers, live }: { answers: readonly string[]; live: boolean }) {
  const shown = answers.map((text, i) => ({ text, label: answerLabel(i) })).filter((a) => a.text.trim().length > 0);
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  useEffect(() => {
    const el = box.current;
    if (live && el && atEnd.current) el.scrollTop = el.scrollHeight;
  });
  return (
    <div
      ref={box}
      aria-label="The lyric writer's reasoning"
      onScroll={(e) => {
        const el = e.currentTarget;
        atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
      }}
      className="h-full overflow-y-auto px-5 py-4"
    >
      {shown.length === 0 ? (
        <p className="text-[13px] text-white/55">
          {live ? 'The writer has not started reasoning yet…' : 'No reasoning was kept for these lyrics: they were written before 11 December 2026, or by hand.'}
        </p>
      ) : (
        <div className="flex flex-col gap-5">
          {shown.map((a, k) => (
            <section key={a.label} aria-label={a.label}>
              <h3 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-white/50">{a.label}</h3>
              {/* The writer's reasoning is markdown (owner 2026-12-11): lists, bold and headings drawn as such. */}
              <MarkdownMessage content={a.text} className="space-y-2 text-[13px] leading-6 text-white/70 [&_strong]:text-white [&_code]:text-white" />
              {live && k === shown.length - 1 ? <span aria-hidden className="mt-1 inline-block h-3.5 w-[2px] animate-pulse bg-white/50 align-middle" /> : null}
            </section>
          ))}
        </div>
      )}
    </div>
  );
}

/** Which tab the Lyrics window shows: the one the reader picked, else Reasoning while the writer thinks before any words
 *  have come, else Lyrics. */
export function shownTab(picked: 'lyrics' | 'reasoning' | undefined, writing: boolean, draft: LyricsDraft | undefined): 'lyrics' | 'reasoning' {
  if (picked) return picked;
  return writing && (draft === undefined || draft.sections.length === 0) ? 'reasoning' : 'lyrics';
}

/** The words of the latest answer, as they come in: each part's finished lines, then the line being written. */
export function DraftView({ draft }: { draft: LyricsDraft | undefined }) {
  if (draft === undefined) return null;
  return (
    <div className="flex flex-col gap-5">
      {draft.sections.map((s) => (
        <section key={s.name} aria-label={s.name}>
          <h3 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-white/50">{s.name}</h3>
          {s.lines.map((l, i) => (
            <p key={i} className="text-[15px] leading-7 text-white">
              {l}
            </p>
          ))}
          {s.writing !== undefined ? (
            <p className="text-[15px] leading-7 text-white/80">
              {s.writing}
              <span aria-hidden className="ml-0.5 inline-block h-4 w-[2px] animate-pulse bg-white/70 align-middle" />
            </p>
          ) : null}
        </section>
      ))}
    </div>
  );
}

/** One line, editable: Enter or leaving it saves a change; Escape puts the words back. */
function LineInput({ value, disabled, label, onSave }: { value: string; disabled: boolean; label: string; onSave(text: string): void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const t = draft.trim();
    if (t === value.trim()) return;
    onSave(t);
  };
  return (
    <input
      value={draft}
      disabled={disabled}
      aria-label={label}
      placeholder="no words yet"
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          (e.target as HTMLInputElement).blur();
        } else if (e.key === 'Escape') {
          e.stopPropagation();
          setDraft(value);
        }
      }}
      className="w-full rounded-[6px] border border-transparent bg-transparent px-2 py-1 text-[15px] leading-6 text-white placeholder:text-white/30 hover:border-white/15 focus:border-white/40 focus:bg-white/[0.04] focus:outline-none disabled:opacity-60"
    />
  );
}

/** The parts with their lines, editable. */
export function PartsEditor({ parts, busy, onSaveLine }: { parts: readonly LyricPart[]; busy: boolean; onSaveLine(part: LyricPart, line: number, text: string): void }) {
  return (
    <div className="flex flex-col gap-5">
      {parts.map((p) => (
        <section key={p.part} aria-label={p.label}>
          <h3 className="mb-1 px-2 text-[12px] font-semibold uppercase tracking-wide text-white/50">{p.label}</h3>
          {p.lines.map((l, i) => (
            <LineInput key={i} value={l} disabled={busy} label={`${p.label}, line ${i + 1}`} onSave={(t) => onSaveLine(p, i, t)} />
          ))}
        </section>
      ))}
    </div>
  );
}

export function LyricsWindow({
  song,
  songId,
  title,
  task,
  onClose,
  runEdit,
  applySong,
}: {
  song: Song;
  songId: string;
  title: string;
  /** The song's Write lyrics task while it runs or waits to go in. */
  task: BackgroundTask | undefined;
  onClose(): void;
  /** The edits in order, then the song saved at once; errors go to the caller. */
  runEdit: (ops: readonly TrackEdit[], label: string) => Promise<unknown>;
  /** A song the lyrics chat changed, applied as one undoable edit. */
  applySong(song: Song): void;
}) {
  const draft = useLyricsDraft(task?.id);
  const songHash = fnv1a(JSON.stringify(song));
  const parts = useQuery({ queryKey: ['lyric-parts', songHash], queryFn: () => lyricsApi.parts(song), enabled: task === undefined });
  const reasoning = useQuery({ queryKey: ['lyrics-reasoning', songId, songHash], queryFn: () => lyricsApi.reasoning(songId), enabled: task === undefined });
  // The tab the reader picked, for this run of the writer (a new run picks again).
  const [picked, setPicked] = useState<{ task: string | undefined; tab: 'lyrics' | 'reasoning' } | undefined>(undefined);
  const tab = shownTab(picked && picked.task === task?.id ? picked.tab : undefined, task !== undefined, draft);
  const [sending, setSending] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | undefined>(undefined);
  const [chatKey, setChatKey] = useState(0);

  const saveLine = async (part: LyricPart, line: number, text: string) => {
    if (text.length === 0) {
      setError(`${part.label}, line ${line + 1}: a line needs words (Escape puts them back).`);
      return;
    }
    const lines = part.lines.map((l, i) => (i === line ? text : l));
    const empty = lines.findIndex((l) => l.trim().length === 0);
    if (empty >= 0) {
      setError(`${part.label} has no words on line ${empty + 1} yet: write every line of it first, or ask the chat to.`);
      return;
    }
    setSending(`Saving ${part.label}…`);
    setError(undefined);
    try {
      await runEdit([{ kind: 'setLyrics', section: part.section, lines }], `Changing the words of ${part.label}`);
    } catch (err) {
      setError(`${part.label}, line ${line + 1}: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setSending(undefined);
    }
  };

  const onToolResult = (call: ChatToolCall) => {
    if (call.status !== 'ok') return;
    const r = call.result as { song?: Song } | undefined;
    if (r?.song === undefined) throw new Error('the lyrics chat changed the words without sending the song');
    applySong(r.song);
  };

  return (
    <Dialog open onOpenChange={(o) => (o ? undefined : onClose())}>
      <DialogContent className="flex h-[86vh] w-[min(1100px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden rounded-[12px] border border-line bg-[#1b1c1f] p-0 text-white sm:max-w-none">
        <div className="border-b border-line/60 px-5 py-4 pr-12">
          <DialogTitle className="text-[17px] font-semibold text-white">Lyrics</DialogTitle>
          <DialogDescription className="mt-1 text-[13px] text-white/55">
            Click a line to change it (Enter saves), or ask the chat. The melody stays; changed lines need singing again.
          </DialogDescription>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="flex min-w-0 flex-1 flex-col">
            <div role="tablist" aria-label="Lyrics or reasoning" className="flex gap-1 border-b border-line/60 px-4 pt-2">
              {(['lyrics', 'reasoning'] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  role="tab"
                  aria-selected={tab === t}
                  onClick={() => setPicked({ task: task?.id, tab: t })}
                  className={`h-8 rounded-t-[6px] px-3 text-[13px] ${tab === t ? 'border-b-2 border-white text-white' : 'text-white/55 hover:text-white'}`}
                >
                  {t === 'lyrics' ? 'Lyrics' : 'Reasoning'}
                </button>
              ))}
            </div>
            <div className="min-h-0 flex-1">
            {tab === 'reasoning' ? (
              task !== undefined ? (
                <ReasoningView answers={draft?.reasoning ?? []} live />
              ) : reasoning.isError ? (
                <p className="px-5 py-4 text-[13px] text-err" role="alert">
                  Could not read the reasoning: {reasoning.error.message}
                </p>
              ) : !reasoning.data ? (
                <p className="px-5 py-4 text-[13px] text-white/55">Reading the reasoning…</p>
              ) : (
                <ReasoningView answers={reasoning.data.reasoning} live={false} />
              )
            ) : (
            <div className="h-full overflow-y-auto px-5 py-4">
            {task !== undefined ? (
              <>
                <p className="mb-4 text-[13px] text-white/55" role="status">
                  {writingStatus(task, draft)}
                </p>
                <DraftView draft={draft} />
              </>
            ) : parts.isError ? (
              <p className="text-[13px] text-err" role="alert">
                Could not read the lyrics: {parts.error.message}
              </p>
            ) : !parts.data ? (
              <p className="text-[13px] text-white/55">Reading the lyrics…</p>
            ) : (
              <PartsEditor parts={parts.data.parts} busy={sending !== undefined} onSaveLine={(p, i, t) => void saveLine(p, i, t)} />
            )}
            </div>
            )}
            </div>
          </div>
          <aside className="flex w-[380px] shrink-0 flex-col border-l border-black/70 bg-[#1e1f23]" style={CHAT_THEME} aria-label="Lyrics chat">
            <div className="flex items-center gap-2 border-b border-black/60 px-3 py-2">
              <span className="text-[14px] font-semibold">Lyric writer</span>
              <span className="text-[12px] text-white/45">changes the words on request</span>
              <button
                type="button"
                onClick={() => setChatKey((k) => k + 1)}
                className="ml-auto h-7 rounded-full border border-white/20 px-3 text-[12px] text-white/70 hover:border-white/60 hover:text-white"
                title="Start a new conversation"
              >
                New chat
              </button>
            </div>
            <div className="min-h-0 flex-1">
              {task !== undefined ? (
                <p className="px-3 py-3 text-[13px] text-white/55">The chat opens when the words are in.</p>
              ) : (
                <ChatThread
                  key={chatKey}
                  endpoint={LYRICS_CHAT_ENDPOINT}
                  chatId={null}
                  extraBody={{ songId, song, title }}
                  onToolResult={onToolResult}
                  placeholder="Say what to change, e.g. make verse 2 sadder"
                  className="casperaki-chat h-full"
                />
              )}
            </div>
          </aside>
        </div>
        <div className="flex items-center justify-between gap-3 border-t border-line/60 px-5 py-3 text-[12px]">
          <span className={error ? 'text-err' : 'text-white/55'} role={error ? 'alert' : 'status'}>
            {error ?? sending ?? ''}
          </span>
          <button type="button" data-producer="lyrics-done" onClick={onClose} className="h-9 rounded-full px-4 text-[14px] text-white/80 hover:text-white">
            Done
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
