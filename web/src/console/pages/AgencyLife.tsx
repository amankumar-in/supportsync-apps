// One agency's setup and its closing. Precedents: Salesforce packages and Google Workspace's end of a
// subscription, where the last export comes before the account goes.
import { Alert, Button, Card, Collapse, Form, Input, Modal, Select, Space, Steps, Switch, Typography } from 'antd';
import { useState } from 'react';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { useConsole } from '../api';
import { Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';
import { InstallDialog, InstallTable, type Install } from './PacksPage';
import { Facts, Fold, Section, Status as Tag } from '../../ui/Page';

interface Copies { copy_of: { id: string; name: string } | null; kind: string; nightly: boolean }
interface Setup { sections: Array<{ key: string; label: string; count: number }>; installs: Install[]; not_copied: Array<[string, string]> }
const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];

export function SetupTab({ id, name, agencies }: { id: string; name: string; agencies: Array<{ id: string; name: string; status: string }> }) {
  const base = `/api/console/agencies/${id}`; const copies = useConsole<Copies>(['agency', id, 'copies'], `${base}/copies`); const setup = useConsole<Setup>(['agency', id, 'setup'], `${base}/setup`); const { save, busy, problem, clear } = useSave(); const [open, setOpen] = useState<'to' | null>(null); const [install, setInstall] = useState<{ pack: { id: string; name: string }; version: number; to: string } | null>(null); const [form] = Form.useForm();
  const start = (x: typeof open) => { clear(); form.resetFields(); setOpen(x); };
  const send = async (to: string) => { const r = await save<{ pack: { id: string; name: string }; version: number }>('/api/console/packs/export', 'POST', { agencyId: id, sections: (setup.data?.sections ?? []).filter((s) => s.count).map((s) => s.key), name: `Setup of ${name}` }, ''); if (r) { setOpen(null); setInstall({ pack: r.pack, version: r.version, to }); } };
  return (
    <QueryState query={copies}>{(c) => <>
      {!open && <Problem error={problem} />}
      <Section title="Setup" extra={<Button size="small" type="primary" disabled={!setup.data?.sections.some((s) => s.count)} onClick={() => start('to')}>Copy to another agency</Button>}>
        {c.copy_of && <Typography.Paragraph>Test copy of <a href={`/console/agencies/${c.copy_of.id}`}>{c.copy_of.name}</a></Typography.Paragraph>}<QueryState query={setup}>{(s) => <Has sections={s.sections} />}</QueryState>{setup.data && <Collapse size="small" className="ss-gap-top" items={[{ key: 'n', label: 'Not copied', children: setup.data.not_copied.map(([what, why]) => <div key={what}><strong>{what}</strong>: {why}</div>) }]} />}
        {['demo', 'trial', 'practice'].includes(c.kind) && <div className="ss-gap-top"><Space><Switch size="small" loading={busy} checked={c.nightly} onChange={(on) => void save(`${base}/nightly-reset`, 'PUT', { on }, on ? 'Nightly reset on' : 'Nightly reset off')} aria-label="Reset fictional records every night" />Reset fictional records every night</Space></div>}
      </Section>
      <Section title="Installed packs"><InstallTable rows={setup.data?.installs ?? []} /></Section>
      <Modal open={open === 'to'} title="Copy setup to another agency" okText="Compare" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setOpen(null)} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" onFinish={(v) => void send((v as { to: string }).to)}><Form.Item name="to" label="Agency" rules={need('Agency')}><Select showSearch={{ optionFilterProp: 'label' }} options={agencies.filter((a) => a.id !== id && a.status === 'active').map((a) => ({ value: a.id, label: a.name }))} /></Form.Item></Form></Modal>
      {install && <InstallDialog pack={install.pack} version={install.version} agencies={[]} only={install.to} onClose={() => setInstall(null)} />}
    </>}</QueryState>
  );
}

