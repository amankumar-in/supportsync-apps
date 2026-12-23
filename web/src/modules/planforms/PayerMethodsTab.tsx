// How work goes to one health plan, and the blanks of a plan whose forms are worked by hand. Precedent: Availity's payer list, which
// names for each payer what it takes electronically.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Form, Input, Modal, Select, Space, Upload } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Facts, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText, fetchBytes, saveBytes, uploadFile } from '../documents/api';
import type { BlankForm, Method } from './hand';

const WAY = { electronic: ['Electronic', 'good'], waiting: ['Electronic, not connected', 'warn'], by_hand: ['By hand', 'info'], none: ['Not chosen', 'none'] } as const;
const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
export function PayerMethodsTab({ payer }: { payer: RecordRow }) {
  const { can, picklist } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const may = can('payer.edit'); const mayRoute = can('payer_contract.edit'); const [editing, setEditing] = useState<Method | null>(null); const [adding, setAdding] = useState<BlankForm | 'new' | null>(null); const [old, setOld] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const [file, setFile] = useState<File | null>(null); const [form] = Form.useForm();
  const m = useQuery({ queryKey: ['payer-methods', payer.id], queryFn: () => act<{ methods: Method[] }>('get_payer_methods', { payer_id: payer.id }) }); const b = useQuery({ queryKey: ['payer-blanks', payer.id, old], enabled: can('plan_form.view'), queryFn: () => act<{ blanks: BlankForm[]; kinds: Record<string, string> }>('list_plan_blank_forms', { payer_id: payer.id, with_old: old }) });
  const again = () => Promise.all([client.invalidateQueries({ queryKey: ['payer-methods', payer.id] }), client.invalidateQueries({ queryKey: ['payer-blanks', payer.id] }), client.invalidateQueries({ queryKey: ['record'] })]); const kinds = Object.entries(b.data?.kinds ?? {}).map(([value, label]) => ({ value, label }));
  const close = () => { setAdding(null); setEditing(null); setProblem(null); setFile(null); form.resetFields(); };
  const run = async (work: () => Promise<unknown>, done: string) => { setBusy(true); setProblem(null); try { const r = await work(); await again(); close(); const note = (r as { _pending?: string } | null)?._pending; void (note ? message.info(note, 8) : message.success(done)); } catch (e) { setProblem(errorText(e)); if (!adding && !editing) void message.error(errorText(e)); } finally { setBusy(false); } };
  const download = async (x: BlankForm) => { try { const f = await fetchBytes(`/api/plan-forms/own-blanks/${x.id}/file`); saveBytes(f.data, f.type, f.name); } catch (e) { void message.error(errorText(e)); } }; const text = (k: string) => (payer[k] ? String(payer[k]) : null);
  return (
    <>
      <Section title="How work goes to this plan">
        <DataTable<Method> cards={['Method', 'Open with the plan']} rowKey="key" size="middle" pagination={false} loading={m.isLoading} opens={{ to: (x) => x.path }} dataSource={m.data?.methods ?? []} columns={[
          { title: 'Work', render: (_, x) => <strong>{x.label}</strong> }, { title: 'Method', render: (_, x) => <><Status tone={WAY[x.way][1]}>{WAY[x.way][0]}</Status>{x.detail && <div>{x.detail}</div>}</> }, { title: 'Open with the plan', align: 'right', render: (_, x) => formatNumber(x.open || null) },
          ...(may || mayRoute ? [{ title: '', key: 'do', width: 90, render: (_: unknown, x: Method) => ((x.transaction ? mayRoute : x.field && may) ? <Button size="small" onClick={() => { form.setFieldsValue({ value: (x.transaction ? x.value : payer[x.field!]) ?? undefined }); setEditing(x); }}>Change</Button> : null) }] : []),
        ]} />
      </Section>
      <Section title="The plan’s times for forms"><Facts items={[['Receipt', text('form_ack_days') ? `${text('form_ack_days')} days` : 'Not set'], ['Answer', text('form_answer_days') ? `${text('form_answer_days')} days` : 'Not set'], ['Source', text('form_days_ref') ?? 'Not confirmed']]} /></Section>
      {can('plan_form.view') && <Section title="Blank forms" extra={<Space wrap><Button size="small" type="text" onClick={() => setOld(!old)}>{old ? 'Hide earlier editions' : 'Show earlier editions'}</Button>{may && <Button size="small" icon={<Icon name="plus" />} onClick={() => { form.resetFields(); setAdding('new'); }}>Add blank form</Button>}</Space>}>
        <DataTable<BlankForm> cards={['Edition', 'Type', 'Last checked']} rowKey="id" size="middle" pagination={false} loading={b.isLoading} opens={{ run: (x) => void download(x) }} dataSource={b.data?.blanks ?? []} locale={{ emptyText: 'No blank forms' }} columns={[
          { title: 'Form', render: (_, x) => <><strong>{x.title}</strong>{x.number && <div>{x.number}</div>}</> }, { title: 'Type', render: (_, x) => b.data?.kinds[x.kind] ?? x.kind }, { title: 'Edition', render: (_, x) => <>{x.edition}{x.retired_at && <div><Status tone="none">Earlier edition</Status></div>}</> }, { title: 'Source', render: (_, x) => (/^https?:/.test(x.source) ? <a href={x.source} target="_blank" rel="noreferrer">{new URL(x.source).host}</a> : x.source) }, { title: 'Last checked', render: (_, x) => (x.checked_on ? <>{formatDate(x.checked_on)}<div>{x.checked_by_name}</div></> : null) },
          ...(may ? [{ title: '', key: 'do', width: 48, render: (_: unknown, x: BlankForm) => (x.retired_at ? null : <Dropdown trigger={['click']} menu={{ items: [{ key: 'new', label: 'Add new edition', onClick: () => { form.resetFields(); form.setFieldsValue({ title: x.title, kind: x.kind, number: x.number, source: x.source, language: x.language }); setAdding(x); } }, { key: 'ok', label: 'Still the current edition', onClick: () => void run(() => act('confirm_blank_form_current', { blank_id: x.id }), 'Checked today') }, { key: 'off', label: 'Stop using', danger: true, onClick: () => void run(() => act('retire_blank_form', { blank_id: x.id }), 'No longer used for new forms') }] }}><Button size="small" type="text" icon={<Icon name="more" label={`Actions for ${x.title}`} />} /></Dropdown>) }] : []),
        ]} />
      </Section>}
      <Modal open={editing !== null} title={editing?.label} okText="Save" confirmLoading={busy} onCancel={close} onOk={() => form.submit()} destroyOnHidden>
        {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}{editing && editing.open > 0 && <Alert type="info" showIcon className="ss-gap-bottom" title={`${editing.open} already on the way`} description="They keep the way they went and are finished there. The change is for the next ones." />}
        <Form form={form} layout="vertical" preserve={false} onFinish={(x: { value?: string }) => void run(() => editing!.transaction ? act('set_payer_method', { payer_id: payer.id, transaction: editing!.transaction, route_type: x.value }) : api(`/api/o/payer/${payer.id}`, { method: 'PATCH', json: { [editing!.field!]: x.value ?? null } }), 'Saved')}><Form.Item name="value" label="Method" rules={editing?.transaction ? [{ required: true, message: 'Method is required.' }] : []}><Select allowClear={!editing?.transaction} options={editing?.choices ?? (picklist(editing?.field === 'form_route' ? 'plan_form_route' : editing?.field ?? '')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item></Form>
      </Modal>
      <Modal open={adding !== null} title={adding === 'new' ? 'Add blank form' : `New edition of ${adding?.title ?? ''}`} okText="Add" confirmLoading={busy} onCancel={close} onOk={() => form.submit()} destroyOnHidden>
        {problem && <Alert type="error" showIcon className="ss-gap-bottom" title={problem} />}
        <Form form={form} layout="vertical" onFinish={(x: Record<string, string>) => { if (!file) { setProblem('Blank PDF is required.'); return; } void run(() => uploadFile('/api/plan-forms/own-blanks', file, { payer_id: payer.id, title: x.title ?? '', kind: x.kind ?? '', number: x.number ?? '', edition: x.edition ?? '', language: x.language ?? '', source: x.source ?? '', ...(adding && adding !== 'new' ? { replaces: adding.id } : {}) }, () => undefined).done, 'Blank form added'); }}>
          <Form.Item label="Blank PDF" required><Upload accept=".pdf" maxCount={1} showUploadList={false} beforeUpload={(f) => { setFile(f); return false; }}><Button icon={<Icon name="upload" />}>{file?.name ?? 'Select file'}</Button></Upload></Form.Item>
          <Form.Item name="title" label="Form name" rules={need('Form name')}><Input maxLength={200} /></Form.Item><Form.Item name="kind" label="Type" rules={[{ required: true, message: 'Type is required.' }]}><Select options={kinds} /></Form.Item><Form.Item name="edition" label="Edition" rules={need('Edition')}><Input maxLength={80} placeholder="Date or version printed on the form" /></Form.Item><Form.Item name="number" label="Form number"><Input maxLength={80} /></Form.Item><Form.Item name="source" label="Where it came from" rules={need('Where it came from')}><Input maxLength={500} placeholder="https://" /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
