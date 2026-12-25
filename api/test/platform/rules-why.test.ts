// "Why?" (TELE-186): every key that a hold or a block can carry has its text, and a name that no rule has is refused.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RULES, ruleWhy } from '../../src/platform/rules-why.js';
import { CLEARANCE_ITEMS } from '../../src/modules/workforce/clearance.js';

const src = new URL('../../src/', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, src), 'utf8');
describe('the reasons behind holds and blocks', () => {
  it('covers every gap before enrollment, every stop of a visit and every clearance item', () => {
    const gaps = [...read('modules/casework/gates.ts').matchAll(/gap\('([a-z_]+)'|key: '([a-z_]+)', words/g)].map((m) => `enrollment.${m[1] ?? m[2]}`);
    const stops = readdirSync(new URL('modules/visits/', src)).filter((f) => f.endsWith('.ts')).flatMap((f) => [...read(`modules/visits/${f}`).matchAll(/key: '([a-z_]+)', text/g)].map((m) => `visit.${m[1]}`));
    const need = [...gaps, ...stops, ...CLEARANCE_ITEMS.map((i) => `clearance.${i.key}`), 'visit.form_recording', 'visit.form_ai_assistance'];
    expect(gaps.length).toBeGreaterThan(8); expect(stops.length).toBeGreaterThan(15); expect([...new Set(need)].filter((k) => !ruleWhy(k))).toEqual([]);
  });
  it('covers every rule that a screen names', () => {
    const web = new URL('../../../web/src/', import.meta.url); const files = readdirSync(web, { recursive: true }).map(String).filter((f) => f.endsWith('.tsx'));
    const named = files.flatMap((f) => [...readFileSync(new URL(f, web), 'utf8').matchAll(/(?<!can\()['"]((?:note|form|care_plan|visit|enrollment|clearance)\.[a-z_]+)['"]/g)].filter((m) => RULE_FILES.test(f)).map((m) => m[1]!));
    expect(named.length).toBeGreaterThan(5); expect([...new Set(named)].filter((k) => !ruleWhy(k))).toEqual([]);
  });
  it('gives each rule a reason, a source and at least one next step', () => { for (const [id, r] of Object.entries(RULES)) expect([id, Boolean(r.label && r.why && r.source), r.next.length > 0]).toEqual([id, true, true]); expect(ruleWhy('visit.none_such')).toBeNull(); });
});
const RULE_FILES = /NoteEditorPage|NotePart|NoteSide|FormSheet|PlanSide/;
