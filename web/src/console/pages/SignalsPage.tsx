// Which agencies need a call, and why: six named signs, worked out every night. No score. Precedents: Vitally's indicators, Linear's snooze.
import { type ButtonProps, Button, Drawer, Form, Input, InputNumber, Modal, Select, Space, Switch } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Fold, Notice, Nothing, Page, Section } from '../../ui/Page';
import { useConsole, useOptions } from '../api';
import { PageHead, Problem, ListCard, ListName, QueryState, Status } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';

export interface Signal { id: string; key: string; title: string; said: string; helps: string; since: string; strong: boolean; openedOn: string; quietUntil: string | null; assignee: { id: string; name: string } | null; called: { at: string; by: string } | null; notes: Array<{ what: string; note: string | null; by: string; at: string }> }
interface Week { on: string; level: 'strong' | 'some' | 'none' | 'unknown'; signs: number }
interface Agency { id: string; name: string; signals: Signal[]; weeks: Week[] }
interface Rule { key: string; title: string; on: boolean; own: boolean; limits: Array<{ key: string; label: string; unit: string; min: number; max: number; shipped: number; value: number }>; by: string | null; at: string | null }
interface Answer { agencies: Agency[]; rules: Rule[]; checked: { at: string; failed: string[] } | null; mayAct: boolean; mayRule: boolean }
type Do = 'called' | 'snooze' | 'assign';

const ROOT = '/api/console/signals'; const LEVEL: Record<Week['level'], string> = { strong: 'strong signs', some: 'signs', none: 'no signs', unknown: 'not checked' };
/** Twelve small bars, and the same in words for whoever cannot see them. */
function Weeks({ of }: { of: Week[] }) {
  const said = of.map((w) => `Week of ${formatDate(w.on)}: ${w.signs ? count(w.signs, 'sign') : LEVEL[w.level]}${w.level === 'strong' ? ', strong' : ''}`);
  return <span className="pc-weeks" role="img" aria-label={`Last 12 weeks. ${said.join('. ')}`}>{of.map((w, i) => <i key={w.on} className={`is-${w.level}`} title={said[i]} />)}</span>;
}
const Strength = ({ s }: { s: Signal }) => (s.quietUntil ? <Status tone="none">Quiet until {formatDate(s.quietUntil)}</Status> : <Status tone={s.strong ? 'bad' : 'warn'}>{s.strong ? 'Strong' : 'Worth a look'}</Status>);

export function SignalsPage() {
  const query = useConsole<Answer>(['signals'], ROOT); const [params, setParams] = useSearchParams(); const [rule, setRule] = useState<Rule | null>(null); const openId = params.get('agency'); const open = query.data?.agencies.find((a) => a.id === openId); const show = (id: string | null) => setParams(id ? { agency: id } : {}, { replace: true });
  return (
    <Page cards sheet className="lk">
      <PageHead title="Agency signals" subtitle={query.data?.checked ? `Checked ${formatDateTime(query.data.checked.at)}` : undefined} />
      <QueryState query={query}>{(d) => <>
        <Notice of={[!d.checked && d.agencies.length > 0 && { tone: 'info', title: 'Not checked yet', why: 'The first check runs tonight.' }, d.checked?.failed.length ? { tone: 'warn', title: 'Some signs could not be checked last night', why: `They show what was true before: ${d.checked.failed.join(', ')}.` } : null]} />
        <ListName name="Agency signals" count={d.agencies.length} />
        <ListCard><DataTable<Agency> rowKey="id" pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Signs', 'Last 12 weeks']} dataSource={d.agencies} opens={{ run: (a) => show(a.id) }} locale={{ emptyText: 'No real agency yet' }} columns={[
          { title: 'Agency', render: (_, a) => <strong>{a.name}</strong> },
          { title: 'Signs', render: (_, a) => (a.signals.length ? <div className="l-grid l-g2">{a.signals.map((s) => <span key={s.id} className={!s.quietUntil && s.strong ? 'pg-tag is-word is-bad' : undefined}>{s.title}</span>)}</div> : 'None') },
          { title: 'Assigned to', render: (_, a) => [...new Set(a.signals.flatMap((s) => (s.assignee ? [s.assignee.name] : [])))].join(', ') || 'Nobody' }, { title: 'Last 12 weeks', render: (_, a) => <Weeks of={a.weeks} /> },
        ]} /></ListCard>
        <Section title="When a sign shows">
          <DataTable<Rule> rowKey="key" pagination={false} scroll={{ x: 'max-content' }} cards={['State', 'Limits']} dataSource={d.rules} opens={d.mayRule ? { run: setRule } : null} columns={[
            { title: 'Sign', render: (_, r) => <strong>{r.title}</strong> }, { title: 'Limits', render: (_, r) => <div className="pc-limits">{r.limits.map((l) => <div key={l.key}>{l.label} {l.value} {l.value === 1 ? l.unit.replace(/^days/, 'day') : l.unit}</div>)}</div> },
            { title: 'State', render: (_, r) => (r.on ? <Status tone="good">On</Status> : <Status tone="none">Off</Status>) }, { title: 'Set by', render: (_, r) => (r.own ? <>{r.by}<div className="pc-quiet">{formatDate(r.at)}</div></> : 'SupportSync’s suggestion') },
          ]} />
        </Section>
        {open && <Drawer open size={640} title={open.name} onClose={() => show(null)} extra={<Link to={`/console/agencies/${open.id}`}>Open the agency</Link>}>{open.signals.length ? <SignalList signals={open.signals} may={d.mayAct} /> : <Nothing title="No signs now" />}</Drawer>}
        {rule && <RuleForm key={rule.key} rule={rule} onClose={() => setRule(null)} />}
      </>}</QueryState>
    </Page>
  );
}

