/**
 * Sizes a title so that no word is wider than its box: from `largest` pixels down, half a pixel at a time, until
 * the longest word fits (words may still go onto separate lines; a word is never broken). Measured, not guessed, as
 * the pixel font's letters are not all the same width.
 */
export function fitWords(el: HTMLElement, largest: number) {
  el.style.overflowWrap = 'normal';
  el.style.wordBreak = 'normal';
  for (let px = largest; px >= 6; px -= 0.5) {
    el.style.fontSize = `${px}px`;
    if (el.scrollWidth <= el.clientWidth) return;
  }
  throw new Error(`fitWords: "${el.textContent}" does not fit its ${el.clientWidth}px box even at 6px`);
}
