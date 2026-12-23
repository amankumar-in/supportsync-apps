// The medication pass: members on the left, the chosen member's doses on the right. Precedent: PointClickCare eMAR.
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Segmented, Select, Skeleton, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { ageFrom, formatClock, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { StatusTag } from '../foster/CaseFrame';
import { DoseDetail } from './DoseDetail';
import { DoseDialog, EffectDialog, type DoseTarget } from './DoseDialogs';
import { nameOf, type AsNeeded, type Dose, type FollowUp, type PassData, type PassMember, type Slot } from './types';
import type { RecordRow } from '../../lib/types';

const STATE: Record<string, { label: string; color?: string }> = { overdue: { label: 'Overdue', color: 'red' }, due: { label: 'Due now', color: 'gold' }, later: { label: 'Later' }, held: { label: 'On hold', color: 'orange' } };

export function MedPass({ programs }: { programs: Array<{ id: string; name: string }> }) {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const [show, setShow] = useState('all'); const [target, setTarget] = useState<DoseTarget | null>(null); const [effect, setEffect] = useState<FollowUp | null>(null); const [seen, setSeen] = useState<{ dose: Dose; order: RecordRow } | null>(null);
  const day = params.get('day'); const program = params.get('program'); const set = (patch: Record<string, string | null>) => { const next = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) if (v) next.set(k, v); else next.delete(k); setParams(next, { replace: true }); };
  const q = useQuery({ queryKey: ['meds', 'pass', day, program], queryFn: () => api<PassData>(`/api/meds/pass?${new URLSearchParams({ ...(day ? { day } : {}), ...(program ? { program_id: program } : {}) })}`), refetchInterval: 60_000 }); const d = q.data;
  if (!d) return q.isError ? <Alert type="error" title="Could not load the medication pass. Reload the page." /> : <Skeleton active />;
  const wanted: Record<string, (m: PassMember) => boolean> = { all: () => true, overdue: (m) => m.overdue > 0, now: (m) => m.due > 0 || m.overdue > 0, prn: (m) => m.prn.length > 0, checks: (m) => m.checks > 0 }; const count = (k: string) => d.members.filter(wanted[k]!).length;
  const rows = d.members.filter(wanted[show]!); const m = rows.find((x) => x.id === params.get('member')) ?? rows[0]; const move = (n: number) => set({ day: dayjs(d.day).add(n, 'day').format('YYYY-MM-DD') });
  const buttons = (order: RecordRow, due_at: string | null) => d.can.give && order.method !== 'family' && <Space><Button size="small" onClick={() => setTarget({ order, due_at, member: m!.name, mode: 'not_given' })}>Not given</Button><Button size="small" type="primary" onClick={() => setTarget({ order, due_at, member: m!.name, mode: 'given' })}>Given</Button></Space>;
  const done = (dose: Dose, order: RecordRow) => <button type="button" className="rx-done" onClick={() => setSeen({ dose, order })}><StatusTag list="dose_outcome" value={dose.outcome} /><span>{formatClock(dose.at)}, {dose.given_by_name}</span>{dose.witness_status === 'waiting' && <Tag color="gold">Waiting for witness</Tag>}</button>;
  const about = (o: RecordRow) => <div className="rx-med"><Link to={`/medications/orders/${o.id}`}><strong>{nameOf(o)}</strong></Link> {Boolean(o.controlled_schedule) && <Tag color="orange">Controlled</Tag>}<div>{String(o.directions ?? '')}</div>{Boolean(o.instructions) && <Typography.Text type="secondary">{String(o.instructions)}</Typography.Text>}</div>;
  return (
    <>
      <div className="cp-bar">
        <Space wrap><Space.Compact><Button icon={<LeftOutlined />} aria-label="Previous day" onClick={() => move(-1)} /><Button onClick={() => set({ day: null })} disabled={d.day === d.today}>Today</Button><Button icon={<RightOutlined />} aria-label="Next day" onClick={() => move(1)} /></Space.Compact><div className="rx-day"><DateInput value={d.day} onChange={(v) => set({ day: v })} /></div>
          {programs.length > 1 && <Select allowClear placeholder="All programs" className="cp-filter" value={program ?? undefined} onChange={(v) => set({ program: v ?? null })} options={programs.map((p) => ({ value: p.id, label: p.name }))} />}</Space>
        <Segmented className="cp-scroll" value={show} onChange={(v) => setShow(String(v))} options={[['all', 'All'], ['overdue', 'Overdue'], ['now', 'Due now'], ['prn', 'As needed'], ['checks', 'Effect checks']].map(([value, label]) => ({ value: value!, label: `${label}${value !== 'all' && count(value!) ? ` (${count(value!)})` : ''}` }))} />
      </div>
      {!m ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={show === 'all' ? 'No medications on this day' : 'No members'} /> : (
        <div className="rx-pass">
          <ul className="rx-people">{rows.map((x) => <li key={x.id}><button type="button" className={x.id === m.id ? 'is-on' : undefined} aria-pressed={x.id === m.id} onClick={() => set({ member: x.id })}><strong>{x.name}</strong><span>{x.overdue > 0 && <Tag color="red">{x.overdue} overdue</Tag>}{x.due > 0 && <Tag color="gold">{x.due} due</Tag>}{x.checks > 0 && <Tag color="purple">Effect check</Tag>}</span></button></li>)}</ul>
          <section className="rx-doses">
            <header className="rx-member"><div><Typography.Title level={4}>{can('member.view') ? <Link to={`/o/member/${m.id}?tab=med-record`}>{m.name}</Link> : m.name}</Typography.Title><Typography.Text type="secondary">{m.number}{m.date_of_birth ? `, born ${formatDate(m.date_of_birth)}, age ${ageFrom(m.date_of_birth)}` : ''}</Typography.Text></div>
              <div>{m.allergies.length ? <Tag color="red">Allergies: {m.allergies.join(', ')}</Tag> : m.no_known_allergies ? <Tag>No known allergies</Tag> : <Tag color="gold">Allergies not recorded</Tag>}</div></header>
            {m.follow_ups.filter((f) => f.state === 'due').map((f) => <div key={f.dose.id} className="rx-row"><div className="rx-time">{formatClock(f.dose.at)}</div><div className="rx-med"><strong>Check the effect of {nameOf(f.order)}</strong><div>Given for {f.dose.symptoms}</div></div><div className="rx-act">{d.can.give && <Button size="small" type="primary" onClick={() => setEffect(f)}>Record effect</Button>}</div></div>)}
            {m.scheduled.map((s: Slot) => <div key={`${s.order.id}${s.due_at}`} className={`rx-row${s.state === 'overdue' ? ' is-late' : ''}`}><div className="rx-time">{formatClock(s.due_at)}{s.state !== 'recorded' && s.state !== 'later' && s.state !== 'home' && <Tag color={STATE[s.state]!.color}>{STATE[s.state]!.label}</Tag>}</div>{about(s.order)}<div className="rx-act">{s.dose ? done(s.dose, s.order) : s.order.method === 'family' ? <><Typography.Text type="secondary">Given at home</Typography.Text>{d.can.give && s.state === 'home' && d.day <= d.today && <Button size="small" onClick={() => setTarget({ order: s.order, due_at: s.due_at, member: m.name, mode: 'paper' })}>Enter from paper log</Button>}</> : s.state === 'held' || d.day > d.today ? null : buttons(s.order, s.due_at)}</div></div>)}
            {m.prn.length > 0 && <Typography.Title level={5} className="rx-sub">As needed</Typography.Title>}
            {m.prn.map((p: AsNeeded) => <div key={p.order.id} className="rx-row"><div className="rx-time">{p.last && <><span>Last dose</span><span>{formatDate(p.last) === formatDate(d.day) ? formatClock(p.last) : formatDateTime(p.last)}</span></>}</div>{about(p.order)}<div className="rx-act">{p.doses.map((x) => <div key={x.id}>{done(x, p.order)}</div>)}{p.open && (p.next ? <Typography.Text type="secondary">Next dose from {formatDate(p.next) === formatDate(d.today) ? formatClock(p.next) : formatDateTime(p.next)}</Typography.Text> : buttons(p.order, null))}</div></div>)}
          </section>
        </div>
      )}
      {target && <DoseDialog target={target} communityCare={d.community_care} canInject={d.can.inject} onClose={() => setTarget(null)} />}
      {effect && <EffectDialog dose={effect.dose} name={nameOf(effect.order)} onClose={() => setEffect(null)} />}
      {seen && <DoseDetail {...seen} canGive={d.can.give} canManage={d.can.manage} onClose={() => setSeen(null)} />}
    </>
  );
}
