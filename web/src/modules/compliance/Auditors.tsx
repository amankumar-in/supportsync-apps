// Outside auditors: who may read which programs and dates, until when, and what they opened. Precedent: the external access page of EpicCare Link,
// where a site approves a reviewer for a set of patients with an end date and reads back what was viewed.
import { useQuery } from '@tanstack/react-query';
import { Button, Checkbox, Drawer, Form, Input, Select } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput, FieldInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { Facts, Section, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { Ask } from '../programs/Ask';
import { FormPanel, need, type Values } from '../programs/FormPanel';

type State = 'active' | 'planned' | 'over' | 'ended';
interface Access { id: string; user_id: string; name: string; organization: string; purpose: string; program_ids: string[]; from_on: string; to_on: string; starts_on: string; ends_on: string; part2: boolean; counsel_name: string | null; counsel_on: string | null; approved_by_name: string; approved_at: string; ended_at: string | null; ended_by_name: string | null; end_reason: string | null; opened: number; last_at: string | null; state: State }
interface Data { people: Array<{ id: string; name: string }>; programs: Array<{ id: string; name: string; part2: boolean }>; accesses: Access[] }
const STATE: Record<State, [string, 'good' | 'info' | 'none']> = { active: ['Active', 'good'], planned: ['Starts later', 'info'], over: ['Expired', 'none'], ended: ['Ended', 'none'] };
const said = (e: unknown) => (e instanceof ApiError ? e.message : 'The list could not be loaded.');

export function Auditors({ adding, onAdded }: { adding: boolean; onAdded: () => void }) {
  const [picked, setPicked] = useState<string | null>(null); const q = useQuery({ queryKey: ['compliance', 'auditors'], queryFn: () => act<Data>('list_auditor_access', {}) }); const d = q.data; const open = d?.accesses.find((a) => a.id === picked); const phone = useSize() === 'phone';
  const names = (ids: string[]) => ids.map((id) => d?.programs.find((p) => p.id === id)?.name ?? 'Deleted program').join(', ');
  return (
    <>
      <DataTable<Access> rowKey="id" loading={q.isLoading} dataSource={d?.accesses ?? []} opens={{ run: (a) => setPicked(a.id) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Status', 'Access until', 'Records']} locale={{ emptyText: q.isError ? said(q.error) : 'No outside auditors. An approved auditor reads the chosen programs until the end date.' }} columns={[
        { title: 'Auditor', render: (_, a) => <><strong>{a.name}</strong><br />{a.organization}</> }, { title: 'Status', render: (_, a) => <Status tone={STATE[a.state][1]}>{STATE[a.state][0]}</Status> }, { title: 'Records', render: (_, a) => <span className="cp-stack">{names(a.program_ids)}<small>{formatDate(a.from_on)} to {formatDate(a.to_on)}</small></span> },
        { title: 'Access until', render: (_, a) => (phone ? `Access until ${formatDate(a.ends_on)}` : formatDate(a.ends_on)) }, { title: 'Records opened', render: (_, a) => <span className="cp-stack">{a.opened}{a.last_at && <small>Last {formatDateTime(a.last_at)}</small>}</span> },
      ]} />
      {open && <AccessPanel access={open} programs={names(open.program_ids)} onClose={() => setPicked(null)} />}
      {adding && d && <Approve data={d} onClose={onAdded} />}
    </>
  );
}

function Approve({ data, onClose }: { data: Data; onClose: () => void }) {
  const today = agencyToday();
  return (
    <FormPanel title="Approve an auditor" ok="Approve access" done="Access approved" onClose={onClose} initial={{ starts_on: today, to_on: today, ...(data.people.length === 1 ? { user_id: data.people[0]!.id } : {}) }} run={(v: Values) => act('approve_auditor_access', { ...v, part2: Boolean(v.part2) })}>
      <Form.Item name="user_id" label="Auditor" rules={need('Auditor')} extra={data.people.length ? undefined : 'Nobody has the role Auditor yet. An administrator adds the person under Admin, Staff.'}><Select options={data.people.map((p) => ({ value: p.id, label: p.name }))} showSearch={searchBox(data.people.length)} placeholder="Select" /></Form.Item>
      <Form.Item name="organization" label="Organization" rules={need('Organization')}><Input maxLength={200} /></Form.Item>
      <Form.Item name="purpose" label="Purpose of the audit" rules={need('Purpose of the audit')}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
      <Form.Item name="program_ids" label="Programs" rules={need('Programs')}><Select mode="multiple" options={data.programs.map((p) => ({ value: p.id, label: p.name }))} showSearch={searchBox(data.programs.length)} placeholder="Select" /></Form.Item>
      <div className="cp-two"><Form.Item name="from_on" label="Records from" rules={need('Records from')}><DateInput /></Form.Item><Form.Item name="to_on" label="Records to" rules={need('Records to')}><DateInput /></Form.Item></div>
      <div className="cp-two"><Form.Item name="starts_on" label="Access from" rules={need('Access from')}><DateInput /></Form.Item><Form.Item name="ends_on" label="Access until" rules={need('Access until')}><DateInput /></Form.Item></div>
      <Form.Item name="document_id" label="Written request"><FieldInput field={{ key: 'document_id', label: 'Written request', type: 'lookup', ref: 'document' }} /></Form.Item>
      <Form.Item name="part2" valuePropName="checked"><Checkbox>Include substance use treatment records (42 CFR Part 2)</Checkbox></Form.Item>
      <Form.Item noStyle shouldUpdate={(a: Values, b: Values) => a.part2 !== b.part2}>{(form) => form.getFieldValue('part2') && <>
        <div className="cp-two"><Form.Item name="counsel_name" label="Confirmed by lawyer" rules={need('Confirmed by lawyer')}><Input maxLength={200} /></Form.Item><Form.Item name="counsel_on" label="Confirmation date" rules={need('Confirmation date')}><DateInput /></Form.Item></div>
        <Form.Item name="counsel_document_id" label="Written confirmation"><FieldInput field={{ key: 'counsel_document_id', label: 'Written confirmation', type: 'lookup', ref: 'document' }} /></Form.Item>
        <p className="cp-quiet">These records also need an approval for this person under Compliance, Restricted access.</p>
      </>}</Form.Item>
    </FormPanel>
  );
}

function AccessPanel({ access: a, programs, onClose }: { access: Access; programs: string; onClose: () => void }) {
  const { object } = useMeta(); const [ending, setEnding] = useState(false);
  const log = useQuery({ queryKey: ['compliance', 'auditors', a.id], queryFn: () => act<{ entries: Array<{ at: string; action: string; object: string | null; record_id: string | null; record_label: string | null; summary: string | null }> }>('show_auditor_views', { access_id: a.id }) });
  return (
    <Drawer open title={a.name} size={720} onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Close</Button>{!a.ended_at && a.state !== 'over' && <Button danger onClick={() => setEnding(true)}>End access</Button>}</div>}>
      <Facts items={[
        ['Status', STATE[a.state][0]], ['Organization', a.organization], ['Purpose', a.purpose], ['Programs', programs], ['Records', `${formatDate(a.from_on)} to ${formatDate(a.to_on)}`], ['Access', `${formatDate(a.starts_on)} to ${formatDate(a.ends_on)}`],
        ['Substance use treatment records', a.part2 ? `Included, confirmed by ${a.counsel_name}, ${formatDate(a.counsel_on)}` : 'Not included'], ['Approved by', `${a.approved_by_name}, ${formatDateTime(a.approved_at)}`], a.ended_at && ['Ended', `${formatDateTime(a.ended_at)} by ${a.ended_by_name}. ${a.end_reason}`],
      ]} />
      <Section title="Opened">
        <DataTable rowKey={(e) => `${e.at}${e.summary}${e.record_id}`} size="small" loading={log.isLoading} dataSource={log.data?.entries ?? []} opens={null} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={['Record', 'What']} locale={{ emptyText: log.isError ? said(log.error) : 'Nothing opened yet' }} columns={[{ title: 'Time', render: (_, e) => formatDateTime(e.at) }, { title: 'Record', render: (_, e) => <strong>{e.record_label ?? (e.object ? object(e.object)?.label : null)}</strong> }, { title: 'What', render: (_, e) => e.summary }]} />
      </Section>
      {ending && <Ask title="End this access?" ok="End access" done="Access ended" danger onClose={() => setEnding(false)} run={(v) => act('end_auditor_access', { access_id: a.id, reason: v.reason })}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input maxLength={500} /></Form.Item></Ask>}
    </Drawer>
  );
}
