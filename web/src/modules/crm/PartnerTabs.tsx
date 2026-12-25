// The tabs of an organization: its people, what it refers, its questions to us, and the organizations above and below it.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { formatDate, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useInvalidateRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { LookupInput } from '../../platform/FieldInput';
import { recordPath } from '../../platform/FieldValue';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { RecordForm } from '../../platform/RecordForm';
import { Icon } from '../../ui/Icon';
import { Facts, Nothing, Section } from '../../ui/Page';
import { Relationships } from './Relationships';

const nameOf = (r: RecordRow) => String(r._name ?? '');
function Related({ of, field, object, title }: { of: RecordRow; field: string; object: string; title: string }) {
  const { can, object: known } = useMeta(); if (!known(object) || !can(`${object}.view`)) return null;
  return <Section title={title} className="crm-tab"><ObjectListPage object={object} embedded fixedFilters={[{ field, op: 'eq', value: of.id }]} defaults={{ [field]: of.id }} defaultLabels={{ [field]: nameOf(of) }} /></Section>;
}

export const PartnerPeople = ({ record }: { record: RecordRow }) => <><Related of={record} object="contact" field="organization_id" title="Contacts" /><Relationships object="organization" id={record.id} /></>;

interface Volume { exact: boolean; quarters: Array<{ start: string; band: string; count?: number }>; band: string; count?: number; last_referral: string | null; accepted_rate?: number | null; days_to_enrollment?: number | null }
const monthOf = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const quarter = (start: string) => `Q${Math.floor((Number(start.slice(5, 7)) - 1) / 3) + 1} ${start.slice(0, 4)}`;

export function ReferralVolume({ record, of = 'organization' }: { record: RecordRow; of?: 'organization' | 'contact' }) {
  const { option } = useMeta(); const q = useQuery({ queryKey: ['partner-volume', record.id], queryFn: () => act<Volume>('get_partner_volume', of === 'contact' ? { contact_id: record.id } : { organization_id: record.id }) }); const v = q.data;
  const words = (x: { band: string; count?: number }) => (x.count === undefined ? option('referral_volume', x.band)?.label ?? x.band : formatNumber(x.count));
  return (
    <Section title="Referral volume" className="crm-tab">
      {q.isLoading ? <Skeleton active paragraph={{ rows: 3 }} /> : !v ? <Nothing title="Referral volume could not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : v.band === 'none' ? <Nothing title="No referrals in the last 12 months" /> : (
        <>
          <Facts items={[
            ['Last 12 months', words(v)], v.last_referral && ['Last referral', v.exact ? formatDate(v.last_referral) : monthOf(v.last_referral)],
            typeof v.accepted_rate === 'number' && ['Accepted', `${v.accepted_rate}%`], typeof v.days_to_enrollment === 'number' && ['Time to enrollment', v.days_to_enrollment === 1 ? '1 day' : `${v.days_to_enrollment} days`],
          ]} />
          <DataTable rowKey="start" size="small" pagination={false} opens={null} dataSource={[...v.quarters].reverse()} columns={[{ title: 'Quarter', dataIndex: 'start', render: (s: string) => <b>{quarter(s)}</b> }, { title: 'Referrals', key: 'n', align: 'right', render: (_, r) => words(r) }]} />
        </>
      )}
    </Section>
  );
}
export const PartnerReferrals = ({ record }: { record: RecordRow }) => (
  <>
    <ReferralVolume record={record} />
    <Related of={record} object="referral" field="source_organization_id" title="Referrals received" />
    <Related of={record} object="referral_out" field="organization_id" title="Outbound referrals" />
    <Related of={record} object="member" field="pcp_organization_id" title="Members with primary care here" />
  </>
);

