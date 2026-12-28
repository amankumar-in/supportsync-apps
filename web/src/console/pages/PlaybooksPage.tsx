// Playbooks: what is under way, and the guides that can be started, changed and put on a schedule. Precedents: Process Street, Trainual.
import { Button, Checkbox, Drawer, Form, Input, InputNumber, Modal, Select } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { count, formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { ListViews, NewButton } from '../../ui/ListBar';
import { Facts, MoreActions, Page, Section, type Tone } from '../../ui/Page';
import { useConsole, useOperator, type ConsoleOption } from '../api';
import { ListCard, PageHead, Problem, QueryState, Status } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';

const ROOT = '/api/console/playbooks';
type For = 'agency' | 'company' | 'operator'; export interface PlaySource { label: string; url: string; confirmed: boolean }
interface PlayStep { key: string; title: string; how?: string | null; to?: string | null; auto?: string | null; day: number; proof?: string | null; source?: PlaySource | null }
interface Play { id: string; title: string; about: string; for: For; version: number; steps: PlayStep[]; every_months: number | null; next_on: string | null; owner_id: string | null; owner: string | null; shipped: boolean; changed: boolean }
export interface RunLine { id: string; title: string; agency: string | null; user_name: string | null; subject: string | null; lead: string | null; state: 'open' | 'done' | 'stopped'; started_on: string; started_by_name: string; ended_at: string | null; total: number; settled: number; late: number; next: string | null; next_due: string | null }
interface List { today: string; may: boolean; playbooks: Play[]; runs: RunLine[]; operators: ConsoleOption[]; checks: Array<{ value: string; label: string; for: For }>; agencies: ConsoleOption[] }
const FOR: Record<For, string> = { agency: 'An agency', company: 'SupportSync', operator: 'An Operator' }; const EVERY = [1, 3, 6, 12];
export const RUN_STATE: Record<RunLine['state'], [string, Tone]> = { open: ['Under way', 'info'], done: ['Finished', 'good'], stopped: ['Stopped', 'none'] };
export const Cite = ({ s }: { s: PlaySource }) => <span className="pc-play-source"><a href={s.url} target="_blank" rel="noopener noreferrer">{s.label}</a>{!s.confirmed && <Status tone="warn">Not confirmed</Status>}</span>;

export function PlaybooksPage() {
  const query = useConsole<List>(['playbooks'], ROOT); const me = useOperator().data; const edits = Boolean(me?.keys.includes('operations.manage') && !me.scopeAgencyId); const [params, setParams] = useSearchParams(); const navigate = useNavigate(); const asked = params.get('tab'); const tab = asked ?? (query.data && !query.data.runs.some((r) => r.state === 'open') ? 'guides' : 'runs');
  const go = (next: Record<string, string>) => setParams({ ...(asked ? { tab: asked } : {}), ...next }, { replace: true });
  return (
    <Page cards sheet className="lk">
      <QueryState query={query}>{(d) => { const by = (k: string) => d.playbooks.find((p) => p.id === params.get(k)); const open = by('id'); const starting = by('start'); const runs = (over: boolean) => (
        <ListCard><DataTable<RunLine> rowKey="id" pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['For', 'Steps', 'Next', 'Lead']} dataSource={d.runs.filter((r) => (r.state !== 'open') === over)} opens={{ run: (r) => navigate(`/console/playbooks/runs/${r.id}`) }} locale={{ emptyText: over ? 'None has ended' : 'Nothing is under way' }} columns={[
          { title: 'Playbook', render: (_, r) => <div className="pc-wrap"><strong>{r.title}</strong>{r.subject && <div className="pc-quiet">{r.subject}</div>}</div> }, { title: 'For', render: (_, r) => r.agency ?? r.user_name ?? 'SupportSync' }, { title: 'Steps', render: (_, r) => `${r.settled} of ${r.total}` },
          ...(over ? [{ title: 'State', render: (_: unknown, r: RunLine) => <Status tone={RUN_STATE[r.state][1]}>{RUN_STATE[r.state][0]}</Status> }, { title: 'Ended', render: (_: unknown, r: RunLine) => formatDate(r.ended_at) }]
            : [{ title: 'Next', render: (_: unknown, r: RunLine) => (r.next ? <div className="pc-wrap">{r.next}<div>{r.next_due! < d.today ? <Status tone="bad">Late since {formatDate(r.next_due)}</Status> : r.next_due === d.today ? <Status tone="warn">Today</Status> : <span className="pc-quiet">{formatDate(r.next_due)}</span>}</div></div> : <Status tone="good">Ready to finish</Status>) }]),
          { title: 'Lead', render: (_, r) => r.lead ?? 'Nobody' }, { title: 'Started', render: (_, r) => <>{formatDate(r.started_on)}<div className="pc-quiet">{r.started_by_name}</div></> },
        ]} /></ListCard>); return <>
        <PageHead title="Playbooks" actions={<>{edits && <MoreActions items={[{ key: 'new', label: 'New playbook', onClick: () => go({ new: '1' }) }]} />}{d.may && <NewButton words="Start a playbook" onClick={() => go({ start: 'choose' })} />}</>} />
        <ListViews label="Playbooks" items={[{ key: 'runs', label: 'Under way', count: d.runs.filter((r) => r.state === 'open').length }, { key: 'guides', label: 'Guides', count: d.playbooks.length }, { key: 'ended', label: 'Ended' }].map((v) => ({ ...v, on: tab === v.key, onPick: () => setParams({ tab: v.key }, { replace: true }) }))} />
        {tab !== 'guides' ? runs(tab === 'ended') : (
          <ListCard><DataTable<Play> rowKey="id" pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['For', 'Steps', 'Starts by itself']} dataSource={d.playbooks} opens={{ run: (p) => go({ id: p.id }) }} locale={{ emptyText: 'No playbooks' }} columns={[
            { title: 'Playbook', render: (_, p) => <div className="pc-wrap"><strong>{p.title}</strong><div className="pc-quiet">{p.about}</div></div> }, { title: 'For', render: (_, p) => FOR[p.for] }, { title: 'Steps', render: (_, p) => p.steps.length }, { title: 'Starts by itself', render: (_, p) => (p.every_months && p.next_on ? <>Every {count(p.every_months, 'month')}<div className="pc-quiet">Next {formatDate(p.next_on)}</div></> : 'No') }, { title: 'Version', render: (_, p) => p.version },
          ]} /></ListCard>)}
        {open && <Guide key={open.id} p={open} d={d} edits={edits} onClose={() => go({})} onStart={() => go({ start: open.id })} />}
        {params.has('start') && d.may && <Start key={params.get('start')} d={d} p={starting ?? null} agency={params.get('agency')} onClose={() => go({})} onStarted={(id) => navigate(`/console/playbooks/runs/${id}`)} />}
        {params.get('new') === '1' && edits && <Edit d={d} p={null} onClose={() => go({})} onSaved={(id) => setParams({ tab: 'guides', id }, { replace: true })} />}
      </>; }}</QueryState>
    </Page>
  );
}