interface Closing { id: string; reason: string; reference: string | null; last_day: string; state: 'open' | 'closed' | 'stopped'; started_at: string; started_by_name: string; read_only_at: string | null; export_at: string | null; export_to: string | null; export_by_name: string | null; keep_text: string | null; keep_until: string | null; keep_reference: string | null; keep_at: string | null; keep_by_name: string | null; cut: Array<{ what: string; n: number }> | null; cut_at: string | null; cut_by_name: string | null; ended_at: string | null; ended_by_name: string | null; stop_reason: string | null }
interface Data { current: Closing | null; history: Closing[]; open: Array<{ module: string; open: Array<{ label: string; n: number; duty: boolean }> }>; exports: Array<{ id: string; requested_name: string | null; finished_at: string }>; blocks: string[] }
type Ask = 'start' | 'date' | 'stop' | 'export' | 'keep' | 'cut' | 'finish';
/** What the agency has. What it does not have is one quiet line. */
function Has({ sections }: { sections: Setup['sections'] }) {
  const some = sections.filter((x) => x.count); const none = sections.filter((x) => !x.count);
  return <>{some.length > 0 ? <Facts items={some.map((x) => [x.label, formatNumber(x.count)] as [string, string])} /> : <Typography.Paragraph>Standard setup only</Typography.Paragraph>}{some.length > 0 && none.length > 0 && <Fold title={`None of ${none.length} other kinds`} summary={none.map((x) => x.label).join(', ')}>{none.map((x) => <div key={x.key}>{x.label}</div>)}</Fold>}</>;
}

