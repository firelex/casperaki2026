// An artifact's audio, for every reader that plays, renders, exports or hashes it. A band vocal effect (a dropout: the
// rap FX plan's Task R4) has none. No imports but types: vocal-fx.ts and the browser read this file.

import type { AIArtifact, AIArtifactOutput } from './schemas/ai-artifact.js';

/** An artifact's audio. Errors name one without (a band vocal effect: a dropout has no audio of its own), so a reader
 *  that plays, renders or exports audio skips band effects first. */
export function artifactOutput(a: Pick<AIArtifact, 'id' | 'kind' | 'output'>): AIArtifactOutput {
  if (a.output === undefined) throw new Error(`the ${a.kind} artifact "${a.id}" has no audio (a band effect, such as a dropout, has none)`);
  return a.output;
}