/** A partner asks about someone they referred. The care team answers from its own side; nothing about the member stands here. */
export function SendToCareTeam({ organizationId, organizationName, contactId, contactName }: { organizationId: string; organizationName: string; contactId?: string; contactName?: string }) {
  const [open, setOpen] = useState(false); const [busy, setBusy] = useState(false); const [form] = Form.useForm<{ contact_id?: string; referral_number?: string; question: string }>();
  const { message } = App.useApp(); const { can, meta } = useMeta(); const invalidate = useInvalidateRecords();
  if (!can('crm_request.create') || meta.salesWorkspace) return null;
  const send = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    try { await act('send_to_care_team', { organization_id: organizationId, contact_id: v.contact_id ?? null, referral_number: v.referral_number?.trim() || null, question: v.question }); message.success('Sent to the care team'); invalidate(); setOpen(false); }
    catch (e) { const f = e instanceof ApiError ? e.fields.filter((x) => ['question', 'referral_number', 'contact_id'].includes(x.path)) : []; if (f.length) form.setFields(f.map((x) => ({ name: x.path as 'question', errors: [x.message] }))); else form.setFields([{ name: 'question', errors: [e instanceof Error ? e.message : 'The question could not be sent.'] }]); } finally { setBusy(false); }
  };
  return (
    <>
      <Button data-saves icon={<Icon name="send" />} onClick={() => setOpen(true)}>Send to care team</Button>
      <Modal open={open} width={480} title="Send to care team" onCancel={() => setOpen(false)} okText="Send" okButtonProps={{ loading: busy }} onOk={() => void send()} destroyOnHidden>
        <Form form={form} layout="vertical" preserve={false} initialValues={{ contact_id: contactId }}>
          <Form.Item name="contact_id" label="Requested by"><LookupInput object="contact" initialLabel={contactName} placeholder={`Contact at ${organizationName}`} filters={[{ field: 'organization_id', op: 'eq', value: organizationId }]} /></Form.Item>
          <Form.Item name="referral_number" label="Referral number"><Input maxLength={30} /></Form.Item>
          <Form.Item name="question" label="Question" extra="Leave out member details" rules={[{ required: true, whitespace: true, message: 'Question is required.' }, { min: 3, message: 'Write a longer question.' }]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={2000} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}

export const PartnerRequests = ({ record }: { record: RecordRow }) => (
  <>
    <Related of={record} object="crm_request" field="organization_id" title="Requests" />
    <Related of={record} object="crm_gift" field="organization_id" title="Gifts and things of value" />
  </>
);

interface Branch { id: string; parent_id: string | null; name: string; contacts: number; open: number; children?: Branch[] }
export function PartnerBranches({ record }: { record: RecordRow }) {
  const { can } = useMeta(); const invalidate = useInvalidateRecords(); const [adding, setAdding] = useState(false);
  const q = useQuery({ queryKey: ['partner-tree', record.id], queryFn: () => act<{ organizations: Branch[] }>('get_organization_tree', { organization_id: record.id }) }); const all = q.data?.organizations ?? [];
  const under = (parent: string | null): Branch[] => all.filter((o) => o.parent_id === parent).map((o) => { const children = under(o.id); return children.length ? { ...o, children } : o; });
  const add = can('organization.create') && <Button size="small" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add branch</Button>;
  return (
    <Section title="Parent and branches" extra={all.length > 1 && add} className="crm-tab">
      {q.isLoading ? <Skeleton active paragraph={{ rows: 3 }} /> : q.error ? <Nothing title="The hierarchy could not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : all.length < 2 ? <Nothing title="No other organizations" action={add} /> : (
        <DataTable<Branch>
          rowKey="id" size="small" pagination={false} dataSource={under(null)} expandable={{ defaultExpandAllRows: true }} opens={{ to: (r) => (r.id === record.id ? null : recordPath('organization', r.id)) }}
          columns={[{ title: 'Organization', dataIndex: 'name', render: (v: string, r) => <b aria-current={r.id === record.id ? 'page' : undefined}>{v}{r.id === record.id ? ' (this one)' : ''}</b> }, { title: 'Contacts', dataIndex: 'contacts', align: 'right' }, { title: 'Open opportunities', dataIndex: 'open', align: 'right' }]}
        />
      )}
      <RecordForm object="organization" open={adding} defaults={{ parent_id: record.id }} defaultLabels={{ parent_id: nameOf(record) }} title="New branch" onClose={() => setAdding(false)} onSaved={() => { setAdding(false); invalidate(); void q.refetch(); }} />
    </Section>
  );
}
