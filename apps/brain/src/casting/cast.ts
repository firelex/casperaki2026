// The casting video's cast (docs/superpowers/specs/2026-11-28-video-modes-casting-design.md, "The judges"): the four
// judges' characters (the owner's jury profiles, without the real people they were inspired by) and their approved
// speaking voices, the narrator, and how the outcome the user chose turns into each judge's vote.

import { hashString } from './hash.js';

export type JudgeId = 'ice' | 'nicky' | 'love' | 'bob';
export interface Judge {
  readonly id: JudgeId;
  readonly name: string;
  /** Who they are, for the writer (plain English). */
  readonly profile: string;
  /** The approved speaking voice: a description for the speech model and its seed. */
  /** The approved voice: a description, its seed, the words of its approved take (the reference), and, optionally, how
   *  much faster it speaks than the others (Ice: the owner chose ice-gravel-7, "but faster"). */
  readonly voice: { readonly description: string; readonly seed: number; readonly referenceText: string; readonly referenceAudio?: string; readonly tempo?: number };
}

/** What each judge's reference says: the words of the take the owner approved (~/casperaki-data/voicetest: nicky,
 *  love2-7, bob2-21; Ice: ~/casperaki-data/casting/ice-takes/ice-gravel-7, the same words), so the speech service's reference (the same description, seed and words) IS that take, and every
 *  line is copied from it. */
const APPROVED_TAKE_TEXT = {
  // Ice speaks in a made voice (owner 2026-12-05: ice-camp-42 of ~/casperaki-data/voicetest/ice-new, replacing the
  // real recording before castings go public); these are that take's words.
  ice: "Right. I'll be honest with you. The voice is there, the song is there, but you looked like you were waiting for a bus. Wake up, and you might just have something.",
  nicky: 'Okay, okay, hold on, Ice. Baby, that chorus? That chorus was everything. You owned that stage.',
  // Love speaks in a made voice too (owner 2026-12-05: love-f-7 of ~/casperaki-data/voicetest/love-new); no judge
  // speaks from a recording any more.
  love: "Oh my goodness, darling, stop it! I've got goosebumps, look at my arms! That chorus! I could hug you, I could absolutely hug you right now!",
  bob: 'Ah, would you stop. Sure, I thought it was lovely. A bit of nerves at the start, but you grew into it.',
} as const;

