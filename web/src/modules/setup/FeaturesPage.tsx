// Features the agency can turn on and off, everywhere or in single programs and sites, and what decides whether each can be used, in the fixed order.
// Precedents: Salesforce feature settings; Epic turns a workflow on by department; LaunchDarkly names the rule that gave the answer.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Form, Input, Radio, Select, Skeleton, Space, Switch } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { count } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import '../../styles/setup.css';
import { Icon } from '../../ui/Icon';
import { Head, MoreActions, Notice, Page, Section, Status, type Tone } from '../../ui/Page';
import { useSaved } from './home/saved';

interface State { on: boolean; programs_off: string[]; sites_off: string[] }
interface Feature { key: string; name: string; about: string; kind: 'switch' | 'page' | 'sending'; by: Array<'program' | 'site'>; state: State | null; changed: boolean; to: string | null; on: boolean; message: string | null; checks: Array<{ step: string; ok: boolean; words: string }> }
interface Answer { features: Feature[]; programs: Array<{ id: string; name: string }>; sites: Array<{ id: string; name: string }>; can_edit: boolean }
const STEP: Record<string, string> = { off_switch: 'Emergency off switch', package: 'Your package', agreement: 'Agreement or license', go_live: 'Go-live with the health plan', role: 'Your role', agency: 'Your agency’s switch' };
/** What a step says when it stands in nobody's way. */
const PASSED: Record<string, string> = { off_switch: 'Not switched off by SupportSync', package: 'In your package', agreement: 'Agreement or license on file', go_live: 'Live with the health plan', role: 'Your role may use it', agency: 'Turned on by your agency' };
const GROUPS: Array<[Feature['kind'], string]> = [['switch', 'Turned on and off here'], ['page', 'With settings of their own'], ['sending', 'Sent to health plans and registries']];
const word = (f: Feature): [string, Tone] => { const some = (f.state?.programs_off.length ?? 0) + (f.state?.sites_off.length ?? 0); return !f.on ? ['Off', 'none'] : some ? ['On, not everywhere', 'info'] : ['On', 'good']; };

export function FeaturesPage() {
  const q = useQuery({ queryKey: ['features'], queryFn: () => act<Answer>('list_features') }); const [picked, setPicked] = useState<string | null>(null); const d = q.data; const open = d?.features.find((f) => f.key === picked); const names = new Map([...(d?.programs ?? []), ...(d?.sites ?? [])].map((x) => [x.id, x.name]));
  const why = (f: Feature) => { const off = [...(f.state?.programs_off ?? []), ...(f.state?.sites_off ?? [])]; return !f.on ? f.message : off.length ? `Off in ${off.length > 2 ? `${names.get(off[0]!) ?? 'a program'} and ${off.length - 1} more` : off.map((x) => names.get(x) ?? 'a deleted program').join(' and ')}` : ''; };
  const { modal } = App.useApp(); const { refresh } = useMeta(); const saved = useSaved();
  const turn = (f: Feature, on: boolean) => {
    const set = async () => { await act('set_feature', { feature: f.key, on, programs_off: on ? f.state?.programs_off ?? [] : [], sites_off: on ? f.state?.sites_off ?? [] : [], note: null }); await Promise.all([refresh(), q.refetch()]); saved(`${f.name} saved`); };
    const failed = (e: unknown) => void modal.error({ title: e instanceof Error ? e.message : 'Could not save.' });
    if (on) void set().catch(failed); else modal.confirm({ title: `Turn off ${f.name.toLowerCase()} for the whole agency?`, content: 'Nobody can start a new one. Records on file stay and can be opened.', okText: 'Turn off', onOk: () => set().catch(failed) });
  };
  return <Page cards parts>
    <Head title="Features" tab="Features" actions={<MoreActions items={[]}><Link to="/setup/history?kind=feature"><Button>History</Button></Link></MoreActions>} />
    <Notice of={[q.error && { tone: 'bad', title: q.error.message, action: <Button onClick={() => void q.refetch()}>Try again</Button> }]} />
    {!d ? !q.error && <Skeleton active /> : GROUPS.map(([kind, title]) => <Section key={kind} title={title}>
      <DataTable<Feature> className="pg-rows" rowKey="key" pagination={false} dataSource={d.features.filter((f) => f.kind === kind)} opens={{ run: (f) => setPicked(f.key) }} cards={['Use', 'Status', 'Why']} columns={[
        { title: 'Feature', key: 'name', render: (_, f) => <><strong>{f.name}</strong><div className="st-about">{f.about}</div></> }, ...(kind === 'switch' && d.can_edit ? [] : [{ title: 'Status', key: 'on', width: 180, render: (_: unknown, f: Feature) => { const [t, tone] = word(f); return <Status tone={tone}>{t}</Status>; } }]), ...(d.features.some((f) => f.kind === kind && why(f)) ? [{ title: 'Why', key: 'why', render: (_: unknown, f: Feature) => why(f) }] : []),
        ...(kind === 'switch' && d.can_edit ? [{ title: 'Use', key: 'use', className: 'ls-right', width: 90, render: (_: unknown, f: Feature) => <Switch aria-label={`Use ${f.name}`} checked={f.state?.on ?? true} onChange={(on) => turn(f, on)} /> }] : []),
      ]} />
    </Section>)}
    {open && d && <Panel key={open.key} f={open} d={d} onClose={() => setPicked(null)} onSaved={async () => { setPicked(null); await q.refetch(); }} />}
  </Page>;
}

