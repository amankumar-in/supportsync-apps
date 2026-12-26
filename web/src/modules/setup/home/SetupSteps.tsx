// The way from an empty agency to a working one. A step ticks itself off when its setup exists; keeping what is shipped is a decision too, and is marked by hand.
import { openedFromSetup } from './SetupBack';
import type { UseQueryResult } from '@tanstack/react-query';
import { Button, Progress, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../../lib/act';
import { formatDate } from '../../../lib/format';
import { Icon } from '../../../ui/Icon';
import { Notice, Section } from '../../../ui/Page';

interface Step { key: string; group: string; label: string; to: string; done: boolean; words: string; kept_by: string | null; kept_at: string | null }
export interface StepsAnswer { steps: Step[]; done: number; total: number; next: string | null }

export function SetupSteps({ query: q }: { query: UseQueryResult<StepsAnswer> }) {
  const [busy, setBusy] = useState<string | null>(null); const [problem, setProblem] = useState<string | null>(null);
  if (q.error) return <Notice of={[{ tone: 'bad', title: q.error.message, action: <Button onClick={() => void q.refetch()}>Try again</Button> }]} />;
  if (!q.data) return <Skeleton active />;
  const d = q.data; const mark = async (step: string, done: boolean) => { setBusy(step); setProblem(null); try { await act('mark_setup_step', { step, done }); await q.refetch(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(null); } };
  return <div className="st-steps">
    <div className="st-progress"><span role="status">{d.done === d.total ? 'All steps are done' : `${d.done} of ${d.total} steps done`}</span><Progress percent={Math.round((d.done / Math.max(1, d.total)) * 100)} showInfo={false} size="small" aria-hidden /></div>
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    {[...new Set(d.steps.map((s) => s.group))].map((g) => <Section key={g} title={g}><ul className="st-list">
      {d.steps.filter((s) => s.group === g).map((s) => <li key={s.key} className={s.key === d.next ? 'is-next' : undefined}>
        <Icon name={s.done ? 'ok' : 'todo'} size={20} className={s.done ? 'st-done' : 'st-open'} label={s.done ? 'Done' : 'Open'} />
        <span><Link to={s.to} onClick={() => openedFromSetup(s.to)}><strong>{s.label}</strong></Link><small>{s.words}{s.kept_by && `. Marked as done by ${s.kept_by}, ${formatDate(s.kept_at)}`}</small></span>
        {s.kept_by ? <Button type="text" size="small" loading={busy === s.key} onClick={() => void mark(s.key, false)} aria-label={`Open again: ${s.label}`}>Open again</Button> : !s.done && !(s.key === 'profile') && <Button type="text" size="small" loading={busy === s.key} onClick={() => void mark(s.key, true)} aria-label={`Mark as done: ${s.label}`}>Mark as done</Button>}
      </li>)}
    </ul></Section>)}
    <p className="st-quiet">Contracts, training and go-live with each health plan are on <Link to="/getting-started">Getting started</Link>.</p>
  </div>;
}
