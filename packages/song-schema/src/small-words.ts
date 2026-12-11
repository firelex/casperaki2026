// Small words, shared by the recut (arrangement) and the stress-gets-the-length rule (sung-lines.ts).

/** Small words that carry no meaning of their own: pronouns, articles, auxiliaries and modals (and their
 *  contractions), prepositions and conjunctions. Held a beat or more inside a line they sound wrong ("don't" held before
 *  "give a frown", owner 2026-11-27), so holding one costs as much as dropping a pattern note: the search keeps a
 *  pattern's long note on such a word only when moving it costs more; each beat held costs it again. */
export const SMALL_WORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'the', 'this', 'that', 'these', 'those', 'my', 'your', 'his', 'her', 'its', 'our', 'their',
  'i', 'you', 'he', 'she', 'it', 'we', 'they', 'me', 'him', 'us', 'them',
  "i'm", "you're", "he's", "she's", "it's", "we're", "they're", "i've", "you've", "we've", "they've", "i'll", "you'll",
  "we'll", "they'll", "i'd", "you'd", "we'd", "they'd", "that's", "there's",
  'am', 'is', 'are', 'was', 'were', 'be', 'been', 'do', 'does', 'did', 'have', 'has', 'had',
  'can', 'could', 'will', 'would', 'shall', 'should', 'may', 'might', 'must',
  "don't", "doesn't", "didn't", "can't", "won't", "isn't", "aren't", "wasn't", "weren't", "couldn't", "wouldn't",
  "shouldn't", "haven't", "hasn't",
  'to', 'of', 'in', 'on', 'at', 'by', 'for', 'with', 'from', 'up', 'down', 'out', 'off', 'into', 'onto', 'through',
  'and', 'but', 'or', 'so', 'if', 'as', 'than', 'when', 'while',
]);
