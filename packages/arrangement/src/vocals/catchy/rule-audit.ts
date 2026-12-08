// The melody rules' audit switch (docs/superpowers/specs/2026-12-08-melody-rules-distilled-design.md, "How the rules
// get cut"): the audit script switches each cost term off in turn on many fresh songs and measures what moves against
// the real songs. Nothing but that script sets it; every term is on otherwise.

export const AUDIT_TERMS = [
  'bankShapes', 'lift', 'chorusMean', 'jumpCost', 'repairOnward', 'repairAcross', 'keepRange', 'endings', 'form', 'pickups',
  'songCells', 'midHolds', 'echoStrict', 'strongBeats', 'stepThird', 'leapTarget', 'motifTarget', 'contourMix', 'cells',
] as const;
export type AuditTerm = (typeof AUDIT_TERMS)[number];

let off: ReadonlySet<string> = new Set();

/** For the audit script only: the terms switched off (empty: all on). */
export function setTermsOffForAudit(terms: readonly AuditTerm[]): void {
  for (const t of terms) if (!(AUDIT_TERMS as readonly string[]).includes(t)) throw new Error(`rule audit: no term "${t}"`);
  off = new Set(terms);
}

/** Whether a term is on (always, but in the audit). */
export const termOn = (t: AuditTerm): boolean => !off.has(t);
