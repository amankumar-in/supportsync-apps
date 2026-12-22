// The web app's quick-add parser (web/src/modules/tasks/quickAdd.ts). It has no imports, so it runs here.
import { describe, expect, it } from 'vitest';
import { parseQuickAdd } from '../../web/src/modules/tasks/quickAdd.js';

const today = '2027-03-01'; // a Monday
const people = [{ id: 'u1', name: 'Casey Caremanager' }, { id: 'u2', name: 'Ana Ortiz' }, { id: 'u3', name: 'Ana Lee' }];
const p = (text: string) => parseQuickAdd(text, today, people);

describe('quick add', () => {
  it('keeps words that only look like dates', () => {
    expect(p("Review today's notes")).toMatchObject({ subject: "Review today's notes", due: null });
    expect(p('Call Monday Health Plan about prior auth')).toMatchObject({ subject: 'Call Monday Health Plan about prior auth', due: null });
    expect(p('Fax 1/2 of the packet')).toMatchObject({ subject: 'Fax 1/2 of the packet', due: null });
    expect(p('Call "Monday Health Plan" on Friday')).toMatchObject({ subject: 'Call Monday Health Plan', due: '2027-03-05' });
  });
  it('reads dates, times, priority, people, labels and repeats', () => {
    expect(p('Call Maria tomorrow !high')).toMatchObject({ subject: 'Call Maria', due: '2027-03-02', priority: 'high' });
    expect(p('Send form Dec 28')).toMatchObject({ subject: 'Send form', due: '2027-12-28' });
    expect(p('Check in at 3pm')).toMatchObject({ subject: 'Check in', due: today, time: '15:00' });
    expect(p('Renewal in 2 months p2')).toMatchObject({ subject: 'Renewal', due: '2027-05-01', priority: 'high' });
    expect(p('Plan visit next week')).toMatchObject({ due: '2027-03-08' });
    expect(p('Wrap up eod')).toMatchObject({ subject: 'Wrap up', due: today });
    expect(p('Ask @casey about housing #housing')).toMatchObject({ subject: 'Ask about housing', assigneeId: 'u1', labels: ['housing'] });
    expect(p('Ask @ana lee to call')).toMatchObject({ subject: 'Ask to call', assigneeId: 'u3' });
    expect(p('Ask @ana to call').warnings[0]).toMatch(/More than one user matches/);
    expect(p('Weekly check-in every monday')).toMatchObject({ subject: 'Weekly check-in', recurrence: 'FREQ=WEEKLY;INTERVAL=1;BYDAY=MO', due: '2027-03-01' });
    expect(p('Med review every 2 weeks')).toMatchObject({ subject: 'Med review', recurrence: 'FREQ=WEEKLY;INTERVAL=2' });
    expect(p('Review by 3/14')).toMatchObject({ subject: 'Review', due: '2027-03-14' });
  });
  it('flags dates that do not exist instead of failing', () => {
    const r = p('Meet on 2/30');
    expect(r.due).toBeNull();
    expect(r.subject).toBe('Meet on 2/30');
    expect(r.warnings).toEqual(['2/30 is not a date.']);
  });
});
