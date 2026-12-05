// Showcase's press downloads (the singers' pages, apps/web/src/pages/tv): the music videos, too big for the web app's
// public folder, served from a folder on the server (BRAIN_SHOWCASE_DIR), for everyone, as downloads:
//   GET /api/showcase/files/<name>.mp4 → the file (404 when the folder has no such file; 400 for any other name;
//                                        503 when the server has no Showcase folder)

import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { Router } from 'express';

/** Names a download may have: lower-case words joined by hyphens, an MP4. */
const NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*\.mp4$/u;

export function createShowcaseRouter(deps: { readonly showcaseDir: string | undefined }): Router {
  const router = Router();
  router.get('/api/showcase/files/:name', (req, res) => {
    const { showcaseDir } = deps;
    if (!showcaseDir) return res.status(503).json({ error: 'no_showcase_files', message: 'This server has no Showcase downloads (BRAIN_SHOWCASE_DIR is not set).' });
    const name = req.params.name;
    if (!NAME.test(name)) return res.status(400).json({ error: 'invalid_name', message: 'That is not the name of a Showcase download.' });
    if (!existsSync(join(showcaseDir, name))) return res.status(404).json({ error: 'not_found', message: `There is no Showcase download ${name}.` });
    return res.download(join(showcaseDir, name), name, { dotfiles: 'deny', maxAge: '1d' });
  });
  return router;
}
