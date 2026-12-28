// The medication pass: the members on the left, the chosen member's doses by time on the right. Precedent: PointClickCare eMAR.
import { useQuery } from '@tanstack/react-query';
import { Button, Select, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { ageFrom, count as counted, formatClock, formatDate, formatDateTime, timesWhole } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput } from '../../platform/FieldInput';
import { Narrow, States } from '../../platform/Views';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Notice, Section, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { DoseDetail } from './DoseDetail';
import { DoseDialog, EffectDialog, type DoseTarget } from './DoseDialogs';
import { Late, MedStatus, problem } from './parts';
import { nameOf, type AsNeeded, type Dose, type FollowUp, type PassData, type PassMember, type Slot } from './types';

const SHOW: Array<[string, string]> = [['all', 'All'], ['overdue', 'Overdue'], ['now', 'Due now'], ['prn', 'As needed'], ['checks', 'Effect checks']];
const EMPTY: Record<string, string> = { all: 'No medications on this day', overdue: 'Nothing is overdue', now: 'Nothing is due now', prn: 'Nobody has as needed medications', checks: 'No effect to check' };
const wanted: Record<string, (m: PassMember) => boolean> = { all: () => true, overdue: (m) => m.overdue > 0, now: (m) => m.due > 0 || m.overdue > 0, prn: (m) => m.prn.length > 0, checks: (m) => m.checks > 0 };
const marks = (x: PassMember) => [x.overdue > 0 && `${x.overdue} overdue`, x.due > 0 && `${x.due} due`, x.checks > 0 && 'effect check'].filter(Boolean).join(', ');

