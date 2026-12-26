// Add or change one immunization. What is asked follows who gave it: here (everything the state registry needs), elsewhere,
// declined, or due. Precedent: the vaccine administration form of Office Practicum and athenaOne.
import { useOpened } from '../../lib/opened';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, AutoComplete, Button, Drawer, Form, Input, InputNumber, Segmented, Select, Typography } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput, UserInput } from '../../platform/FieldInput';
import { act } from '../cards/data';
import '../../styles/immunizations.css';

const DATES = ['given_on', 'expires_on', 'vis_given_on', 'next_due'];
export function ImmunizationDrawer({ member, record, onClose, onSaved }: { member: RecordRow; record?: RecordRow; onClose: () => void; onSaved: () => void }) {
  const { picklist, meta, can } = useMeta(); const { message, modal } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [q, setQ] = useState(''); const asOpened = useOpened(record);
  const status = (Form.useWatch('status', form) as string | undefined) ?? String(record?.status ?? 'given'); const vaccines = useQuery({ queryKey: ['vaccines', q], queryFn: () => act<{ vaccines: Array<{ cvx: string; name: string; group: string }> }>('find_vaccines', q ? { q } : {}) });
  const opts = (k: string) => (picklist(k)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })); const need = (label: string) => [{ required: true, message: `${label} is required.` }]; const readOnly = Boolean(record && !can('immunization.edit'));
  const initial = record ? { ...record, ...Object.fromEntries(DATES.map((d) => [d, record[d] ? String(record[d]).slice(0, 10) : undefined])) } : { status: 'given', given_on: agencyToday(), given_by: meta.user.id, amount_unit: 'mL', source: 'other', site_id: member.site_id ?? undefined };
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    const values: Record<string, unknown> = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === undefined || x === '' ? null : x])); if (!record || record.status !== v.status) values.source = v.status === 'given' ? 'other' : v.source ?? 'member';
    try { await api(`/api/o/immunization${record ? `/${record.id}` : ''}`, { method: record ? 'PATCH' : 'POST', json: record ? asOpened(values) : { member_id: member.id, ...values } }); void client.invalidateQueries({ queryKey: ['immunization-registry'] }); onSaved(); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Not saved.'); setBusy(false); }
  };
  const remove = () => modal.confirm({ title: `Delete ${String(record!.vaccine)}?`, content: 'A vaccine already reported is also removed from the state registry.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/o/immunization/${record!.id}`, { method: 'DELETE' }); void client.invalidateQueries({ queryKey: ['immunization-registry'] }); onSaved(); } });
  const here = status === 'given';
  return (
    <Drawer open title={record ? 'Immunization' : 'Add immunization'} onClose={onClose} size={620} className="ss-form-drawer" destroyOnHidden footer={<div className="l-flex l-between">{record && can('immunization.delete') ? <Button danger type="text" onClick={remove}>Delete</Button> : <span />}<span><Button onClick={onClose}>Cancel</Button> {!readOnly && <Button type="primary" loading={busy} onClick={() => void save()}>{record ? 'Save' : 'Add immunization'}</Button>}</span></div>}>
      <Form form={form} layout="vertical" initialValues={initial} disabled={readOnly}>
        <Form.Item name="status" required label="Status"><Segmented block options={[{ value: 'given', label: 'Given here' }, { value: 'reported', label: 'Given elsewhere' }, { value: 'declined', label: 'Declined' }, { value: 'due', label: 'Due' }]} /></Form.Item>
        <div className="ir-two"><Form.Item name="vaccine" label="Vaccine" rules={need('Vaccine')}><AutoComplete showSearch={{ onSearch: setQ }} options={(vaccines.data?.vaccines ?? []).map((x) => ({ value: x.name, label: <span>{x.name} <Typography.Text type="secondary">{x.cvx}</Typography.Text></span>, cvx: x.cvx }))} onSelect={(_, o) => form.setFieldsValue({ cvx_code: (o as unknown as { cvx: string }).cvx })} /></Form.Item><Form.Item name="cvx_code" label="CVX code" rules={[{ pattern: /^\d{2,3}$/, message: 'A CVX code has two or three digits.' }]}><Input maxLength={3} /></Form.Item></div>
        {status !== 'due' && <div className="ir-two"><Form.Item name="given_on" label={status === 'declined' ? 'Date declined' : 'Date given'} rules={here ? need('Date given') : []}><DateInput /></Form.Item><Form.Item name="dose_number" label="Dose number"><Input maxLength={10} /></Form.Item></div>}
        {here && <>
          <div className="ir-two"><Form.Item name="given_by" label="Given by" rules={need('Given by')}><UserInput /></Form.Item><Form.Item name="ordered_by" label="Ordered by"><UserInput /></Form.Item></div>
          <div className="ir-two"><Form.Item name="lot_number" label="Lot number" rules={need('Lot number')}><Input maxLength={30} /></Form.Item><Form.Item name="expires_on" label="Expiration date"><DateInput /></Form.Item></div>
          <div className="ir-two"><Form.Item name="maker_code" label="Manufacturer code (MVX)" rules={need('Manufacturer code')}><Input maxLength={5} placeholder="SKB" /></Form.Item><Form.Item name="ndc_code" label="NDC"><Input maxLength={14} /></Form.Item></div>
          <div className="ir-two"><Form.Item label="Dose amount"><div className="ir-amount"><Form.Item name="amount" noStyle><InputNumber min={0} step={0.1} aria-label="Dose amount" /></Form.Item><Form.Item name="amount_unit" noStyle><Select options={opts('vaccine_unit')} aria-label="Dose unit" /></Form.Item></div></Form.Item><Form.Item name="site_id" label="Site"><LookupInput object="site" /></Form.Item></div>
          <div className="ir-two"><Form.Item name="route" label="Route"><Select allowClear options={opts('vaccine_route')} /></Form.Item><Form.Item name="body_site" label="Body site"><Select allowClear options={opts('vaccine_body_site')} /></Form.Item></div>
          <div className="ir-two"><Form.Item name="eligibility" label="Vaccine eligibility"><Select allowClear options={opts('vaccine_eligibility')} /></Form.Item><Form.Item name="vis_given_on" label="Information statement given"><DateInput /></Form.Item></div>
        </>}
        {status === 'reported' && <div className="ir-two"><Form.Item name="administered_by" label="Given by"><Input maxLength={160} /></Form.Item><Form.Item name="source" required label="Source of information"><Select options={opts('med_source')} /></Form.Item></div>}
        {status === 'declined' && <div className="ir-two"><Form.Item name="declined_by" label="Declined by" rules={need('Declined by')}><Select options={opts('vaccine_declined_by')} /></Form.Item><Form.Item name="decline_reason" label="Reason"><Input maxLength={200} /></Form.Item></div>}
        <div className="ir-two"><Form.Item name="next_due" label="Next dose due"><DateInput /></Form.Item></div>
        <Form.Item name="notes" label="Comments"><Input.TextArea rows={2} maxLength={2000} /></Form.Item>
      </Form>
    </Drawer>
  );
}
