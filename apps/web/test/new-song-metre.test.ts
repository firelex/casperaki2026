// The New song dialog in the song's metre (docs/superpowers/plans/2026-12-19-three-four-six-eight, Task 18): the
// genres' metres come from the brain's GET /api/genres (mocked here: today the brain lists only 4/4 for every genre,
// Task 20 gives Children's its 3/4 and 6/8); a genre with only 4/4 shows no picker; the request names a metre only when
// one was picked; a song card names a 3/4 or 6/8 song's metre.
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { BrainClient } from '../src/api/client';
import { SongsApi, type GenreInfo } from '../src/api/songs';
import { MetrePicker } from '../src/editor/GenerateDialog';
import { humMetreNote, metreChoices, metreRequest, metresOfGenre, songMetreLabel } from '../src/editor/newSongMetre';

const ANSWER: { genres: GenreInfo[] } = {
  genres: [
    { genre: 'children', label: "Children's", metres: ['4/4', '3/4', '6/8'] },
    { genre: 'brightPop', label: 'Bright pop', metres: ['4/4'] },
  ],
};

/** The brain's genres, read through the songs API from a mocked GET /api/genres. */
async function genresFromBrain(): Promise<GenreInfo[]> {
  const asked: string[] = [];
  const fetch = (async (url: string) => {
    asked.push(url);
    return new Response(JSON.stringify(ANSWER), { status: 200, headers: { 'content-type': 'application/json' } });
  }) as unknown as typeof globalThis.fetch;
  const { genres } = await new SongsApi(new BrainClient({ fetch })).genres();
  expect(asked).toEqual(['/api/genres']);
  return genres;
}

const optionsOf = (html: string) => [...html.matchAll(/<option value="([^"]*)"/gu)].map((m) => m[1]);

describe('the New song dialog’s metre', () => {
  it('the New-song dialog for children lists 4/4, 3/4, 6/8 and for brightPop only 4/4', async () => {
    const genres = await genresFromBrain();
    expect(metresOfGenre(genres, 'children')).toEqual(['4/4', '3/4', '6/8']);
    expect(metresOfGenre(genres, 'brightPop')).toEqual(['4/4']);
    const children = renderToStaticMarkup(createElement(MetrePicker, { choices: metreChoices(genres, 'children', 'generate'), way: 'generate', picked: undefined, onPick: () => {} }));
    // The genre draws its metre unless one is picked.
    expect(optionsOf(children)).toEqual(['', '4/4', '3/4', '6/8']);
    expect(children).toContain('Time signature');
    // Bright pop is 4/4 only: no picker, the dialog as it always was.
    expect(metreChoices(genres, 'brightPop', 'generate')).toBeUndefined();
    expect(renderToStaticMarkup(createElement(MetrePicker, { choices: metreChoices(genres, 'brightPop', 'generate'), way: 'generate', picked: undefined, onPick: () => {} }))).toBe('');
  });

  it('an empty song offers all three metres, 4/4 shown until another is picked; a hum none', async () => {
    const genres = await genresFromBrain();
    expect(metreChoices(genres, 'brightPop', 'empty')).toEqual(['4/4', '3/4', '6/8']);
    const empty = renderToStaticMarkup(createElement(MetrePicker, { choices: metreChoices(genres, 'brightPop', 'empty'), way: 'empty', picked: undefined, onPick: () => {} }));
    expect(optionsOf(empty)).toEqual(['4/4', '3/4', '6/8']);
    expect(empty).toMatch(/<option value="4\/4" selected="">/u);
    expect(metreChoices(genres, 'children', 'hum')).toBeUndefined();
    expect(humMetreNote(genres, 'children')).toBe('A hummed song is in 4/4.');
    expect(humMetreNote(genres, 'brightPop')).toBeUndefined();
  });

  it('a genre the brain does not list is an error, not 4/4', async () => {
    const genres = await genresFromBrain();
    expect(() => metreChoices(genres, 'ballad', 'generate')).toThrow('GET /api/genres does not list the genre "ballad"');
  });

  it('the requests name a metre only when the user picked one', () => {
    expect(metreRequest(undefined)).toEqual({});
    expect(metreRequest('6/8')).toEqual({ timeSignature: '6/8' });
  });

  it('a song card shows the drawn metre of a 3/4 or 6/8 song, nothing for 4/4', () => {
    expect(songMetreLabel({ timeSignature: '3/4' })).toBe('3/4 waltz');
    expect(songMetreLabel({ timeSignature: '6/8' })).toBe('6/8');
    expect(songMetreLabel({})).toBeUndefined();
  });
});
