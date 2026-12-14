// The editor's address is the song's own (project) id (owner 2026-12-11): saves change only the version it is on, and a
// project keeps its last 20 versions, so an address that is a version id stops finding the song after 20 saves.

/** The project id to put in the address when the open song was reached by its version id (New song opens the new
 *  version), else undefined. */
export function projectAddressFor(songId: string, active: { readonly id: string; readonly project: { readonly projectId: string } } | undefined): string | undefined {
  if (active === undefined || active.id !== songId || active.project.projectId === songId) return undefined;
  return active.project.projectId;
}
