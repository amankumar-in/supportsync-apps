// A notification is written once and read later: "Starts in 10 minutes" is untrue an hour after. What it says about time is
// worked out again from when it was written, so it is true when it is read. The server's own sentences are the only ones known here.
import dayjs from 'dayjs';
import { formatDate, fromNow } from './format';

const some = (n: number, unit: string) => `${n} ${unit}${n === 1 ? '' : 's'}`;

/** The words of a notification as they are true now. `written` is when the notification was made. */
export function nowWords(text: string | null | undefined, written: string): string {
  if (!text) return ''; const at = dayjs(written); const now = dayjs();
  return text
    .replace(/^Starts in (\d+) minutes?$/, (_all, n: string) => { const start = at.add(Number(n), 'minute'); const left = start.diff(now, 'minute'); return left >= 1 ? `Starts in ${some(left, 'minute')}` : `Started ${fromNow(start.toISOString())}`; })
    .replace(/^Starting now$/, () => (now.diff(at, 'minute') < 1 ? 'Starting now' : `Started ${fromNow(written)}`))
    .replace(/^Reply due in (\d+) min: /, (_all, n: string) => { const left = at.add(Number(n), 'minute').diff(now, 'minute'); return left >= 1 ? `Reply due in ${left} min: ` : 'Reply overdue: '; })
    .replace(/^Due (today|tomorrow|in (\d+) days?): /, (_all, word: string, n: string | undefined) => {
      const due = at.startOf('day').add(word === 'today' ? 0 : word === 'tomorrow' ? 1 : Number(n), 'day'); const left = due.diff(now.startOf('day'), 'day');
      return left === 0 ? 'Due today: ' : left === 1 ? 'Due tomorrow: ' : left > 1 ? `Due in ${some(left, 'day')}: ` : `Was due ${formatDate(due.format('YYYY-MM-DD'))}: `;
    });
}
