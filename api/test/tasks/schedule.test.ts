// Moving a task on the calendar and the timeline (TASK-039, 044). The rule lives beside the screens that use it.
import { describe, expect, it } from 'vitest';

type Dates = { start_date: string | null; due_date: string | null };

const { reschedule, runOf } = await import(new URL('../../../web/src/modules/tasks/schedule.ts', import.meta.url).pathname) as { runOf: (t: Dates) => { from: string; to: string } | null; reschedule: (t: Dates, mode: 'move' | 'start' | 'due', grabbed: string, day: string) => Partial<Dates> | null };

const one = { start_date: null, due_date: '2027-03-10' };
const many = { start_date: '2027-03-08', due_date: '2027-03-10' };

describe('a task on a calendar', () => {
  it('runs from its start date to its due date, or for the one day it is due', () => {
    expect(runOf(many)).toEqual({ from: '2027-03-08', to: '2027-03-10' });
    expect(runOf(one)).toEqual({ from: '2027-03-10', to: '2027-03-10' });
    expect(runOf({ start_date: '2027-03-08', due_date: null })).toBeNull();
  });
  it('moves whole, by as many days as it was dragged, across a change of clocks', () => {
    expect(reschedule(many, 'move', '2027-03-09', '2027-03-16')).toEqual({ start_date: '2027-03-15', due_date: '2027-03-17' });
    expect(reschedule(one, 'move', '2027-03-10', '2027-03-15')).toEqual({ due_date: '2027-03-15' });
    expect(reschedule(one, 'move', '2027-03-10', '2027-03-10')).toBeNull();
  });
  it('changes one end, which never passes the other', () => {
    expect(reschedule(many, 'due', '2027-03-10', '2027-03-12')).toEqual({ due_date: '2027-03-12' });
    expect(reschedule(many, 'due', '2027-03-10', '2027-03-01')).toEqual({ due_date: '2027-03-08' });
    expect(reschedule(many, 'start', '2027-03-08', '2027-03-20')).toEqual({ start_date: '2027-03-10' });
    expect(reschedule(one, 'due', '2027-03-10', '2027-03-12')).toEqual({ due_date: '2027-03-12', start_date: '2027-03-10' });
    expect(reschedule(one, 'start', '2027-03-10', '2027-03-08')).toEqual({ start_date: '2027-03-08' });
  });
  it('gives an undated task the day it is dropped on', () => {
    expect(reschedule({ start_date: null, due_date: null }, 'move', '', '2027-03-04')).toEqual({ due_date: '2027-03-04' });
  });
});
