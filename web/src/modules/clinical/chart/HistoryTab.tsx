// Surgical, family and social history on a member's chart. Precedent: the Epic History activity.
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { DateInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { Section, Status } from '../../../ui/Page';
import { errorText, type ChartView } from '../api';
import { EmptyPart } from './HealthEntry';

type Kind = 'procedure' | 'family' | 'social';
const TITLE: Record<Kind, string> = { procedure: 'Surgeries and procedures', family: 'Family history', social: 'Social history' };
const ADD: Record<Kind, string> = { procedure: 'Add procedure', family: 'Add family history', social: 'Add social history' };

export function HistoryTab({ kind, none, rows, memberId, onChanged }: { kind: Kind; none: ChartView['none']; rows: RecordRow[]; memberId: string; onChanged: () => void }) {
  const { can, option } = useMeta();
  const [editing, setEditing] = useState<{ kind: Kind; record?: RecordRow } | null>(null);
  const word = (list: string, v: unknown) => (v ? option(list, v)?.label ?? String(v) : '');
  const when = (r: RecordRow) => (r.happened_on ? formatDate(r.happened_on) : String(r.happened_text ?? ''));
  const name = (r: RecordRow) => <><b>{String(r.name)}</b>{Boolean(r.sensitive) && <Status tone="none">Restricted</Status>}</>;
  const columns: Record<Kind, Array<{ title: string; key: string; render: (_: unknown, r: RecordRow) => React.ReactNode }>> = {
    procedure: [{ title: 'Procedure', key: 'n', render: (_, r) => name(r) }, { title: 'Date', key: 'd', render: (_, r) => when(r) }, { title: 'Done by', key: 'p', render: (_, r) => [r.provider, r.facility].filter(Boolean).join(', ') }, { title: 'Comments', key: 'c', render: (_, r) => String(r.detail ?? '') }],
    family: [{ title: 'Condition', key: 'n', render: (_, r) => name(r) }, { title: 'Relative', key: 'r', render: (_, r) => word('family_relationship', r.relationship) }, { title: 'Age at onset', key: 'a', render: (_, r) => (r.age_at_onset == null ? '' : String(r.age_at_onset)) }, { title: 'Relative status', key: 's', render: (_, r) => (r.deceased === true ? 'Deceased' : r.deceased === false ? 'Living' : '') }, { title: 'Comments', key: 'c', render: (_, r) => String(r.detail ?? '') }],
    social: [{ title: 'Topic', key: 'n', render: (_, r) => name(r) }, { title: 'Status', key: 's', render: (_, r) => word('social_history_status', r.status) }, { title: 'Details', key: 'c', render: (_, r) => String(r.detail ?? '') }, { title: 'As of', key: 'd', render: (_, r) => formatDate(r.happened_on ?? r.updated_at) }],
  };
  const dialog = editing && <HistoryDialog {...editing} memberId={memberId} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />;
  if (!rows.length) return <><EmptyPart part={kind} name={TITLE[kind]} none={none} memberId={memberId} may={can('health_history.create')} onChanged={onChanged} add={can('health_history.create') ? [{ key: 'add', label: ADD[kind], onClick: () => setEditing({ kind }) }] : []} />{dialog}</>;
  return (
    <Section title={TITLE[kind]} extra={can('health_history.create') && <Button type="text" icon={<Icon name="plus" />} onClick={() => setEditing({ kind })}>{ADD[kind]}</Button>}>
      <DataTable<RecordRow> rowKey="id" dataSource={rows} pagination={false} opens={can('health_history.edit') ? { run: (r) => setEditing({ kind, record: r }) } : null} columns={columns[kind]} />
      {dialog}
    </Section>
  );
}

function HistoryDialog({ kind, record, memberId, onClose, onSaved }: { kind: Kind; record?: RecordRow; memberId: string; onClose: () => void; onSaved: () => void }) {
  const { picklist, can } = useMeta(); const { message, modal } = App.useApp();
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false);
  const opts = (k: string) => (picklist(k)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const initial = record ? { ...record, happened_on: record.happened_on ? String(record.happened_on).slice(0, 10) : undefined, deceased: record.deceased === true ? 'yes' : record.deceased === false ? 'no' : undefined } : {};
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return;
    setBusy(true);
    const values = { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === undefined || x === '' ? null : x])), ...(kind === 'family' ? { deceased: v.deceased === 'yes' ? true : v.deceased === 'no' ? false : null } : {}), ...(kind === 'social' ? { name: opts('social_history_topic').find((o) => o.value === v.topic)?.label ?? v.topic } : {}), sensitive: v.sensitive === true };
    try { await api(`/api/o/health_history${record ? `/${record.id}` : ''}`, { method: record ? 'PATCH' : 'POST', json: record ? values : { member_id: memberId, kind, ...values } }); onSaved(); }
    catch (e) { void message.error(errorText(e)); setBusy(false); }
  };
  const remove = () => modal.confirm({ title: `Delete ${String(record?._name || 'this entry')}?`, content: 'It leaves the health history. An administrator can restore it.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/o/health_history/${record!.id}`, { method: 'DELETE' }); onSaved(); } });
  const required = (label: string) => [{ required: true, message: `${label} is required.` }];
  return (
    <Modal open title={record ? TITLE[kind] : ADD[kind]} okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={560} destroyOnHidden
      footer={(_, { OkBtn, CancelBtn }) => <div className="cl-dialog-foot">{record && can('health_history.delete') ? <Button danger type="text" onClick={remove}>Delete</Button> : <span />}<span><CancelBtn /> <OkBtn /></span></div>}>
      <Form form={form} layout="vertical" initialValues={initial}>
        {kind === 'procedure' && <>
          <Form.Item name="name" label="Procedure" rules={required('Procedure')}><Input maxLength={200} autoFocus /></Form.Item>
          <div className="cl-two"><Form.Item name="happened_on" label="Date"><DateInput /></Form.Item><Form.Item name="happened_text" label="Approximate date (text)"><Input maxLength={60} placeholder="Summer 2015" /></Form.Item></div>
          <div className="cl-two"><Form.Item name="provider" label="Surgeon or provider"><Input maxLength={120} /></Form.Item><Form.Item name="facility" label="Facility"><Input maxLength={160} /></Form.Item></div>
        </>}
        {kind === 'family' && <>
          <Form.Item name="name" label="Condition" rules={required('Condition')}><Input maxLength={200} autoFocus /></Form.Item>
          <div className="cl-two"><Form.Item name="relationship" label="Relative" rules={required('Relative')}><Select showSearch={{ optionFilterProp: 'label' }} options={opts('family_relationship')} /></Form.Item><Form.Item name="age_at_onset" label="Age at onset"><InputNumber min={0} max={120} precision={0} className="ss-full" /></Form.Item></div>
          <Form.Item name="deceased" label="Relative status"><Select allowClear options={[{ value: 'no', label: 'Living' }, { value: 'yes', label: 'Deceased' }]} /></Form.Item>
        </>}
        {kind === 'social' && <div className="cl-two"><Form.Item name="topic" label="Topic" rules={required('Topic')}><Select options={opts('social_history_topic')} /></Form.Item><Form.Item name="status" label="Status"><Select allowClear options={opts('social_history_status')} /></Form.Item></div>}
        <Form.Item name="detail" label={kind === 'social' ? 'Details' : 'Comments'}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
        {kind === 'social' && <Form.Item name="happened_on" label="As of"><DateInput /></Form.Item>}
        <div className="cl-two"><Form.Item name="source" label="Source"><Select allowClear options={opts('med_source')} /></Form.Item></div>
        <Form.Item name="sensitive" valuePropName="checked"><Checkbox>Restricted</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}
