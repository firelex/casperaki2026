// Per-section edits apply to one section or to every section of its kind (owner 2026-12-13,
// docs/superpowers/specs/2026-12-13-section-edits-design.md). A kind is the name's leading letters: verse2 → verse.

/** A section's kind: its name's leading letters ("preChorus1" → "preChorus"). */
export function kindOf(section: string): string {
  const m = /^[A-Za-z]+/u.exec(section);
  if (!m) throw new Error(`the section "${section}" has no kind (its name does not start with letters)`);
  return m[0];
}

/** The sections of `section`'s kind, in song order, that `keep` accepts (all when absent); `section` among them when
 *  it is accepted. */
export function sectionsOfKind(names: readonly string[], section: string, keep: (name: string) => boolean = () => true): string[] {
  const kind = kindOf(section);
  return names.filter((n) => kindOf(n) === kind && keep(n));
}

/** "verse2" → "verse 2", "preChorus1" → "pre-chorus 1". */
export function sectionLabel(section: string): string {
  const kind = kindWords(kindOf(section));
  const num = section.slice(kindOf(section).length);
  return num ? `${kind} ${num}` : kind;
}

/** "verse2", 3 → "all verses (3)"; "chorus1", 4 → "all choruses (4)". */
export function allOfKindLabel(section: string, count: number): string {
  const kind = kindWords(kindOf(section));
  return `all ${/(s|sh|ch|x)$/u.test(kind) ? `${kind}es` : `${kind}s`} (${count})`;
}

function kindWords(kind: string): string {
  return kind.replace(/([a-z])([A-Z])/gu, '$1-$2').toLowerCase();
}

/** What a scope choice gives: the one section, or every section of its kind (`all`, when more than one). */
export interface ScopeChoice {
  readonly here: string;
  readonly all: readonly string[] | undefined;
}

/** The choice for `section` among `names`: `all` only when the kind (as `keep` filters it) has another section. */
export function scopeChoice(names: readonly string[], section: string, keep?: (name: string) => boolean): ScopeChoice {
  const all = sectionsOfKind(names, section, keep);
  return { here: section, all: all.length > 1 ? all : undefined };
}