export function MedPass({ programs }: { programs: Array<{ id: string; name: string }> }) {
  const { can } = useMeta(); const size = useSize(); const [params, setParams] = useSearchParams(); const [show, setShow] = useState('all'); const [target, setTarget] = useState<DoseTarget | null>(null); const [effect, setEffect] = useState<FollowUp | null>(null); const [seen, setSeen] = useState<{ dose: Dose; order: RecordRow } | null>(null);
  const day = params.get('day'); const program = params.get('program'); const set = (patch: Record<string, string | null>) => { const next = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k); setParams(next, { replace: true }); };
  const q = useQuery({ queryKey: ['meds', 'pass', day, program], queryFn: () => api<PassData>(`/api/meds/pass?${new URLSearchParams({ ...(day ? { day } : {}), ...(program ? { program_id: program } : {}) })}`), refetchInterval: 60_000 }); const d = q.data;
  if (!d) return q.isError ? <Nothing title="The medication pass could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error, 'Check the connection and try again.')}</Nothing> : <Skeleton active paragraph={{ rows: 6 }} />;
  const count = (k: string) => d.members.filter(wanted[k]!).length;
  const rows = d.members.filter(wanted[show]!); const m = rows.find((x) => x.id === params.get('member')) ?? rows[0]; const move = (n: number) => set({ day: dayjs(d.day).add(n, 'day').format('YYYY-MM-DD') });
  const phone = size === 'phone';
  const views = SHOW.map(([value, label]) => ({ value, label, count: value === 'all' ? undefined : count(value), late: value === 'overdue' }));
  const buttons = (order: RecordRow, due_at: string | null) => d.can.give && order.method !== 'family' && <div className="md-give"><Button className="md-given" icon={<Icon name="check" />} onClick={() => setTarget({ order, due_at, member: m!.name, mode: 'given' })}>Given</Button><Button type="text" onClick={() => setTarget({ order, due_at, member: m!.name, mode: 'not_given' })}>Not given</Button></div>;
  const done = (dose: Dose, order: RecordRow) => <button type="button" className="md-done" onClick={() => setSeen({ dose, order })}><MedStatus list="dose_outcome" value={dose.outcome} /><span>{formatClock(dose.at)}, {dose.given_by_name}</span>{dose.witness_status === 'waiting' && <Status tone="warn">Waiting for witness</Status>}</button>;
  const about = (o: RecordRow, warnings?: string[]) => <div className="md-med"><span className="md-tags"><Link to={`/medications/orders/${o.id}`}><b>{nameOf(o)}</b></Link>{Boolean(o.controlled_schedule) && <Status tone="warn">Controlled</Status>}</span><div>{timesWhole(o.directions)}</div>{Boolean(o.instructions) && <small>{String(o.instructions)}</small>}{warnings?.map((w) => <div key={w} className="md-bad">{w}</div>)}</div>;
  const state = (s: Slot) => (s.state === 'overdue' ? <Late /> : s.state === 'due' ? <Status tone="warn">Due now</Status> : s.state === 'held' ? <Status tone="warn">On hold</Status> : null);
  const checks = m?.follow_ups.filter((f) => f.state === 'due') ?? [];
  return (
    <>
      <States value={show} options={views} go={setShow} />
      <div className="md-bar">
        <Button type="text" icon={<Icon name="left" />} aria-label="Previous day" onClick={() => move(-1)} />
        <div className="md-day"><DateInput value={d.day} onChange={(v) => set({ day: v })} /></div>
        <Button type="text" icon={<Icon name="right" />} aria-label="Next day" onClick={() => move(1)} />
        {d.day !== d.today && <Button onClick={() => set({ day: null })}>Today</Button>}
        {programs.length > 1 && <Narrow label="Program" value={program ?? ''} onChange={(v) => set({ program: v || null })} options={[{ value: '', label: 'All programs' }, ...programs.map((p) => ({ value: p.id, label: p.name }))]} />}
      </div>
      <Notice of={[d.restricted && { tone: 'warn', title: `Restricted medication due: ${counted(d.restricted.doses, 'dose')}`, why: `You cannot open these orders. Tell ${d.restricted.ask ?? 'your supervisor'} now, so that someone with access can give them.` }]} />
      {!m ? <section className="pg-sheet"><Nothing sign="check" title={EMPTY[show]!} /></section> : (
        <div className="pg-pair md-pass">
          {!phone && <section className="pg-sheet"><ul className="md-people">{rows.map((x) => <li key={x.id}><button type="button" className={x.id === m.id ? 'is-on' : undefined} aria-pressed={x.id === m.id} onClick={() => set({ member: x.id })}><b>{x.name}</b>{(x.overdue > 0 || x.due > 0 || x.checks > 0) && <span className="md-tags">{x.overdue > 0 && <Late>{x.overdue} overdue</Late>}{x.due > 0 && <Status tone="warn">{x.due} due</Status>}{x.checks > 0 && <Status tone="info">Effect check</Status>}</span>}</button></li>)}</ul></section>}
          <section className="pg-sheet md-doses l-min0">
            <header className="md-member"><h2>{phone && rows.length > 1 ? <Select aria-label="Member" variant="borderless" className="md-who" value={m.id} onChange={(id) => set({ member: id })} showSearch={searchBox(rows.length)} popupMatchSelectWidth={false} labelRender={() => m.name} options={rows.map((x) => ({ value: x.id, label: [x.name, marks(x)].filter(Boolean).join(', ') }))} /> : can('member.view') ? <Link to={`/o/member/${m.id}?tab=med-record`}>{m.name}</Link> : m.name}</h2>
              <span className="pg-who">{m.date_of_birth ? <span>Born {formatDate(m.date_of_birth)}, age {ageFrom(m.date_of_birth)}</span> : <span>No date of birth</span>}<span>{phone && rows.length > 1 && can('member.view') ? <Link to={`/o/member/${m.id}?tab=med-record`}>{m.number}</Link> : m.number}</span><span className={m.allergies.length ? 'is-alert' : m.no_known_allergies ? undefined : 'is-warn'}>{m.allergies.length ? `Allergies: ${m.allergies.join(', ')}` : m.no_known_allergies ? 'No known allergies' : 'Allergies have not been asked yet'}</span>{!m.allergies.length && !m.no_known_allergies && <Link to={`/o/member/${m.id}?tab=chart-health`}>Record allergies</Link>}{m.allergies_by_hand && <span>{m.allergies_by_hand}</span>}</span></header>
            {checks.length > 0 && <Section title="Effect checks">
              {checks.map((f) => <div key={f.dose.id} className="md-row"><div className="md-time">{formatClock(f.dose.at)}</div><div className="md-med"><b>{nameOf(f.order)}</b><div>Given for {f.dose.symptoms}</div></div><div className="md-act">{d.can.give && <Button data-saves onClick={() => setEffect(f)}>Record effect</Button>}</div></div>)}
            </Section>}
            {m.scheduled.length > 0 && <Section title={d.day === d.today ? 'Scheduled today' : `Scheduled ${formatDate(d.day)}`}>
              {m.scheduled.map((s: Slot) => <div key={`${s.order.id}${s.due_at}`} className={`md-row${s.state === 'overdue' ? ' is-late' : ''}`}><div className="md-time"><b>{formatClock(s.due_at)}</b>{state(s)}</div>{about(s.order, s.warnings)}<div className="md-act">{s.dose ? done(s.dose, s.order) : s.order.method === 'family' ? <><span className="md-quiet">Given at home</span>{d.can.give && s.state === 'home' && d.day <= d.today && <Button onClick={() => setTarget({ order: s.order, due_at: s.due_at, member: m.name, mode: 'paper' })}>Enter from paper log</Button>}</> : s.state === 'held' || d.day > d.today ? null : buttons(s.order, s.due_at)}</div></div>)}
            </Section>}
            {m.prn.length > 0 && <Section title="As needed">
              {m.prn.map((p: AsNeeded) => <div key={p.order.id} className="md-row"><div className="md-time">{p.last && <><small>Last dose</small><span>{formatDate(p.last) === formatDate(d.day) ? formatClock(p.last) : formatDateTime(p.last)}</span></>}</div>{about(p.order, p.warnings)}<div className="md-act">{p.doses.map((x) => <div key={x.id}>{done(x, p.order)}</div>)}{p.open && (p.next ? <span className="md-quiet">Next dose from {formatDate(p.next) === formatDate(d.today) ? formatClock(p.next) : formatDateTime(p.next)}</span> : buttons(p.order, null))}</div></div>)}
            </Section>}
          </section>
        </div>
      )}
      {target && <DoseDialog target={target} communityCare={d.community_care} canInject={d.can.inject} onClose={() => setTarget(null)} />}
      {effect && <EffectDialog dose={effect.dose} name={nameOf(effect.order)} onClose={() => setEffect(null)} />}
      {seen && <DoseDetail {...seen} canGive={d.can.give} canManage={d.can.manage} onClose={() => setSeen(null)} />}
    </>
  );
}
