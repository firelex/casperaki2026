// The band view's lyrics (owner 2026-11-29: "perhaps the lead vocals with lyrics scrolling"): the lead's sung syllables
// as lines (a rest of a beat or more ends one) of words (a syllable ending in "-" runs on into the next).

export interface LyricWord {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

export interface LyricLine {
  readonly words: LyricWord[];
  readonly start: number;
  readonly end: number;
}

export function lyricLines(notes: readonly { label?: string; start: number; length: number }[]): LyricLine[] {
  const sung = notes.filter((n): n is { label: string; start: number; length: number } => Boolean(n.label?.trim())).sort((a, b) => a.start - b.start);
  const lines: LyricLine[] = [];
  let words: LyricWord[] = [];
  let open: { text: string; start: number; end: number } | undefined;
  let lineStart = 0;
  let lineEnd = 0;
  const flush = () => {
    if (open) words.push(open);
    open = undefined;
    if (words.length) lines.push({ words, start: lineStart, end: lineEnd });
    words = [];
  };
  for (const n of sung) {
    if (words.length + (open ? 1 : 0) > 0 && n.start - lineEnd >= 1) flush();
    if (words.length === 0 && !open) lineStart = n.start;
    const label = n.label.trim();
    const runsOn = label.endsWith('-');
    const text = runsOn ? label.slice(0, -1) : label;
    if (open) open = { text: open.text + text, start: open.start, end: n.start + n.length };
    else open = { text, start: n.start, end: n.start + n.length };
    if (!runsOn) {
      words.push(open);
      open = undefined;
    }
    lineEnd = n.start + n.length;
  }
  flush();
  return lines;
}
