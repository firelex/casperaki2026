// Turns the real songs' forms (data/vocals/transcriptions/<genre>/*.json, their "form") into the app's forms, one file per
// transcription folder: data/structures/real-forms-<folder>.json (src/structure/real-forms.ts has the mapping rules;
// src/structure/genre-forms.ts draws fresh songs' forms from them).
//   npx tsx scripts/real-forms/build-real-forms.ts
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { mapRealForm, realFormsFile, type RealForm, type TranscribedSection } from '../../src/structure/real-forms.js';

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'data', 'vocals', 'transcriptions');

const folders = readdirSync(SRC).filter((f) => statSync(resolve(SRC, f)).isDirectory()).sort();
for (const folder of folders) {
  const files = readdirSync(resolve(SRC, folder)).filter((f) => f.endsWith('.json')).sort();
  const songs: RealForm[] = [];
  const skipped: string[] = [];
  let withoutForm = 0;
  let keyChanges = 0;
  let metreChanges = 0;
  let dropped = 0;
  for (const file of files) {
    const song = JSON.parse(readFileSync(resolve(SRC, folder, file), 'utf8')) as { title?: string; form?: TranscribedSection[] };
    if (song.form === undefined) {
      withoutForm++;
      continue;
    }
    if (typeof song.title !== 'string' || song.title === '') throw new Error(`${folder}/${file}: no title`);
    let mapped;
    try {
      mapped = mapRealForm(song.form);
    } catch (err) {
      throw new Error(`${folder}/${file}: ${(err as Error).message}`);
    }
    if (mapped.keyChange) keyChanges++;
    if (mapped.metreChange) metreChanges++;
    if (!mapped.ok) {
      skipped.push(`${song.title} (${mapped.reason})`);
      continue;
    }
    dropped += mapped.droppedFragments;
    songs.push({ title: song.title, file: `${folder}/${file}`, intro: mapped.intro, outro: mapped.outro, form: mapped.form });
  }
  const line = `${folder}: ${songs.length} used, ${skipped.length} skipped, ${withoutForm} without a form; key changes dropped in ${keyChanges}, metre changes in ${metreChanges}; ${dropped} fragments dropped`;
  console.log(line);
  for (const s of skipped) console.log(`  skipped: ${s}`);
  if (songs.length === 0) continue;
  // one song per line, so the file reads as a list of forms
  const about = `Real songs' forms (${folder}), from data/vocals/transcriptions/${folder} by scripts/real-forms/build-real-forms.ts: intro and outro bars and the body as [section type, bars]. Do not edit by hand.`;
  writeFileSync(realFormsFile(folder), `{\n "about": ${JSON.stringify(about)},\n "songs": [\n${songs.map((s) => `  ${JSON.stringify(s)}`).join(',\n')}\n ]\n}\n`);
}