/** The signs of one agency, also on its own page. */
export function SignalList({ signals, may }: { signals: Signal[]; may: boolean }) {
  const [doing, setDoing] = useState<{ s: Signal; what: Do } | null>(null);
  return <>
    {signals.map((s) => <section key={s.id} className="pc-sign">
      <header><h3>{s.title}</h3><Strength s={s} /></header>
      <p>{s.said}</p><p className="pc-quiet">Since {formatDate(s.since)}{s.assignee && `. Assigned to ${s.assignee.name}`}{s.called && `. ${s.called.by} called ${formatDate(s.called.at)}`}</p><p>{s.helps}</p>
      {may && <Space wrap><Button onClick={() => setDoing({ s, what: 'called' })}>Called</Button><Button onClick={() => setDoing({ s, what: 'snooze' })}>Snooze until</Button><Button onClick={() => setDoing({ s, what: 'assign' })}>Assign to</Button></Space>}
      {s.notes.length > 0 && <Fold title="Notes" summary={count(s.notes.length, 'note')}><ul className="pc-plain">{s.notes.map((n, i) => <li key={i}><strong>{n.what}</strong>{n.note && `: ${n.note}`}<div className="pc-quiet">{n.by}, {formatDateTime(n.at)}</div></li>)}</ul></Fold>}
    </section>)}
    {doing && <DoForm key={doing.s.id + doing.what} {...doing} onClose={() => setDoing(null)} />}
  </>;
}
export function AgencySignals({ id, may }: { id: string; may: boolean }) {
  const query = useConsole<{ signals: Signal[] }>(['agency', id, 'signals'], `/api/console/agencies/${id}/signals`);
  return <QueryState query={query}>{(d) => (d.signals.length ? <Section title="Signs that a call helps"><SignalList signals={d.signals} may={may} /></Section> : null)}</QueryState>;
}

const TITLE: Record<Do, string> = { called: 'Called', snooze: 'Snooze', assign: 'Assign' };
function DoForm({ s, what, onClose }: { s: Signal; what: Do; onClose: () => void }) {
  const [form] = Form.useForm<{ note?: string; until?: string; to?: string }>(); const { save, busy, problem } = useSave(); const operators = (useOptions().data?.operators ?? []).map((o) => ({ value: o.id, label: o.name }));
  const run = async (v: { note?: string; until?: string; to?: string }) => { if (await save(`${ROOT}/${s.id}/${what}`, 'POST', what === 'called' ? { note: v.note } : what === 'snooze' ? { until: v.until, note: v.note } : { to: v.to ?? null, note: v.note ?? null }, { called: 'Call noted', snooze: 'Snoozed', assign: 'Assigned' }[what])) onClose(); };
  return (
    <Modal open title={TITLE[what]} okText={what === 'called' ? 'Save the call' : TITLE[what]} okButtonProps={{ loading: busy, 'data-saves': 'true' } as ButtonProps} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Problem error={problem} />
      <Form form={form} layout="vertical" initialValues={{ to: s.assignee?.id }} onFinish={(v) => void run(v)}>
        {what === 'snooze' && <Form.Item name="until" label="Until" rules={[{ required: true, message: 'Day is required.' }]}><DayInput /></Form.Item>}
        {what === 'assign' && <Form.Item name="to" label="Operator"><Select allowClear placeholder="Nobody" options={operators} showSearch={searchBox(operators.length)} /></Form.Item>}
        <Form.Item name="note" label="Note" extra={what === 'called' ? 'The sign comes back in 7 days if it is still there. No names of members.' : 'No names of members.'} rules={what === 'assign' ? [] : [{ required: true, whitespace: true, min: 3, message: 'Note is required.' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  );
}

function RuleForm({ rule, onClose }: { rule: Rule; onClose: () => void }) {
  const [form] = Form.useForm<{ on: boolean; limits: Record<string, number> }>(); const { save, busy, problem } = useSave(); const values = (from: 'value' | 'shipped') => Object.fromEntries(rule.limits.map((l) => [l.key, l[from]]));
  const run = async (v: { on: boolean; limits: Record<string, number> }) => { if (await save(`${ROOT}/rules/${rule.key}`, 'PUT', v, 'Limits saved')) onClose(); };
  return (
    <Modal open title={rule.title} okText="Save" okButtonProps={{ loading: busy, 'data-saves': 'true' } as ButtonProps} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <Problem error={problem} />
      <Form form={form} layout="vertical" initialValues={{ on: rule.on, limits: values('value') }} onFinish={(v) => void run(v)}>
        <Form.Item name="on" label="Show this sign" valuePropName="checked"><Switch /></Form.Item>
        {rule.limits.map((l) => <Form.Item key={l.key} name={['limits', l.key]} label={l.label} extra={`SupportSync’s suggestion: ${l.shipped}`} rules={[{ required: true, message: `${l.label} is required.` }]}><InputNumber min={l.min} max={l.max} precision={0} suffix={l.unit || undefined} className="ss-full" /></Form.Item>)}
        <Button type="link" onClick={() => form.setFieldsValue({ on: true, limits: values('shipped') })}>Use the suggestion</Button>
      </Form>
    </Modal>
  );
}
