// Every answer the real model gave in the trials of 29 December (made-up members only) is read whole: no goal is lost for the form it came in.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Answer, askedFor } from '../../src/modules/ai/plan-suggest.js';

const DIR = join(import.meta.dirname, 'recorded');
const raw = (f: string): any => { const t = readFileSync(join(DIR, f), 'utf8'); try { return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch { return null; } };

describe('Recorded care plan answers', () => {
  const plans = readdirSync(DIR).map((f) => [f, raw(f)] as const).filter(([, a]) => Array.isArray(a?.suggestions));
  it('loses no suggestion for its form', () => {
    expect(plans.length).toBeGreaterThan(20);
    for (const [f, a] of plans) expect([f, Answer.parse(a).suggestions.length]).toEqual([f, a.suggestions.length]);
  });
  it('reads a list given as text, and one item given as a list', () => {
    const [s] = Answer.parse({ suggestions: [{ field: 'new_goal', value: 'Goal', covers: 'N1, N4', core_services: 'coordination', findings: 'F1', member_words: ['M1'], steps: 'You have a ride.' }] }).suggestions;
    expect(s).toMatchObject({ covers: ['N1', 'N4'], core_services: ['coordination'], findings: ['F1'], member_words: 'M1', steps: ['You have a ride.'] });
    expect(Answer.parse({ suggestions: [{ field: 'new_goal', value: 'Goal', member_words: [] }] }).suggestions).toHaveLength(1);
  });
});

describe('What the person asked for, read from the record', () => {
  it('lists priorities, requests for help and their own messages, each by itself', () => {
    const list = askedFor({ member_priorities: 'Feeling well enough to get out and see family.', member_goals: 'Manage my health and keep my home.', assessor_summary: 'Asked for help with depression, food and keeping appointments.' }, ['Met at home.'], ['I need a ride on Tuesday.']);
    expect(list).toEqual(['depression', 'food', 'keeping appointments', 'Feeling well enough to get out and see family', 'Manage my health', 'keep my home', 'a ride on Tuesday']);
  });
});

describe('Requests written in Spanish', () => {
  it('are found in the member’s own messages', () => {
    expect(askedFor({}, [], ['Hola. Necesito ayuda con la comida. Quisiera una cita con el dentista.'])).toEqual(['la comida', 'una cita con el dentista']);
  });
});
