// Moving a task on a calendar or a timeline. A task runs from its start date to its due date (one day when it has no start),
// and a drag either moves the whole run or one of its two ends (Asana calendar and timeline).
import dayjs from 'dayjs';
import type { TaskRow } from './taskUtils';

export type DragMode = 'move' | 'start' | 'due';
export interface Run { from: string; to: string }
const iso = (d: dayjs.Dayjs) => d.format('YYYY-MM-DD');

export function runOf(t: Pick<TaskRow, 'start_date' | 'due_date'>): Run | null {
  const to = t.due_date?.slice(0, 10); if (!to) return null;
  const from = t.start_date?.slice(0, 10);
  return { from: from && from < to ? from : to, to };
}

/** What a drop changes, or nothing. An end never passes the other end. */
export function reschedule(t: Pick<TaskRow, 'start_date' | 'due_date'>, mode: DragMode, grabbed: string, day: string): { start_date?: string; due_date?: string } | null {
  const run = runOf(t);
  if (!run) return { due_date: day };
  if (mode === 'start') { const from = day > run.to ? run.to : day; return from === run.from ? null : { start_date: from }; }
  if (mode === 'due') {
    const to = day < run.from ? run.from : day;
    // A task of one day that is stretched keeps the day it began on.
    return to === run.to ? null : { due_date: to, ...(t.start_date ? {} : { start_date: run.from }) };
  }
  const by = dayjs(day).diff(dayjs(grabbed), 'day'); if (!by) return null;
  return { due_date: iso(dayjs(run.to).add(by, 'day')), ...(t.start_date ? { start_date: iso(dayjs(t.start_date.slice(0, 10)).add(by, 'day')) } : {}) };
}
