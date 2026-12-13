import { useState } from 'react';

import { DRUM_PATTERNS, type DrumPatternChoice } from '../drumPatterns';
import type { ScopeChoice } from '../sectionScope';
import { sectionLabel } from '../sectionScope';
import { ScopeDialog } from './ScopeDialog';

type FillSize = 'small' | 'medium' | 'big';
const FILLS: readonly { id: FillSize | null; label: string }[] = [
  { id: 'small', label: 'Small fill' },
  { id: 'medium', label: 'Medium fill' },
  { id: 'big', label: 'Big fill' },
  { id: null, label: 'No fill' },
];
/** "As generated" in the pattern list: the generator's own choice again. */
const AS_GENERATED = 'asGenerated';

/**
 * Drum pattern… and New fill… (owner 2026-12-13): what (a pattern of the generator's overrides, or a fill size), then
 * where (this section or every section of its kind with drums).
 */
export function DrumSectionDialog({
  kind,
  scope,
  onPattern,
  onFill,
  onClose,
}: {
  kind: 'pattern' | 'fill';
  scope: ScopeChoice;
  onPattern(sections: readonly string[], pattern: DrumPatternChoice | null): void;
  onFill(sections: readonly string[], size: FillSize | null): void;
  onClose(): void;
}) {
  const [pattern, setPattern] = useState<DrumPatternChoice | typeof AS_GENERATED | undefined>(undefined);
  const [fill, setFill] = useState<FillSize | null | undefined>(undefined);
  const row = (on: boolean) => `flex w-full items-baseline gap-3 rounded-[8px] px-3 py-1.5 text-left text-[14px] ${on ? 'bg-white/15 text-white' : 'text-white/80 hover:bg-white/5'}`;
  return (
    <ScopeDialog
      title={kind === 'pattern' ? 'Drum pattern' : 'New fill'}
      description={
        kind === 'pattern'
          ? `The drums of ${sectionLabel(scope.here)} play the track's pattern with one of these changes. The track's pattern stays the same everywhere.`
          : `A new fill at the end of ${sectionLabel(scope.here)}, from this song's own fills. Each time another.`
      }
      scope={scope}
      ready={kind === 'pattern' ? pattern !== undefined : fill !== undefined}
      onPick={(sections) => (kind === 'pattern' ? onPattern(sections, pattern === AS_GENERATED ? null : pattern!) : onFill(sections, fill!))}
      onClose={onClose}
    >
      {kind === 'pattern' ? (
        <div className="flex max-h-[50vh] flex-col gap-0.5 overflow-y-auto">
          <button type="button" className={row(pattern === AS_GENERATED)} onClick={() => setPattern(AS_GENERATED)}>
            As generated <span className="text-[12px] text-white/40">the song’s own choice</span>
          </button>
          {DRUM_PATTERNS.map((p) => (
            <button key={p.id} type="button" className={row(pattern === p.id)} onClick={() => setPattern(p.id)}>
              {p.label} {p.hint ? <span className="text-[12px] text-white/40">{p.hint}</span> : null}
            </button>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-0.5">
          {FILLS.map((f) => (
            <button key={String(f.id)} type="button" className={row(fill === f.id)} onClick={() => setFill(f.id)}>
              {f.label}
            </button>
          ))}
        </div>
      )}
    </ScopeDialog>
  );
}
