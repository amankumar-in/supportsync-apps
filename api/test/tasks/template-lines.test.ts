import { describe, expect, it } from 'vitest';

// The web file is read by its address, so that the type check of the server does not take it in.
const source = new URL('../../../web/src/modules/tasks/templateLines.ts', import.meta.url).pathname;
const { templateSubtask } = await import(/* @vite-ignore */ source) as { templateSubtask: (line: string) => { subject: string; days: number | null } };

describe('the subtask lines of a task template (TASK-074)', () => {
  it('reads how many days after the task a subtask is due', () => {
    expect(templateSubtask('Call the plan, 3 days')).toEqual({ subject: 'Call the plan', days: 3 });
    expect(templateSubtask('Send the letter,1 day')).toEqual({ subject: 'Send the letter', days: 1 });
    expect(templateSubtask('Ask about food, housing and rides')).toEqual({ subject: 'Ask about food, housing and rides', days: null });
    expect(templateSubtask('Check the 30 days')).toEqual({ subject: 'Check the 30 days', days: null });
  });
});