function Start({ d, p, agency, onClose, onStarted }: { d: List; p: Play | null; agency: string | null; onClose: () => void; onStarted: (id: string) => void }) {
  const [form] = Form.useForm(); const { save, busy, problem } = useSave(); const id = Form.useWatch('playbook', form) as string | undefined; const one = d.playbooks.find((x) => x.id === (id ?? p?.id)); const me = useOperator().data?.user.id;
  const submit = async ({ playbook, ...v }: { playbook: string; agency_id?: string; user_id?: string; subject?: string; lead_id?: string; started_on: string }) => { const r = await save<{ id: string }>(`${ROOT}/${playbook}/start`, 'POST', v, 'Playbook started'); if (r) onStarted(r.id); };
  return (
    <Drawer open size={640} title="Start a playbook" onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Start</Button></div>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ playbook: p?.id, started_on: d.today, lead_id: d.operators.find((o) => o.value === me)?.value, agency_id: d.agencies.find((a) => a.value === agency)?.value ?? (d.agencies.length === 1 ? d.agencies[0]!.value : undefined) }} onFinish={(v) => void submit(v)}>
        <Form.Item name="playbook" label="Playbook" rules={[{ required: true, message: 'Playbook is required.' }]}><Select placeholder="Select" showSearch={searchBox(d.playbooks.length)} options={d.playbooks.map((x) => ({ value: x.id, label: x.title }))} /></Form.Item>
        {one?.for === 'agency' && <Form.Item name="agency_id" label="Agency" rules={[{ required: true, message: 'Agency is required.' }]}><Select placeholder="Select" showSearch={searchBox(d.agencies.length)} options={d.agencies} /></Form.Item>}
        {one?.for === 'operator' && <Form.Item name="user_id" label="Operator" rules={[{ required: true, message: 'Operator is required.' }]}><Select placeholder="Select" showSearch={searchBox(d.operators.length)} options={d.operators} /></Form.Item>}
        <Form.Item name="subject" label="What it is about" extra="Only if the same playbook runs twice. No member’s name."><Input maxLength={120} /></Form.Item>
        <div className="pc-two"><Form.Item name="lead_id" label="Lead"><Select placeholder="Select" showSearch={searchBox(d.operators.length)} options={d.operators} /></Form.Item><Form.Item name="started_on" label="First day" extra="Due days count from here" rules={[{ required: true, message: 'First day is required.' }]}><DayInput /></Form.Item></div>
      </Form>
    </Drawer>
  );
}

