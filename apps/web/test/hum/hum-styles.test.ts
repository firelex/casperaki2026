// Hum a song offers every genre and marks those whose tempo range holds the hummed tempo. Every genre, the recipe
// genres (Casperaki styles) included, has a range: the page crashed when one had none (2026-12-21).
import { describe, expect, it } from "vitest";

import { humSongOffered } from "@casperaki/song-schema/genres";

import { humStyles } from "../../src/pages/humStyles";
import { GENRE_LABELS } from "../../src/types/genres";

describe("the styles Hum a song offers", () => {
  it("lists every genre with its tempo range, and marks the ones the hummed tempo fits", () => {
    const styles = humStyles(120);
    expect(styles.map((s) => s.genre).sort()).toEqual(Object.keys(GENRE_LABELS).filter(humSongOffered).sort());
    expect(styles.map((s) => s.genre)).toContain("casperakiPop");
    expect(styles.map((s) => s.genre)).not.toContain("children");
    for (const s of styles) expect(s.range, s.genre).toMatch(/^\d+–\d+$/u);
    expect(styles.find((s) => s.genre === "brightPop")?.ok).toBe(true);
    expect(styles.find((s) => s.genre === "ballad")?.ok).toBe(false);
  });

  it("marks none before anything is hummed", () => {
    expect(humStyles(undefined).some((s) => s.ok)).toBe(false);
  });
});