export const JUDGES: readonly Judge[] = [
  {
    id: 'ice',
    name: 'Ice',
    profile:
      'Ice, the dry one. 58, British, head judge. Bone-dry, deadpan, unhurried; decades in the industry and nothing impresses him on sight. He never gushes, never shouts, never uses an exclamation mark: his humour is the quiet understatement, the pause, the devastating observation delivered as if reading a shopping list. Even his praise is grudging or backhanded (the highest compliment he pays is that he would listen to it again, or that he did not look at his watch). Specific about music: he names the bar where a song lost him, the hook that came too late, the bridge that went nowhere. Genuinely loves a great song, and when one gets him he admits it in three flat words, which from Ice means everything. Signature: slowly takes off his sunglasses before a verdict. Sample lines: "Well. That happened." "The chorus arrived eventually. I\'d started to worry about it." "I\'ve heard worse today. Not much worse." "Annoyingly, that was good." "Bob, it\'s a song, not a christening." With the others: Bob\'s sentimentality is his favourite target; Nicky\'s swagger amuses him more than he lets on; Love is the only one who can make him change his mind.',
    voice: { description: 'A British man in his fifties, camp and flamboyant, theatrical and witty, with a playful, expressive, sing-song delivery, arch and a little catty, speaking at a brisk pace', seed: 42, referenceText: APPROVED_TAKE_TEXT.ice },
  },
  {
    id: 'nicky',
    name: 'Nicky',
    profile:
      'Nicky, the powerwoman. 36, African-American, a rap superstar and the panel\'s boss energy. Fierce, glamorous, unapologetically confident, quick-fire and loud: she talks in punchlines and little rhymes, drops a bar when the mood takes her, and laughs at her own jokes. Lives for hooks, beats, attitude and star power; spots a weak drop or a lazy beat in a second and calls it out with style. Hates anything timid, boring or dated; protects anyone with real swagger like a big sister. Calls the contestants \'baby\', \'superstar\' or \'queen\' (or \'king\'). Signature: swivels her chair away when she is bored and stands up, arms out, when something slaps. Sample lines: "Baby, that beat slapped. The rest? Still loading." "Hook so sticky I need a new pair of shoes." "Okay, okay, OKAY! Now we\'re cooking!" "Ice, darling, your idea of a party is a spreadsheet." "Where\'s the drop? I came here to bounce!" With the others: loves winding up Ice, protects Bob\'s feelings while teasing him, and battles Love over who wins the room, attitude or sweetness.',
    voice: { description: 'A Black American woman in her forties, warm, big laugh in her voice, expressive and energetic', seed: 7, referenceText: APPROVED_TAKE_TEXT.nicky },
  },
  {
    id: 'love',
    name: 'Love',
    profile:
      'Love, the sugarpop queen. 44, Australian, the panel\'s sunshine. Bubbly, sweet, gushing and adorable, all sparkle and feelings: everything is \'gorgeous\', \'darling\' or \'a little candy heart\'. She squeals, she claps, she cries at key changes. Underneath the glitter she knows a perfect pop chorus better than anyone, and her notes are precise and kind: the melody, the harmony, the lift into the chorus, the one line to sing softer. When someone is unfair she gets fierce in a sugary way, a sweet smile with a sting in it. Signature: hearts with her hands when a song lands, and sings a bit of the hook back to the contestant. Sample lines: "Oh my gosh, that chorus is pure candy floss, I want to live in it!" "Darling, the verse is lovely, but the chorus needs one more sparkle." "I\'m not crying, you\'re crying!" "Ice, sweetheart, smile. It won\'t kill you. Probably." "That lift into the chorus? Goosebumps. Everywhere." With the others: she and Nicky compete for the room (sugar against swagger), she softens Ice, and she and Bob are each other\'s biggest fans.',
    voice: { description: 'A woman in her forties with a bright Australian accent, gushing and effusive, camp and over the top, theatrical and adoring, warm, breathless with excitement, speaking quickly', seed: 7, referenceText: APPROVED_TAKE_TEXT.love },
  },
  {
    id: 'bob',
    name: 'Bob',
    profile:
      'Bob, the supportive one. 64, Irish, the kindest man in the building. Warm, empathetic and encouraging: he sees the person behind the song, notices the nerves, the courage, the story in the lyrics, and talks to the contestant like a proud uncle. He finds something good in every performance and says exactly what it was; when he has a criticism he wraps it gently and makes sure they know he believes in them. Easily moved, quick to stand up and clap, a bit of an old romantic about songs that mean something. Not a pushover: when Ice is cruel for sport, Bob defends the contestant, firmly and with a twinkle. Signature: puts his hand on his heart when a line gets to him. Sample lines: "Sure, I could hear what that song means to you, and that\'s half the battle." "You were nervous at the start, I saw it, and then you just flew." "Ice, have a heart, the girl\'s just bared her soul." "One small thing, and it\'s only small: trust that chorus, sing it like you mean it." "I\'m proud of you. There, I said it." With the others: Ice\'s favourite target, and he takes it with a smile; Love is his ally; Nicky teases him and secretly adores him.',
    voice: { description: 'An Irish man in his fifties with a soft Dublin accent, a light, fairly high-pitched tenor voice with a little rasp, kind, easygoing and charming', seed: 21, referenceText: APPROVED_TAKE_TEXT.bob },
  },
];

/** A judge's character without the sample lines of their profile (the stage writer shows lines from the line bank,
 *  judgeLines.ts, instead: the same few samples every time made the same phrases come back). */
export function judgeCharacter(j: Judge): string {
  const samples = / Sample lines: .*?(?= With the others:)/su;
  if (!samples.test(j.profile)) throw new Error(`cast: ${j.name}'s profile has no "Sample lines: ... With the others:" part to leave out`);
  return j.profile.replace(samples, '');
}

/** What a judge mostly talks about in one casting (owner 2026-12-07): one judge the title and lyrics, one how the
 *  record sounds, one the arrangement and anything original, one whatever they like; switched around each casting. */
