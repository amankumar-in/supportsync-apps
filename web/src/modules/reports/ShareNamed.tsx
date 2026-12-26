// Asking to share a report with the names of members in it. The server asks the sharing rules for each member and leaves out whoever may not be shared, so this form asks
// only what the disclosure log needs. Precedent: the release of information request of a records department.
import { App, Button, Drawer, Form, Input, Select } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { LookupInput, PicklistInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { PERIODS, type SavedReport } from './api';

export const RECIPIENTS = [{ value: 'plan', label: 'Health plan' }, { value: 'funder', label: 'Funder' }, { value: 'county', label: 'County' }, { value: 'state', label: 'State agency' }, { value: 'provider', label: 'Provider or partner' }, { value: 'board', label: 'Board' }, { value: 'public', label: 'Public' }];
const NAMED = RECIPIENTS.filter((r) => !['board', 'public'].includes(r.value));
const BASES = ['treatment_payment_operations', 'release_of_information', 'required_by_law'];
const PURPOSES = ['care_coordination', 'treatment', 'payment', 'operations', 'legal', 'other'];
// Substance use treatment records and services a minor consented to leave one member at a time.
const KINDS = ['general_medical', 'health_insurance', 'mental_health', 'sud_other', 'housing', 'idd', 'hiv', 'genetic', 'criminal_legal', 'reproductive_health', 'gender_affirming_care'];
interface Values { recipient: string; organizationId?: string; recipientType: string; state?: string; disclosure: string; purpose: string; basis: string; basisDetail?: string; categories: string[]; date?: string }

export function ShareNamed({ report, open, onClose }: { report: SavedReport; open: boolean; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const basis = Form.useWatch('basis', form); const dated = Boolean(report.dashboardFields.date);
  const ask = async (v: Values) => {
    setBusy(true);
    try {
      const made = await api<{ id: string }>(`/api/reports/${report.id}/release-requests`, { json: { recipient: v.recipient, recipientType: v.recipientType, organizationId: v.organizationId ?? null, state: v.state ?? null, purpose: v.purpose, date: v.date ?? null, names: { basis: v.basis, basisDetail: v.basisDetail ?? null, categories: v.categories, purpose: v.disclosure } } });
      void message.success('Sent to the privacy officer'); await client.invalidateQueries({ queryKey: ['reports'] }); onClose(); navigate(`/reports/releases/${made.id}`);
    } catch (error) {
      const fields = error instanceof ApiError ? error.fields ?? [] : []; const known = fields.filter((f) => ['state', 'categories', 'basis', 'basisDetail', 'recipient', 'purpose'].includes(f.path)); if (known.length) form.setFields(known.map((f) => ({ name: f.path as keyof Values, errors: [f.message] }))); else void message.error((error as Error).message);
    } finally { setBusy(false); }
  };
  return (
    <Drawer open={open} size={640} className="ss-form-drawer" title="Share with names" onClose={onClose} destroyOnHidden footer={<div className="rp-foot l-mid l-flex l-g8"><span /><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Send to privacy officer</Button></div>}>
      <Form<Values> form={form} layout="vertical" initialValues={{ date: dated ? 'last_month' : undefined, basis: 'treatment_payment_operations', disclosure: 'care_coordination', state: 'CA' }} onFinish={(v) => void ask(v)}>
        <Form.Item name="recipient" label="Recipient" rules={[{ required: true, min: 2, whitespace: true, message: 'Recipient is required.' }]}><Input maxLength={300} placeholder="Organization and person" /></Form.Item>
        <Form.Item name="organizationId" label="Recipient organization"><LookupInput object="organization" /></Form.Item>
        <Form.Item name="recipientType" label="Recipient type" rules={[{ required: true, message: 'Recipient type is required.' }]}><Select options={NAMED} /></Form.Item>
        <Form.Item name="state" label="Recipient state"><PicklistInput picklist="us_state" /></Form.Item>
        <Form.Item name="disclosure" label="Disclosure purpose" rules={[{ required: true, message: 'Disclosure purpose is required.' }]}><PicklistInput picklist="disclosure_purpose" among={PURPOSES} /></Form.Item>
        <Form.Item name="purpose" label="What it is for" rules={[{ required: true, min: 5, whitespace: true, message: 'What it is for is required.' }]}><Input.TextArea rows={2} maxLength={2000} /></Form.Item>
        <Form.Item name="basis" label="Legal basis" rules={[{ required: true, message: 'Legal basis is required.' }]}><PicklistInput picklist="disclosure_basis" among={BASES} /></Form.Item>
        {basis === 'required_by_law' && <Form.Item name="basisDetail" label="Law, order or contract" rules={[{ required: true, whitespace: true, message: 'Law, order or contract is required.' }]}><Input maxLength={500} /></Form.Item>}
        <Form.Item name="categories" label="Information in the report" rules={[{ required: true, message: 'Information in the report is required.' }]}><PicklistInput picklist="disclosure_category" multiple among={KINDS} /></Form.Item>
        {dated && <Form.Item name="date" label="Period" rules={[{ required: true, message: 'Period is required.' }]}><Select showSearch={searchBox(PERIODS.length)} options={PERIODS} /></Form.Item>}
      </Form>
    </Drawer>
  );
}
