// Claim files and payer IDs: whether files are tests, who the agency is on them, and the electronic IDs of each payer.
// What is connected to the outside is listed once, under Admin, Integrations.
import { App, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { RecordForm } from '../../platform/RecordForm';
import { Choose } from '../../ui/Choose';
import { Nothing, Notice, Section, Status } from '../../ui/Page';
import { saveSettings, useSettings } from './data';
import { useDone } from './memberShared';
import { errorText, Loaded, LoadError, PickTag, required } from './shared';
import { EditableFacts, None, PanelForm, SetupPage } from './setupShared';
import type { BillingSettings, SettingsResponse } from './types';

type Edi = BillingSettings['edi']; const text = (v: unknown) => (v === null || v === undefined || v === '' ? '' : String(v));

function Files({ data, canEdit }: { data: SettingsResponse; canEdit: boolean }) {
  const done = useDone(); const { modal, message } = App.useApp(); const [editing, setEditing] = useState(false); const edi = data.settings.edi; const test = edi.usageIndicator === 'T'; const way = data.transports.find((t) => t.key === edi.transport); const clean = (v?: string | null) => v?.trim() || null; const shown = (v: unknown) => text(v) || <None>Not set</None>;
  const turn = () => modal.confirm({ title: test ? 'Switch to production files?' : 'Switch to test files?', okText: test ? 'Switch to production' : 'Switch to test', okButtonProps: test ? { danger: true } : undefined, content: test ? 'From the next batch, claim files are marked as production and payers pay them. Switch only after the payer or clearinghouse has approved the test files.' : 'Payers do not pay claims in test files.',
    onOk: async () => { try { await done(saveSettings({ edi: { usageIndicator: test ? 'P' : 'T' } }), test ? 'New files are production files' : 'New files are test files'); } catch (e) { message.error(errorText(e)); } } });
  return <>
    <Notice of={[!edi.senderId && { tone: 'warn', title: 'The sender ID is missing', why: 'Claim files cannot be made without it.', action: canEdit && <Button size="small" onClick={() => setEditing(true)}>Add sender ID</Button> }]} />
    <Section title="File mode" extra={canEdit && <Button size="small" onClick={turn}>{test ? 'Switch to production' : 'Switch to test'}</Button>}><p className="bl-row"><Status tone={test ? 'info' : 'good'}>{test ? 'Test files' : 'Production files'}</Status>{test ? 'Payers do not pay them.' : 'Claims in these files are sent for real payment.'}</p></Section>
    <EditableFacts title="Your agency in claim files" onEdit={canEdit && (() => setEditing(true))} items={[['Sender ID', edi.senderId ? <span className="bl-code">{edi.senderQualifier} {edi.senderId}</span> : <None>Not set</None>], ['Submitter', shown(edi.submitterName)], ['Submitter ID', shown(edi.submitterId)], ['Billing contact', [edi.contactName, edi.contactPhone, edi.contactEmail].filter(Boolean).join(', ') || <None>Not set</None>], ['Default submission method', way?.label ?? 'Not set'], ['Connections', <Link key="c" to="/admin/integrations">Integrations</Link>]]} />
    {editing && <PanelForm<Edi> title="Your agency in claim files" ok="Save" initial={edi} onClose={() => setEditing(false)} onSave={(v) => done(saveSettings({ edi: { senderId: clean(v.senderId), senderQualifier: v.senderQualifier, submitterName: clean(v.submitterName), submitterId: clean(v.submitterId), contactName: clean(v.contactName), contactPhone: clean(v.contactPhone), contactEmail: clean(v.contactEmail), transport: v.transport } }), 'Saved')}>
      <div className="bl-form-row"><Form.Item name="senderId" label="Sender ID" extra="ISA06, up to 15 characters." rules={[required('Sender ID'), { max: 15, message: 'Enter 15 characters or fewer.' }]}><Input autoComplete="off" /></Form.Item><Form.Item name="senderQualifier" label="Sender ID qualifier" extra="ISA05, usually ZZ." rules={[{ required: true, len: 2, message: 'Enter 2 characters.' }]}><Input autoComplete="off" maxLength={2} /></Form.Item></div>
      <div className="bl-form-row"><Form.Item name="submitterName" label="Submitter"><Input autoComplete="off" maxLength={60} /></Form.Item><Form.Item name="submitterId" label="Submitter ID"><Input autoComplete="off" maxLength={80} /></Form.Item></div>
      <Form.Item name="contactName" label="Billing contact"><Input autoComplete="off" maxLength={60} /></Form.Item>
      <div className="bl-form-row"><Form.Item name="contactPhone" label="Phone"><Input autoComplete="off" maxLength={20} inputMode="tel" /></Form.Item><Form.Item name="contactEmail" label="Email" rules={[{ type: 'email', message: 'Enter an email address.' }]}><Input autoComplete="off" inputMode="email" /></Form.Item></div>
      <Form.Item name="transport" label="Default submission method"><Choose options={data.transports.map((t) => ({ value: t.key, label: t.label, disabled: !t.ok && t.key !== edi.transport, note: t.ok ? undefined : 'Not set up' }))} /></Form.Item>
    </PanelForm>}
  </>;
}

function Payers() {
  const { can } = useMeta(); const [editing, setEditing] = useState<RecordRow | null>(null); const q = useRecords('payer', { pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] }, can('payer.view'));
  if (!can('payer.view')) return null; const gaps = (r: RecordRow) => [!r.claim_route && 'how claims are sent', r.claim_route === 'edi_837p' && !r.payer_id && 'payer ID', r.claim_route === 'edi_837p' && !r.edi_receiver_id && 'receiver ID'].filter(Boolean).join(', ');
  return (
    <Section title="Payers" count={q.data?.total}>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load payers" /> : (
        <DataTable<RecordRow> once opens={{ run: (r) => setEditing(r), to: (r) => `/o/payer/${r.id}`, when: () => can('payer.edit') }} rowKey="id" loading={q.isLoading} dataSource={q.data?.records ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Payer ID', 'Submission method', 'Receiver ID', 'Missing']} locale={{ emptyText: <Nothing title="No payers" /> }}
          columns={[
            { title: 'Payer', key: 'n', render: (_, r) => <b>{text(r.name)}</b> }, { title: 'Category', key: 'c', render: (_, r) => <PickTag list="payer_category" value={r.category} fallback="Not set" /> }, { title: 'Submission method', key: 'w', render: (_, r) => <PickTag list="claim_route" value={r.claim_route} fallback="Not set" /> },
            { title: 'Payer ID', key: 'p', render: (_, r) => (r.payer_id ? <span className="bl-code"><span className="on-phone">Payer ID </span>{text(r.payer_id)}</span> : <None>No payer ID</None>) }, { title: 'Receiver ID', key: 'e', render: (_, r) => (r.edi_receiver_id ? <span className="bl-code">{text(r.edi_receiver_id)}</span> : <None />) }, { title: 'Missing', key: 'g', render: (_, r) => (gaps(r) ? <Status tone="warn">{gaps(r)}</Status> : <None>Nothing</None>) },
          ]} />
      )}
      <RecordForm object="payer" open={Boolean(editing)} record={editing} onClose={() => setEditing(null)} />
    </Section>
  );
}

export function SetupConnections() {
  const { can } = useMeta(); const query = useSettings();
  return <SetupPage title="Claim files and payer IDs"><Loaded query={query} rows={6} title="Could not load the claim file settings">{(d) => <Files data={d} canEdit={can('setup.agency')} />}</Loaded><Payers /></SetupPage>;
}
