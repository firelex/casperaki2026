// The song assistant's guide: every topic has a title, a summary and text, and the model can open it.

import { describe, expect, it } from 'vitest';

import { guideTopics } from '../src/assistant/guide.js';
import { runTool, toolSpecs, type ToolContext } from '../src/assistant/tools.js';

const ctx = { song: {}, title: '', pro: false } as ToolContext;

describe('the guide', () => {
  it('has a title, a one-line summary and a page of text per topic', () => {
    expect(guideTopics().length).toBeGreaterThan(10);
    for (const t of guideTopics()) {
      expect(t.title, t.id).not.toBe('');
      expect(t.summary, t.id).toMatch(/^[^\n]{10,160}$/u);
      expect(t.text.split(/\s+/u).length, t.id).toBeGreaterThan(80);
    }
  });

  it('is offered to the model by topic, and opened by it', async () => {
    const spec = toolSpecs(false).find((t) => t.function.name === 'read_guide')!;
    for (const t of guideTopics()) expect(spec.function.description).toContain(`${t.id}: ${t.summary}`);
    const topic = guideTopics()[0]!;
    expect((await runTool('read_guide', { topics: [topic.id] }, ctx)).summary).toContain(topic.text);
  });

  it('refuses an unknown topic', () => {
    expect(() => runTool('read_guide', { topics: ['cooking'] }, ctx)).toThrow(/not valid/u);
  });
});
