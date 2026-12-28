// The same work for several people is one line: what it is, for how many and for whom, and a press opens the single tasks under it.
// Precedent: Gmail's bundles and Linear's grouped issues, where ten rows that differ in one name don't stand as ten sentences.
import { DownOutlined } from '@ant-design/icons';
import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { count } from '../../lib/format';
import { sourceLabel, type TaskRow } from './taskUtils';

const nameOf = (t: TaskRow) => (t._labels as Record<string, string | null> | undefined)?.member_id ?? null;
/** What the task asks for, without the person and the number that make it one of several. */
const same = (t: TaskRow) => { const who = nameOf(t); return (who ? t.subject.split(who).join('each member') : t.subject).replace(/\s?\b[A-Z]{2,}-\d+\b/g, '').trim(); };

export function Bundled({ rows, row }: { rows: TaskRow[]; row: (t: TaskRow) => ReactNode }) {
  const [opened, setOpened] = useState<string[]>([]);
  const groups = useMemo(() => { const by = new Map<string, TaskRow[]>(); for (const t of rows) { const key = same(t); by.set(key, [...(by.get(key) ?? []), t]); } return [...by]; }, [rows]);
  return groups.map(([words, list]) => {
    if (list.length < 3) return list.map((t) => <Fragment key={t.id}>{row(t)}</Fragment>);
    const open = opened.includes(words); const names = [...new Set(list.map(nameOf).filter((n): n is string => Boolean(n)))]; const from = list[0]!.source ? sourceLabel(list[0]!.source) : null;
    return (
      <Fragment key={words}>
        <div className="tk-row tk-row-wait tk-cause tk-bundle">
          <span className="tk-check-gap" aria-hidden /><span className="tk-face" aria-hidden><span className="tk-mark is-warm"><b>{list.length}</b></span></span>
          <button type="button" className="tk-main" aria-expanded={open} onClick={() => setOpened(open ? opened.filter((k) => k !== words) : [...opened, words])}>
            <span className="tk-subject" title={words}>{words}</span>
            <span className="tk-meta"><span>{names.length ? `${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ''}` : from ?? count(list.length, 'task')}</span></span>
          </button>
          <span className="tk-wait-act l-flex l-end"><DownOutlined className={open ? undefined : 'is-closed'} aria-hidden /></span>
        </div>
        {open && list.map((t) => <Fragment key={t.id}>{row(t)}</Fragment>)}
      </Fragment>
    );
  });
}
