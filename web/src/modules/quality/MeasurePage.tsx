// One quality measure: its rate, then the members with a gap, met and not counted, with what closes a gap. Precedent: a care gap
// list of a population health product (Azara DRVS, Epic Healthy Planet): the figures, the list to work, then how it is counted.
import { DownOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { LeftOut } from '../../platform/LeftOut';
import { ApiError } from '../../lib/api';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { States } from '../../platform/Views';
import { Head, MoreActions, Nothing, Page, Section, Sums } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { DateInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import { LoadError } from '../clinical/shared';
import { saveBytes } from '../documents/api';
import { AddToGroup } from '../members/GroupsPage';
import '../../styles/quality.css';
import { useMeasure, type Close, type Facts, type Line, type Standing } from './data';
import { ScopeBar, useScope } from './Filters';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Not saved.');
const cell = (v: string) => { const s = /^[=+\-@\t\r]/.test(v) ? `'${v}` : v; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export function MeasurePage() {
  const { key = '' } = useParams(); const [params, setParams] = useSearchParams(); const [scope, set, search] = useScope(); const { can } = useMeta(); const phone = useSize() === 'phone';
  const { data, error, refetch } = useMeasure(key, scope); const [picked, setPicked] = useState<string[]>([]); const [grouping, setGrouping] = useState(false); const [closing, setClosing] = useState<{ line: Line; way: Close } | null>(null); const [seeing, setSeeing] = useState<Line | null>(null);
  if (error) return <LoadError page error={error} onRetry={() => void refetch()} />;
  if (!data) return <Page cards><Skeleton active /></Page>;
  const m = data.measure; const tab = (['gap', 'met', 'other'].includes(params.get('tab') ?? '') ? params.get('tab') : 'gap') as 'gap' | 'met' | 'other'; const is = (l: Line, t: string) => (t === 'other' ? ['exception', 'excluded'].includes(l.standing) : l.standing === t);
  const lines = data.lines.map((l, i) => ({ ...l, row: `${l.member_id}:${l.note_id ?? l.on ?? ''}:${i}` })); const shown = lines.filter((l) => is(l, tab)); const n = (t: string) => lines.filter((l) => is(l, t)).length;
  const ids = [...new Set(shown.filter((l) => picked.includes(l.row)).map((l) => l.member_id))];
  const WORD: Record<Standing, string> = { met: 'Met', gap: 'Gap', exception: 'Exception', excluded: 'Excluded' };
  const csv = () => saveBytes(new TextEncoder().encode(`\uFEFF${[['Member', 'Number', 'Date of birth', 'Care manager', 'Result', 'Detail', 'Date'], ...lines.map((l) => [l.name, l.number, l.dob ?? '', l.care_manager ?? '', WORD[l.standing], l.detail, l.on ?? ''])].map((r) => r.map(cell).join(',')).join('\r\n')}`).buffer as ArrayBuffer, 'text/csv', `${key}-${scope.year}.csv`);
  const rate = (r: number | null) => (r === null ? '—' : `${r}%`);
  return (
    <Page cards parts>
      <Head title={m.name} tab={m.name} back={{ to: `/reports?view=quality&${search.slice(1)}`, label: 'Quality measures' }} about={phone ? undefined : m.about} actions={!can('data.export') ? null : phone ? <MoreActions items={[{ key: 'csv', label: 'Export CSV', onClick: csv }]} /> : <Button onClick={csv}>Export CSV</Button>} />
      <ScopeBar scope={scope} set={set} />
      <LeftOut />
      <Sums of={[['Rate', rate(data.rate), 'main'], data.target !== null && ['Target', `${m.higher ? '' : 'up to '}${data.target}%`], ...data.parts.map((p): [string, string] => [p.label, rate(p.rate)]), ['Counted', data.met + data.gap]]} />
      <States value={tab} go={(k) => { setPicked([]); const next = new URLSearchParams(params); next.set('tab', k); setParams(next, { replace: true }); }} keeps options={[{ value: 'gap', label: 'Gaps', count: n('gap') }, { value: 'met', label: 'Met', count: n('met') }, { value: 'other', label: 'Not counted', count: n('other') }]} />
      <section className="pg-sheet pg-rows">
      {picked.length > 0 && <div className="ss-bulk-bar" role="region" aria-label="Actions for selected members"><strong>{picked.length} selected</strong><Button size="small" onClick={() => setGrouping(true)}>Add to group</Button></div>}
      {!shown.length ? <Nothing title={tab === 'gap' ? 'No gaps' : 'No members'} /> :
      <DataTable<(typeof lines)[number]> cards={['Result', 'Care manager']} rowKey="row" dataSource={shown} opens={{ to: (l) => (l.note_id ? `/notes/${l.note_id}` : `/o/member/${l.member_id}`) }} rowSelection={{ selectedRowKeys: picked, onChange: (k) => setPicked(k as string[]), preserveSelectedRowKeys: true }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} columns={[
        { title: 'Member', render: (_, l) => <strong>{l.name}</strong> }, { title: 'Number', dataIndex: 'number' }, { title: 'Date of birth', render: (_, l) => formatDate(l.dob) }, { title: 'Care manager', dataIndex: 'care_manager' }, { title: 'Result', dataIndex: 'detail' }, { title: m.unit === 'stays' ? 'Discharged' : 'Date', render: (_, l) => formatDate(l.on) },
        ...(data.can_record && m.closes.length ? [{ title: '', key: 'a', align: 'right' as const, render: (_: unknown, l: (typeof lines)[number]) => <Dropdown trigger={['click']} menu={{ items: [...m.closes.map((c) => ({ key: c.kind, label: c.label, onClick: () => setClosing({ line: l, way: c }) })), { type: 'divider' as const }, { key: 'see', label: 'Entries', onClick: () => setSeeing(l) }] }}><Button data-saves size="small">Record <DownOutlined /></Button></Dropdown> }] : []),
      ]} />}
      </section>
      <Section title="How it is calculated">{phone && <p>{m.about}</p>}<How m={m} /></Section>
      {grouping && <AddToGroup ids={ids} onClose={(done) => { setGrouping(false); if (done) setPicked([]); }} />}
      {closing && <RecordDialog measure={m} {...closing} onClose={() => setClosing(null)} />}
      {seeing && <EntriesDialog measure={m} line={seeing} onClose={() => setSeeing(null)} />}
    </Page>
  );
}
function How({ m }: { m: Facts }) {
  return <dl className="qm-def"><dt>Eligible population</dt><dd>{m.denominator}</dd><dt>{m.higher ? 'Numerator criteria' : 'Counts in the rate when'}</dt><dd>{m.numerator}</dd><dt>Left out</dt><dd>{m.exclusions}</dd><dt>Limitations</dt><dd>{m.limits}</dd>{m.source && <><dt>Source</dt><dd><a href={m.source} target="_blank" rel="noreferrer">{m.id}{m.version}, eCQI Resource Center</a></dd></>}</dl>;
}
export function RecordDialog({ measure, line, way, onClose }: { measure: Pick<Facts, 'key' | 'name' | 'unit'>; line: { member_id: string; name?: string; on?: string | null }; way: Close; onClose: () => void }) {
  const [form] = Form.useForm(); const { message } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false);
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); try { await act('record_quality_entry', { measure: measure.key, member_id: line.member_id, kind: way.kind, day: v.day, reason: v.reason, ...(v.details ? { details: v.details } : {}) }); void message.success('Saved'); void client.invalidateQueries({ queryKey: ['quality'] }); onClose(); } catch (e) { void message.error(errorText(e)); setBusy(false); } };
  return (
    <Modal open title={way.label} okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={460} destroyOnHidden>
      {line.name && <p><strong>{line.name}</strong><br />{measure.name}</p>}
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ day: measure.unit === 'visits' ? line.on ?? agencyToday() : agencyToday() }}>
        <Form.Item name="reason" label={way.kind === 'follow_up' ? 'What was done' : 'Reason'} rules={[{ required: true, message: `${way.kind === 'follow_up' ? 'What was done' : 'Reason'} is required.` }]}><Select options={way.reasons.map((r) => ({ value: r, label: r }))} /></Form.Item>
        <Form.Item name="day" label="Date" rules={[{ required: true, message: 'Date is required.' }]}><DateInput /></Form.Item><Form.Item name="details" label="Details"><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
      </Form>
    </Modal>
  );
}
interface Entry { id: string; kind: string; day: string; reason: string; details: string | null; author: string | null }
function EntriesDialog({ measure, line, onClose }: { measure: Facts; line: Line; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const { data, isLoading } = useQuery({ queryKey: ['quality', 'entries', measure.key, line.member_id], queryFn: () => act<{ entries: Entry[] }>('list_quality_entries', { measure: measure.key, member_id: line.member_id }) });
  const remove = async (id: string) => { try { await act('remove_quality_entry', { entry_id: id }); void client.invalidateQueries({ queryKey: ['quality'] }); } catch (e) { void message.error(errorText(e)); } };
  return <Modal open title={`Entries for ${line.name}`} footer={null} onCancel={onClose} width={620}><DataTable<Entry> size="small" rowKey="id" loading={isLoading} opens={null} dataSource={data?.entries ?? []} pagination={false} locale={{ emptyText: 'No entries' }} columns={[{ title: 'Date', render: (_, e) => formatDate(e.day) }, { title: 'Entry', render: (_, e) => <><strong>{e.reason}</strong>{e.details && <div>{e.details}</div>}</> }, { title: 'Recorded by', dataIndex: 'author' }, { title: '', key: 'x', render: (_, e) => <Button size="small" type="text" danger onClick={() => void remove(e.id)}>Remove</Button> }]} /></Modal>;
}