function Guide({ p, d, edits, onClose, onStart }: { p: Play; d: List; edits: boolean; onClose: () => void; onStart: () => void }) {
  const query = useConsole<{ versions: Array<{ version: number; at: string; by_name: string; steps: PlayStep[] }> }>(['playbooks', p.id, 'versions'], `${ROOT}/${p.id}/versions`); const [mode, setMode] = useState<'edit' | 'copy' | 'plan' | 'original' | 'archive' | null>(null); const { save, busy, problem, clear } = useSave(); const ask = (m: typeof mode) => { clear(); setMode(m); };
  if (mode === 'edit' || mode === 'copy') return <Edit d={d} p={p} copy={mode === 'copy'} onClose={() => setMode(null)} onSaved={() => { setMode(null); if (mode === 'copy') onClose(); }} />;
  const sure = mode === 'original' ? { title: 'Bring back the original steps?', text: 'Your steps stay in the earlier versions. What is under way does not change.', act: 'Bring back', done: 'Original steps are back' } : { title: 'Archive this playbook?', text: 'It can no longer be started. What is under way goes on.', act: 'Archive', done: 'Playbook archived' };
  return (
    <Drawer open size={640} title={p.title} onClose={onClose} extra={<>{edits && <MoreActions items={[{ key: 'copy', label: 'Make a copy', onClick: () => setMode('copy') }, ...(p.for === 'company' ? [{ key: 'plan', label: 'Change the schedule', onClick: () => ask('plan') }] : []), ...(p.changed ? [{ key: 'original', label: 'Bring back the original steps', onClick: () => ask('original') }] : []), { key: 'archive', label: 'Archive', onClick: () => ask('archive') }]}><Button onClick={() => setMode('edit')}>Edit</Button></MoreActions>}{d.may && <Button type="primary" onClick={onStart}>Start</Button>}</>}>
      <p>{p.about}</p><Facts items={[['For', FOR[p.for]], ['Version', p.version], p.for === 'company' && ['Starts by itself', p.every_months && p.next_on ? `Every ${count(p.every_months, 'month')}, next ${formatDate(p.next_on)}, led by ${p.owner ?? 'nobody'}` : 'No']]} />
      <Section title="Steps" count={p.steps.length}><ol className="pc-steps">{p.steps.map((s) => <li key={s.key}><strong>{s.title}</strong><div className="pc-quiet">{[s.day === 0 ? 'First day' : `After ${count(s.day, 'day')}`, s.auto && 'finishes by itself', s.proof && `Write down: ${s.proof}`].filter(Boolean).join(', ')}</div>{s.how && <div>{s.how}</div>}{s.source && <Cite s={s.source} />}</li>)}</ol></Section>
      <QueryState query={query}>{({ versions }) => (versions.length > 1 ? <Section title="Versions"><ul className="pc-links">{versions.map((v) => <li key={v.version}><strong>Version {v.version}</strong><div className="pc-quiet">{v.by_name}, {formatDate(v.at)}, {count(v.steps.length, 'step')}</div></li>)}</ul></Section> : null)}</QueryState>
      {mode === 'plan' && <Schedule p={p} d={d} busy={busy} problem={problem} onClose={() => setMode(null)} onSave={(v) => void save(`${ROOT}/${p.id}/schedule`, 'POST', v, 'Schedule saved').then((ok) => { if (ok) setMode(null); })} />}
      {(mode === 'original' || mode === 'archive') && <Modal open title={sure.title} onCancel={() => setMode(null)} footer={<><Button onClick={() => setMode(null)}>Cancel</Button><Button type="primary" danger={mode === 'archive'} loading={busy} onClick={() => void save(`${ROOT}/${p.id}/${mode}`, 'POST', {}, sure.done).then((ok) => { if (ok) { setMode(null); if (mode === 'archive') onClose(); } })}>{sure.act}</Button></>}><Problem error={problem} />{sure.text}</Modal>}
    </Drawer>
  );
}
function Schedule({ p, d, busy, problem, onClose, onSave }: { p: Play; d: List; busy: boolean; problem: string | null; onClose: () => void; onSave: (v: unknown) => void }) {
  const [form] = Form.useForm(); const every = (Form.useWatch('every_months', form) as number | undefined) ?? p.every_months ?? 0; const choices = [...new Set([...EVERY, ...(p.every_months ? [p.every_months] : [])])].sort((a, b) => a - b);
  return (
    <Modal open title="Schedule" onCancel={onClose} footer={<><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save schedule</Button></>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ every_months: p.every_months ?? 0, next_on: p.next_on, owner_id: d.operators.find((o) => o.value === p.owner_id)?.value }} onFinish={(v: { every_months: number; next_on?: string; owner_id?: string }) => onSave({ every_months: v.every_months || null, next_on: v.every_months ? v.next_on : null, owner_id: v.owner_id ?? null })}>
        <Form.Item name="every_months" label="Starts by itself"><Select options={[{ value: 0, label: 'No' }, ...choices.map((n) => ({ value: n, label: n === 1 ? 'Every month' : n === 12 ? 'Every year' : `Every ${n} months` }))]} /></Form.Item>
        {every > 0 && <Form.Item name="next_on" label="Next start" rules={[{ required: true, message: 'Next start is required.' }]}><DayInput /></Form.Item>}
        <Form.Item name="owner_id" label="Lead"><Select allowClear placeholder="Nobody" options={d.operators} showSearch={searchBox(d.operators.length)} /></Form.Item>
      </Form>
    </Modal>
  );
}