export function ClosingTab({ id, name, status }: { id: string; name: string; status: string }) {
  const base = `/api/console/agencies/${id}/closing`; const query = useConsole<Data>(['agency', id, 'closing'], base); const { save, busy, problem, clear } = useSave(); const [ask, setAsk] = useState<Ask | null>(null); const [form] = Form.useForm(); const open = (x: Ask) => { clear(); form.resetFields(); setAsk(x); };
  const CALL: Record<Ask, [string, string, string]> = { start: ['', 'POST', 'Closing started'], date: ['/date', 'PUT', 'Last day changed'], stop: ['/stop', 'POST', 'Closing stopped'], export: ['/export', 'POST', 'Export confirmed'], keep: ['/keeping', 'POST', 'Instruction recorded'], cut: ['/cut', 'POST', 'Connections cut'], finish: ['/finish', 'POST', 'Agency closed'] }; const TITLE: Record<Ask, [string, string]> = { start: ['Close agency', 'Start closing'], date: ['Change last day', 'Save'], stop: ['Stop closing', 'Stop closing'], export: ['Final export', 'Confirm'], keep: ['Keeping records', 'Save'], cut: ['Cut connections', 'Cut connections'], finish: [`Close ${name}`, 'Close agency'] };
  const submit = async (v: Record<string, unknown>) => { const [path, method, done] = CALL[ask!]; if (await save(base + path, method, Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' || x === undefined ? null : x])), done)) setAsk(null); };
  const reason = <Form.Item name="reason" label="Reason" rules={need('Reason')}><Input maxLength={1000} /></Form.Item>; const last = <Form.Item name="last_day" label="Last day" rules={[{ required: true, message: 'Last day is required.' }]}><DayInput /></Form.Item>;
  return (
    <QueryState query={query}>{(d) => { const c = d.current; const past = Boolean(c?.read_only_at); const step = (title: string, done: boolean, can: boolean, body: React.ReactNode, action?: React.ReactNode) => ({ title, status: (done ? 'finish' : can ? 'process' : 'wait') as 'finish' | 'process' | 'wait', content: <div className="ss-gap-bottom">{body}{action && <div className="ss-gap-top">{action}</div>}</div> }); return <>
      {!ask && <Problem error={problem} />}
      {!c && status !== 'closed' && <Card size="small" className="ss-gap-bottom" title="Agency is open" extra={<Button size="small" danger onClick={() => open('start')}>Close agency</Button>} />}{status === 'closed' && <Alert type="info" showIcon className="ss-gap-bottom" title="This agency is closed" />}
      {c && <Section title={`Closing, last day ${formatDate(c.last_day)}`} extra={<Space>{!past && <Button size="small" onClick={() => open('date')}>Change last day</Button>}<Button size="small" onClick={() => open('stop')}>Stop closing</Button></Space>}>
        <Typography.Paragraph>{c.reason}{c.reference && `, ${c.reference}`}. Started by {c.started_by_name}, {formatDateTime(c.started_at)}.</Typography.Paragraph>
        <Steps orientation="vertical" size="small" items={[
          step('Open work', !d.open.length, true, d.open.length ? d.open.map((m) => <div key={m.module}><strong>{m.module}</strong>: {m.open.map((o) => `${o.label} (${formatNumber(o.n)})`).join(', ')}</div>) : 'None'),
          step('Last working day', past, !past, past ? `Read-only since ${formatDateTime(c.read_only_at)}` : formatDate(c.last_day)),
          step('Final export', Boolean(c.export_at), true, c.export_at ? `Confirmed by ${c.export_to}, recorded by ${c.export_by_name}, ${formatDateTime(c.export_at)}` : d.exports.length ? `Finished ${formatDateTime(d.exports[0]!.finished_at)}` : 'No finished full export yet. The agency makes it under Admin, Data export.', !c.export_at && d.exports.length > 0 && <Button size="small" onClick={() => open('export')}>Confirm export</Button>),
          step('Keeping records', Boolean(c.keep_at), true, c.keep_at ? <>{c.keep_text}{c.keep_until && `, until ${formatDate(c.keep_until)}`}. Reference {c.keep_reference}, {c.keep_by_name}, {formatDateTime(c.keep_at)}</> : 'Not recorded', !c.keep_at && <Button size="small" onClick={() => open('keep')}>Record instruction</Button>),
          step('Connections', Boolean(c.cut_at), past, c.cut_at ? `${c.cut?.filter((x) => x.n).map((x) => `${x.what} (${x.n})`).join(', ') || 'None were open'}. ${c.cut_by_name}, ${formatDateTime(c.cut_at)}` : 'Apps, calendars, payer connections, invitations and sharing codes', !c.cut_at && past && <Button size="small" onClick={() => open('cut')}>Cut connections</Button>),
          step('Close', false, !d.blocks.length, d.blocks.length ? d.blocks.map((b) => <div key={b}>{b}</div>) : 'Nobody can sign in afterwards. No record is deleted.', <Button size="small" danger disabled={d.blocks.length > 0} onClick={() => open('finish')}>Close agency</Button>),
        ]} />
      </Section>}
      {d.history.length > 0 && <Section title="Earlier closings"><DataTable<Closing> rowKey="id" size="small" pagination={false} opens={null} dataSource={d.history} scroll={{ x: 'max-content' }} columns={[{ title: 'Last day', render: (_, x) => <strong>{formatDate(x.last_day)}</strong> }, { title: 'Result', render: (_, x) => <Tag tone="none">{x.state === 'closed' ? 'Closed' : 'Stopped'}</Tag> }, { title: 'Reason', render: (_, x) => x.stop_reason ?? x.reason }, { title: 'By', render: (_, x) => `${x.ended_by_name}, ${formatDateTime(x.ended_at)}` }, { title: 'Keeping records', render: (_, x) => [x.keep_text, x.keep_reference].filter(Boolean).join(', ') }]} /></Section>}
      <Modal open={ask !== null} title={ask ? TITLE[ask][0] : ''} okText={ask ? TITLE[ask][1] : ''} okButtonProps={{ danger: ask === 'start' || ask === 'cut' || ask === 'finish' }} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAsk(null)} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" onFinish={(v) => void submit(v)}>
        {ask === 'start' && <>{last}{reason}<Form.Item name="reference" label="Reference of the notice"><Input maxLength={200} /></Form.Item><Typography.Text type="secondary">The agency’s administrators are told now. After the last day, records can be read and exported.</Typography.Text></>}{ask === 'date' && <>{last}{reason}</>}{ask === 'stop' && reason}
        {ask === 'export' && <><Form.Item name="export_id" label="Export" rules={[{ required: true, message: 'Export is required.' }]}><Select options={d.exports.map((x) => ({ value: x.id, label: `${formatDateTime(x.finished_at)}, ${x.requested_name ?? ''}` }))} /></Form.Item><Form.Item name="to" label="Who at the agency confirmed they have it" rules={need('Name')}><Input maxLength={200} /></Form.Item></>}
        {ask === 'keep' && <><Form.Item name="text" label="Instruction" rules={need('Instruction')}><Input.TextArea rows={3} maxLength={2000} /></Form.Item><Form.Item name="until" label="Keep until"><DayInput /></Form.Item><Form.Item name="reference" label="Reference of the written instruction" rules={need('Reference')}><Input maxLength={200} /></Form.Item></>}
        {ask === 'cut' && <Typography.Paragraph>Apps, calendars, payer connections, open invitations and sharing codes stop working. This cannot be undone.</Typography.Paragraph>}{ask === 'finish' && <><Typography.Paragraph>Nobody can sign in to {name} afterwards. No record is deleted.</Typography.Paragraph><Form.Item name="name" label={`Type ${name}`} rules={need('Name')}><Input autoComplete="off" /></Form.Item></>}
      </Form></Modal>
    </>; }}</QueryState>
  );
}
