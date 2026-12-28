// Checklist lines offered on a follow-up that an assessment asked for (web/src/modules/tasks/suggestedSteps.ts).
import { describe, expect, it } from 'vitest';
import { suggestedSteps } from '../../web/src/modules/tasks/suggestedSteps.js';

const id = '11111111-2222-4333-8444-555555555555'; const of = (source: string, key: string, have: string[] = []) => suggestedSteps({ source, source_key: `form_response:${id}:${key}` }, have.map((text) => ({ text })));
describe('suggested checklist lines', () => {
  it('are the same for every safety answer, so that they never tell what a private one was', () => {
    const lines = of('Safety check', `hurt:${id}`); expect(lines[0]).toContain('call 911'); expect(of('Safety check', `stop_self_harm:${id}`)).toEqual(lines); expect(of('Form result', 'money_taken')).toEqual(lines); expect(of('Form result', 'pressured')).toEqual(lines);
    expect(lines.join(' ')).not.toMatch(/violence|partner|abuse|suicid|money|alcohol|drug/i);
  });
  it('fit a care plan step that has its own', async () => {
    const { stepsOf } = await import('../src/modules/clinical/own-goals.js'); const subject = stepsOf('use_screen')[0]!.do; const task = { source: 'Care plan', source_key: `care_plan_action:${id}`, subject };
    expect(suggestedSteps(task, [])).toHaveLength(4); expect(suggestedSteps({ ...task, subject: 'Something else' }, [])).toEqual([]); expect(suggestedSteps({ ...task, source: 'Note' }, [])).toEqual([]);
  });
  it('fit the answer, leave out what is on the list already, and stay away from other tasks', () => {
    const lines = of('Form result', 'no_narcan'); expect(lines.join(' ')).toContain('Narcan'); expect(of('Form result', 'no_narcan', [` ${lines[0]!.toUpperCase()} `])).toEqual(lines.slice(1));
    expect(of('Form result', 'something_else')).toEqual([]); expect(suggestedSteps({ source: null, source_key: null }, [])).toEqual([]);
  });
});