type StepValues = Omit<PlayStep, 'key' | 'source'> & { key?: string; source_label?: string; source_url?: string; source_confirmed?: boolean };
interface PlayValues { title: string; about: string; for: For; steps: StepValues[] }
function Edit({ d, p, copy, onClose, onSaved }: { d: List; p: Play | null; copy?: boolean; onClose: () => void; onSaved: (id: string) => void }) {
  const [form] = Form.useForm<PlayValues>(); const { save, busy, problem } = useSave(); const about = Form.useWatch('for', form) ?? p?.for ?? 'agency'; const checks = d.checks.filter((c) => c.for === about); const old = p && !copy ? p : null;
  const submit = async (v: PlayValues) => {
    const steps = v.steps.map(({ source_label, source_url, source_confirmed, ...s }) => ({ ...s, source: source_url ? { label: source_label || source_url, url: source_url, confirmed: Boolean(source_confirmed) } : null }));
    const r = await save<{ id: string }>(old ? `${ROOT}/${old.id}` : ROOT, old ? 'PUT' : 'POST', { ...v, for: old?.for ?? v.for, steps, ...(old ? { version: old.version } : {}) }, 'Playbook saved'); if (r) onSaved(r.id);
  };
  return (
    <Drawer open size={960} title={old ? 'Edit playbook' : 'New playbook'} onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save playbook</Button></div>}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" requiredMark={false} scrollToFirstError initialValues={{ title: p ? (copy ? `${p.title}, copy` : p.title) : '', about: p?.about ?? '', for: p?.for ?? 'agency', steps: p ? p.steps.map(({ source, ...s }) => ({ ...s, ...(copy ? { key: undefined } : {}), auto: s.auto ?? undefined, source_label: source?.label, source_url: source?.url, source_confirmed: source?.confirmed })) : [{ day: 0 }] }} onFinish={(v) => void submit(v)}>
        <Form.Item name="title" label="Title" rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="about" label="About" rules={[{ required: true, whitespace: true, message: 'About is required.' }]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="for" label="For"><Choose disabled={Boolean(old)} options={(Object.keys(FOR) as For[]).map((value) => ({ value, label: FOR[value] }))} /></Form.Item>
        <Section title="Steps"><Form.List name="steps">{(fields, { add, remove, move }) => <>
          <ol className="pc-play-edit">{fields.map(({ key, name }, i) => <li key={key}>
            <div className="pc-link-row"><strong>Step {i + 1}</strong><span className="pc-play-moves"><Button type="text" size="small" icon={<Icon name="up" />} disabled={i === 0} aria-label={`Move step ${i + 1} up`} onClick={() => move(i, i - 1)} /><Button type="text" size="small" icon={<Icon name="down" />} disabled={i === fields.length - 1} aria-label={`Move step ${i + 1} down`} onClick={() => move(i, i + 1)} /><Button type="text" size="small" icon={<Icon name="close" />} disabled={fields.length === 1} aria-label={`Remove step ${i + 1}`} onClick={() => remove(name)} /></span></div>
            <Form.Item name={[name, 'key']} hidden><Input /></Form.Item>
            <Form.Item name={[name, 'title']} label="What is done" rules={[{ required: true, whitespace: true, message: 'Step is required.' }]}><Input maxLength={160} /></Form.Item>
            <Form.Item name={[name, 'how']} label="How"><Input.TextArea autoSize={{ minRows: 1, maxRows: 5 }} maxLength={500} /></Form.Item>
            <div className="pc-two"><Form.Item name={[name, 'day']} label="Due, days after the start" rules={[{ required: true, message: 'Day is required.' }]}><InputNumber min={0} max={400} precision={0} className="ss-full" /></Form.Item><Form.Item name={[name, 'to']} label="Page where it is done"><Input maxLength={300} placeholder="/console/health" /></Form.Item>
              <Form.Item name={[name, 'auto']} label="Finishes by itself when"><Select allowClear placeholder="By hand" options={checks} showSearch={searchBox(checks.length)} /></Form.Item><Form.Item name={[name, 'proof']} label="What has to be written down"><Input maxLength={200} /></Form.Item>
              {/* A rule that was confirmed is confirmed for that page; another page has to be looked at again. */}
              <Form.Item name={[name, 'source_label']} label="Rule"><Input maxLength={120} /></Form.Item><Form.Item name={[name, 'source_url']} label="Page where the rule is written"><Input type="url" maxLength={500} placeholder="https://" onChange={() => form.setFieldValue(['steps', name, 'source_confirmed'], false)} /></Form.Item></div>
            <Form.Item noStyle shouldUpdate>{() => (form.getFieldValue(['steps', name, 'source_url']) ? <Form.Item name={[name, 'source_confirmed']} valuePropName="checked"><Checkbox>Confirmed that this rule applies here</Checkbox></Form.Item> : null)}</Form.Item>
          </li>)}</ol><Button icon={<Icon name="plus" />} onClick={() => add({ day: (form.getFieldValue('steps') as StepValues[]).at(-1)?.day ?? 0 })}>Add step</Button></>}</Form.List></Section>
      </Form>
    </Drawer>
  );
}