function Panel({ f, d, onClose, onSaved }: { f: Feature; d: Answer; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const { refresh } = useMeta(); const { modal } = App.useApp(); const saved = useSaved(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const s = f.state ?? { on: true, programs_off: [], sites_off: [] }; const where = Form.useWatch('where', form) as string | undefined; const edit = f.kind === 'switch' && d.can_edit;
  const save = async (v: { where: string; programs_off?: string[]; sites_off?: string[]; note?: string }) => {
    setBusy(true); setProblem(null);
    try { await act('set_feature', { feature: f.key, on: v.where !== 'off', programs_off: v.where === 'some' ? v.programs_off ?? [] : [], sites_off: v.where === 'some' ? v.sites_off ?? [] : [], note: v.note || null }); await Promise.all([refresh(), onSaved()]); saved(`${f.name} saved`); } catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  const submit = (v: Parameters<typeof save>[0]) => { if (v.where === 'some' && !v.programs_off?.length && !v.sites_off?.length) { setProblem(`Choose at least one ${f.by.join(' or ')}.`); return; } if (v.where === 'off' && s.on) modal.confirm({ title: `Turn off ${f.name.toLowerCase()} for the whole agency?`, content: 'Nobody can start a new one. Records on file stay and can be opened.', okText: 'Turn off', onOk: () => save(v) }); else void save(v); };
  return <Drawer open size={560} className="ss-form-drawer" title={f.name} onClose={onClose} footer={<Space className="l-end ss-full"><Button onClick={onClose}>{edit ? 'Cancel' : 'Close'}</Button>{edit && <Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button>}{f.to && <Link to={f.to}><Button type="primary">{f.kind === 'sending' ? 'Open go-live' : 'Open settings'}</Button></Link>}</Space>}>
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    {f.kind === 'switch' && <Form form={form} layout="vertical" disabled={!d.can_edit} initialValues={{ where: !s.on ? 'off' : s.programs_off.length + s.sites_off.length ? 'some' : 'on', programs_off: s.programs_off, sites_off: s.sites_off }} onFinish={submit}>
      <Form.Item name="where" label="Available"><Radio.Group className="l-grid l-g8" options={[{ value: 'on', label: 'Everywhere' }, ...(f.by.length ? [{ value: 'some', label: `Not in some ${f.by.map((b) => `${b}s`).join(' or ')}` }] : []), { value: 'off', label: 'Off' }]} /></Form.Item>
      {where === 'some' && f.by.includes('program') && <Form.Item name="programs_off" label="Off in these programs"><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={d.programs.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>}
      {where === 'some' && f.by.includes('site') && <Form.Item name="sites_off" label="Off at these sites"><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={d.sites.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>}
      <Form.Item name="note" label="Note for the setup history"><Input maxLength={300} /></Form.Item>
    </Form>}
    <Section title="What decides"><ol className="st-checks" aria-label={count(f.checks.length, 'check')}>{f.checks.map((c) => <li key={c.step} className={c.ok ? undefined : 'is-no'}><Icon name={c.ok ? 'check' : 'close'} label={c.ok ? 'Yes' : 'No'} /><span>{(c.ok ? PASSED[c.step] : STEP[c.step]) ?? c.step}{!c.ok && <small>{c.words}</small>}</span></li>)}</ol></Section>
  </Drawer>;
}
