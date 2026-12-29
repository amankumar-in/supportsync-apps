// The way from an empty agency to a working one. A step ticks itself off when its setup exists; keeping what is shipped is a decision too, and is marked by hand.
import { openedFromSetup } from './SetupBack';
import type { UseQueryResult } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../../lib/act';
import { formatDate } from '../../../lib/format';
import { Band, Ring, Rows } from '../../../ui/Cards';
import { MoreActions, Notice, Section } from '../../../ui/Page';

interface Step { key: string; group: string; label: string; to: string; done: boolean; words: string; kept_by: string | null; kept_at: string | null }
export interface StepsAnswer { steps: Step[]; done: number; total: number; next: string | null }

export function SetupSteps({ query: q }: { query: UseQueryResult<StepsAnswer> }) {
  const [busy, setBusy] = useState<string | null>(null); const [problem, setProblem] = useState<string | null>(null);
  if (q.error) return <Notice of={[{ tone: 'bad', title: q.error.message, action: <Button onClick={() => void q.refetch()}>Try again</Button> }]} />;
  if (!q.data) return <Skeleton active />;
  const d = q.data; const mark = async (step: string, done: boolean) => { setBusy(step); setProblem(null); try { await act('mark_setup_step', { step, done }); await q.refetch(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(null); } };
  const next = d.steps.find((s) => s.key === d.next);
  const end = (s: Step) => (s.kept_by ? { key: 'open', label: 'Open again', onClick: () => void mark(s.key, false) } : !s.done && s.key !== 'profile' ? { key: 'done', label: 'Mark as done', onClick: () => void mark(s.key, true) } : null);
  return <>
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    <Band calm mark={<Ring done={d.done} total={d.total} label="Steps done" />} title={next ? next.label : 'All steps are done'} actions={next && <Link to={next.to} onClick={() => openedFromSetup(next.to)}><Button type="primary">Open</Button></Link>}>{next ? <>Next step{next.words && `. ${next.words}`}</> : 'Everything can still be changed.'}</Band>
    {[...new Set(d.steps.map((s) => s.group))].map((g) => <Section key={g} title={g} extra={<span className="l-quiet">{d.steps.filter((s) => s.group === g && s.done).length} of {d.steps.filter((s) => s.group === g).length} done</span>}>
      <Rows label={g} items={d.steps.filter((s) => s.group === g).map((s) => ({ key: s.key, title: s.label, to: s.to, onClick: () => openedFromSetup(s.to), icon: s.done ? 'check' : 'todo', tone: s.done ? 'good' : 'none', note: <>{s.words}{s.kept_by && `. Marked as done by ${s.kept_by}, ${formatDate(s.kept_at)}`}</>, end: busy === s.key ? 'Saving' : undefined, actions: end(s) ? <MoreActions items={[end(s)!]} /> : <span className="st-no-acts" /> }))} />
    </Section>)}
    <p className="l-quiet">Contracts, training and go-live with each health plan are on <Link to="/getting-started">Getting started</Link>.</p>
  </>;
}
