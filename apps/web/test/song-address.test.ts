// The editor's address is the song's own (project) id: a song opened by a version id (New song gives the new version)
// is moved to the project's address at once, since versions past the kept 20 no longer find the song (dress rehearsal
// of Plan 2: after New song and 20 saves the producer's dry runs were refused, the address gone).
import { describe, expect, it } from 'vitest';

import { projectAddressFor } from '../src/editor/songAddress';

describe('the song address', () => {
  it('is replaced by the project id when the song open was reached by its version id', () => {
    expect(projectAddressFor('v1', { id: 'v1', project: { projectId: 'p1' } })).toBe('p1');
  });
  it('stays when it is the project id, or the open song is another', () => {
    expect(projectAddressFor('p1', { id: 'v2', project: { projectId: 'p1' } })).toBeUndefined();
    expect(projectAddressFor('v9', { id: 'v1', project: { projectId: 'p1' } })).toBeUndefined();
    expect(projectAddressFor('v1', undefined)).toBeUndefined();
  });
});
