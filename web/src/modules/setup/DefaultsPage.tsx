// The agency's defaults on one page: the value now, the value SupportSync ships and the way back to it; and how record numbers look. Precedent: Google Workspace Admin, "Inherited" and "Overridden".
import { useQuery } from '@tanstack/react-query';
import { Button, Form, Input, InputNumber, Modal, Select, Skeleton, Switch } from 'antd';
import { useState } from 'react';
import { PartTabs } from '../../platform/Views';
import { Link, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import '../../styles/setup.css';
import { Head, MoreActions, Notice, Page, Section, Status } from '../../ui/Page';
import { useSaved } from './home/saved';

type Value = string | number | boolean | null;
interface Default { key: string; group: string; label: string; help: string; type: 'number' | 'choice' | 'switch'; options?: Array<{ value: Value; label: string }>; min?: number; max?: number; suffix?: string; empty?: string; to: string; value: Value; changed: boolean; value_words: string; shipped_words: string; can_edit: boolean }
interface Numbers { object: string; label: string; prefix: string; digits: number; next: number; example: string; shipped: { prefix: string; digits: number }; changed: boolean }
interface Answer { defaults: Default[]; numbers: Numbers[]; can_number: boolean }
const said = (e: unknown) => (e instanceof Error ? e.message : 'Could not save.');

export function DefaultsPage() {
  const [params, setParams] = useSearchParams(); const q = useQuery({ queryKey: ['agency-defaults'], queryFn: () => act<Answer>('list_agency_defaults') }); const { refresh } = useMeta(); const saved = useSaved(); const [problem, setProblem] = useState<{ key: string; text: string } | null>(null); const [busy, setBusy] = useState<string | null>(null); const [number, setNumber] = useState<Numbers | null>(null); const d = q.data;
  const save = async (x: Default, input: { value?: Value; shipped?: boolean }) => { setBusy(x.key); setProblem(null); try { await act('save_agency_default', { key: x.key, ...input }); await Promise.all([q.refetch(), refresh()]); saved(`${x.label} saved`); } catch (e) { setProblem({ key: x.key, text: said(e) }); await q.refetch(); } finally { setBusy(null); } };
  return <Page cards parts>
    <Head title="Agency defaults" tab="Agency defaults" actions={<MoreActions items={[]}><Link to="/setup/history?kind=setting"><Button>History</Button></Link></MoreActions>} />
    <Notice of={[q.error && { tone: 'bad', title: q.error.message, action: <Button onClick={() => void q.refetch()}>Try again</Button> }]} />
    {!d ? !q.error && <Skeleton active /> : <PartTabs activeKey={params.get('tab') ?? 'defaults'} onChange={(t) => setParams(t === 'defaults' ? {} : { tab: t }, { replace: true })} items={[
      { key: 'defaults', label: 'Defaults', children: [...new Set(d.defaults.map((x) => x.group))].map((g) => <Section key={g} title={g}><ul className="st-defaults">{d.defaults.filter((x) => x.group === g).map((x) => <li key={x.key}>
        <div><label htmlFor={`df-${x.key}`}>{x.label}</label><small>{x.help}</small>{problem?.key === x.key && <small className="st-wrong" role="alert">{problem.text}</small>}</div>
        <div className="st-value"><Editor key={`${x.key}${String(x.value)}`} x={x} busy={busy === x.key} save={(value) => void save(x, { value })} /></div>
        <div className="st-origin">{x.changed ? <><Status tone="info">Changed</Status>{x.can_edit && <Button type="link" size="small" disabled={busy === x.key} onClick={() => void save(x, { shipped: true })} aria-label={`Reset ${x.label} to ${x.shipped_words}`}>Reset to {x.shipped_words}</Button>}</> : null}</div>
      </li>)}</ul></Section>) },
      { key: 'numbers', label: 'Record numbers', children: <DataTable<Numbers> className="pg-rows" rowKey="object" pagination={false} dataSource={d.numbers} opens={d.can_number ? { run: setNumber } : null} cards={['Next number']} columns={[{ title: 'Record', key: 'label', render: (_, r) => <strong>{r.label}</strong> }, { title: 'Next number', dataIndex: 'example' }, { title: 'Version', key: 'c', render: (_, r) => r.changed ? <Status tone="info">Changed</Status> : <span className="l-quiet">Shipped</span> }]} /> },
    ]} />}
    {number && <NumberDialog n={number} onClose={() => setNumber(null)} onSaved={async () => { setNumber(null); await q.refetch(); saved('Numbering saved'); }} />}
  </Page>;
}
/** A choice and a switch are saved as they are picked; a number when it is left or Enter is pressed. */
function Editor({ x, busy, save }: { x: Default; busy: boolean; save: (v: Value) => void }) {
  const [n, setN] = useState<number | null>(x.value as number | null); const id = `df-${x.key}`; const off = !x.can_edit || busy;
  if (x.type === 'switch') return <Switch id={id} checked={x.value === true} disabled={off} onChange={save} />;
  if (x.type === 'choice') return <Select id={id} className="ss-full" value={x.value as string} disabled={off} options={x.options as Array<{ value: string; label: string }>} onChange={(v) => save(v)} />;
  const done = () => { if (n !== x.value) save(n); }; return <span className="ss-contents" data-saves-itself><InputNumber id={id} className="ss-full" value={n} min={x.min} max={x.max} precision={0} disabled={off} suffix={x.suffix} placeholder={x.empty} onChange={(v) => setN(v)} onBlur={done} onPressEnter={(e) => (e.target as HTMLInputElement).blur()} /></span>;
}
function NumberDialog({ n, onClose, onSaved }: { n: Numbers; onClose: () => void; onSaved: () => Promise<unknown> }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const v = { ...n, ...(Form.useWatch([], form) ?? {}) } as Numbers;
  const save = async (x: { prefix: string; digits: number; next: number }) => { setBusy(true); setProblem(null); try { await act('save_record_numbers', { object: n.object, ...x }); await onSaved(); } catch (e) { const f = e instanceof ApiError ? e.fields : []; if (f.length) form.setFields(f.map((y) => ({ name: y.path as never, errors: [y.message] }))); else setProblem(said(e)); } finally { setBusy(false); } };
  return <Modal open title={`${n.label} numbers`} okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    <Form form={form} layout="vertical" initialValues={n} onFinish={(x) => void save(x)}>
      <Form.Item name="prefix" label="Letters in front" rules={[{ required: true, message: 'Letters in front are required.' }]}><Input maxLength={6} /></Form.Item>
      <Form.Item name="digits" label="Number of digits" rules={[{ required: true, message: 'Number of digits is required.' }]}><InputNumber min={4} max={10} precision={0} className="ss-full" /></Form.Item>
      <Form.Item name="next" label="Next number" extra="It can only go up. Records on file keep their numbers." rules={[{ required: true, message: 'Next number is required.' }]}><InputNumber min={n.next} max={999_999_999} precision={0} className="ss-full" /></Form.Item>
      <p>The next one is <strong>{`${String(v.prefix ?? '').toUpperCase()}-${String(v.next ?? '').padStart(v.digits ?? 6, '0')}`}</strong></p>
    </Form>
    {n.changed && <Button type="link" className="st-link" onClick={() => form.setFieldsValue(n.shipped)}>Use the shipped format</Button>}
  </Modal>;
}