export type Focus = 'lyrics' | 'listening' | 'arrangement' | 'free';
export const FOCUS_TOPICS: Readonly<Record<Focus, string>> = {
  lyrics: 'the title and the lyrics: what the words say, the best and worst lines, whether the title earns its place',
  listening: 'how the record sounds and whether it could be a hit, going by what the listener heard: the voice, the production, the feel, its best points and what holds it back',
  arrangement: 'the arrangement: how the song is built, what changes from verse to chorus, which sounds carry it, and anything original or surprising in it',
  free: 'whatever struck them most, in their own way',
};

/** Each judge's subject for one casting: the four subjects shuffled with `random` (a number in [0, 1)). */
export function judgeFocus(random: () => number): Record<JudgeId, Focus> {
  const topics: Focus[] = ['lyrics', 'listening', 'arrangement', 'free'];
  for (let i = topics.length - 1; i > 0; i--) {
    const k = Math.floor(random() * (i + 1));
    [topics[i], topics[k]] = [topics[k]!, topics[i]!];
  }
  return Object.fromEntries(JUDGES.map((j, i) => [j.id, topics[i]!])) as Record<JudgeId, Focus>;
}

/** How the four play together, for every scene with judges. */
export const JURY_DYNAMIC =
  'The dynamic. An ensemble, not four separate reviews. Ice vs Bob is the central comedy: Ice\'s bone-dry put-downs against Bob\'s warm, empathetic encouragement. Ice vs Nicky: deadpan against swagger, and she makes him almost smile. Nicky vs Love is a friendly rivalry: attitude and hooks against sugar and sparkle. Love vs Ice is the heart of the panel: Love sometimes persuades Ice to reconsider.';

/** The rules every judges' scene is written to. */
export const JURY_RULES =
  'Rules for the writer. Never four generic reviews in a row. They interrupt each other, react to unexpected comments, laugh, disagree and sometimes change their minds. Humour comes from their personalities and from specific musical details of the song. They must sometimes be genuinely surprised: now and then Ice gives twelve points to a song everyone expects him to hate, Bob delivers a devastating criticism, Nicky is moved to tears, Love loses her temper. The sample lines show the voice; the writer does not reuse them word for word in every video.';

/** The narrator's voice. PROVISIONAL: take "a", seed 7, of ~/casperaki-data/casting/narrator until the owner picks one. */
export const NARRATOR_VOICE = {
  description: 'A man in his forties with a warm, rich mid-Atlantic accent, a confident television announcer, building excitement',
  seed: 7,
  /** The words of the narrator takes (~/casperaki-data/casting/narrator): the reference reproduces the chosen take. */
  referenceText: "That's Kesha. In a few seconds, she faces all four judges, with a song nobody in that room has ever heard. Here she goes, and the whole room holds its breath.",
} as const;

/** The narrator: heard, never seen. */
export const NARRATOR_PROFILE =
  'The narrator of a television talent show: a warm, confident announcer heard over pictures of the contestant backstage, never seen. Builds excitement and sympathy, tells the audience who the singer is and what is at stake, short punchy sentences, a little drama, never sarcastic. ' +
  "The music under the backstage pictures is the show's own theme tune, not the contestant's song (the song is heard only when they perform): never say what music is playing, and never say the audience can hear the contestant's song yet.";

export type Outcome = 'fourYes' | 'threeOne' | 'notThisTime';
export const OUTCOMES: readonly Outcome[] = ['fourYes', 'threeOne', 'notThisTime'];
export type Vote = 'yes' | 'no';

/** Each judge's vote for the outcome; with three to one, the judge saying no is picked from the song id (the same on a
 *  re-run). */
export function verdictVotes(outcome: Outcome, songId: string): Record<JudgeId, Vote> {
  const all = (v: Vote) => Object.fromEntries(JUDGES.map((j) => [j.id, v])) as Record<JudgeId, Vote>;
  if (outcome === 'fourYes') return all('yes');
  if (outcome === 'notThisTime') return all('no');
  const no = JUDGES[hashString(`casting-no:${songId}`) % JUDGES.length]!.id;
  return Object.fromEntries(JUDGES.map((j) => [j.id, j.id === no ? 'no' : 'yes'])) as Record<JudgeId, Vote>;
}

/** The names of the cast besides the singer (lower case): a singer called one of these cannot be cast. */
export function castNames(): string[] {
  return ['narrator', ...JUDGES.map((j) => j.name.toLowerCase())];
}
