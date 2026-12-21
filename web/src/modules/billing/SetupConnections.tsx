// Connections: says plainly what is connected, what is simulated and what is not built, and holds the identifiers written on electronic files.
import { CheckCircleFilled, CloseCircleFilled, EditOutlined, ExperimentOutlined, MinusCircleFilled } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, Segmented, Select, Table, Tag, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { saveSettings, useBillingRefresh, useSettings } from './data';
import { errorText, Loaded, LoadError, PickTag, TestModeTag, usePhone } from './shared';
import type { BillingSettings, SettingsResponse } from './types';

type State = 'works' | 'off' | 'simulated' | 'none';
const STATE: Record<State, { label: string; color: string | undefined; icon: ReactNode }> = {
  works: { label: 'Working', color: 'green', icon: <CheckCircleFilled /> },
  off: { label: 'Not connected', color: 'orange', icon: <CloseCircleFilled /> },
  simulated: { label: 'Simulated', color: 'gold', icon: <ExperimentOutlined /> },
  none: { label: 'Not built yet', color: undefined, icon: <MinusCircleFilled /> },
};
function StateTag({ state, label }: { state: State; label?: string }) {
  const meta = STATE[state];
  return <Tag color={meta.color} variant="filled" icon={meta.icon}>{label ?? meta.label}</Tag>;
}
function Line({ name, state, stateLabel, children }: { name: string; state: State; stateLabel?: string; children: ReactNode }) {
  return (
    <div className="bl-set-conn">
      <div className="bl-set-conn-head"><Typography.Text strong>{name}</Typography.Text><StateTag state={state} label={stateLabel} /></div>
      <div className="bl-set-conn-text">{children}</div>
    </div>
  );
}

function Identifiers({ data, canEdit }: { data: SettingsResponse; canEdit: boolean }) {
  const { message, modal } = App.useApp();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm<BillingSettings['edi']>();
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const edi = data.settings.edi;
  useEffect(() => { form.setFieldsValue(edi); setDirty(false); }, [edi, form]);
  const clean = (v: string | null | undefined) => (v && v.trim() ? v.trim() : null);

  const save = async () => {
    const v = await form.validateFields();
    setBusy(true);
    try {
      await saveSettings({ edi: { senderId: clean(v.senderId), senderQualifier: v.senderQualifier, submitterName: clean(v.submitterName), submitterId: clean(v.submitterId), contactName: clean(v.contactName), contactPhone: clean(v.contactPhone), contactEmail: clean(v.contactEmail), transport: v.transport } });
      message.success('Identifiers saved'); refresh();
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  const setMode = (mode: 'T' | 'P') => {
    if (mode === edi.usageIndicator) return;
    const apply = async () => {
      try { await saveSettings({ edi: { usageIndicator: mode } }); message.success(mode === 'P' ? 'Claim files are now marked as production' : 'Claim files are now marked as tests'); refresh(); }
      catch (e) { message.error(errorText(e)); }
    };
    modal.confirm(mode === 'P' ? {
      title: 'Mark claim files as production?', okText: 'Switch to production', okButtonProps: { danger: true }, cancelText: 'Stay on test files', onOk: apply,
      content: 'From the next batch, every claim file tells the payer it is a real claim to be paid. Do this only after the payer or clearinghouse has approved your test files and your identifiers. Batches already made keep the mark they were made with.',
    } : {
      title: 'Mark claim files as tests again?', okText: 'Switch to test files', onOk: apply,
      content: 'From the next batch, every claim file is marked as a test. A payer does not pay from a test file.',
    });
  };

  return (
    <>
      <Card size="small" title={<span>Test or production <TestModeTag mode={edi.usageIndicator} /></span>}>
        <div className="bl-stack-tight">
          <Typography.Text>Every electronic claim file carries a mark that says whether it is a test or a real claim. It starts as a test so nothing is paid by accident.</Typography.Text>
          <div><Segmented disabled={!canEdit} value={edi.usageIndicator} onChange={(v) => setMode(v as 'T' | 'P')} options={[{ value: 'T', label: 'Test files' }, { value: 'P', label: 'Production files' }]} /></div>
          {edi.usageIndicator === 'T' && <span className="bl-hint">While this says “Test files”, payers will not pay from the files made here.</span>}
        </div>
      </Card>
      <Card size="small" title="Your identifiers on electronic files">
        <Typography.Paragraph type="secondary">The payer or clearinghouse issues these when you enroll to send electronic claims. Enter them exactly as issued. Nothing is filled in for you.</Typography.Paragraph>
        {!edi.senderId && <Alert type="warning" showIcon className="ss-gap-bottom" title="No sender ID is entered" description="Electronic claim files cannot be made until the sender ID is entered." />}
        <Form form={form} layout="vertical" requiredMark="optional" disabled={!canEdit} onValuesChange={() => setDirty(true)} className="bl-set-form-grid">
          <Form.Item name="senderId" label="Sender ID" extra="Up to 15 characters (ISA06)." rules={[{ max: 15, message: 'At most 15 characters.' }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name="senderQualifier" label="Kind of sender ID" extra="Two characters, usually ZZ (ISA05)." rules={[{ required: true, len: 2, message: 'Two characters.' }]}><Input autoComplete="off" maxLength={2} /></Form.Item>
          <Form.Item name="submitterName" label="Submitter name" extra="Usually the agency’s legal name." rules={[{ max: 60 }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name="submitterId" label="Submitter ID" extra="Often the same as the sender ID." rules={[{ max: 80 }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name="contactName" label="Billing contact" rules={[{ max: 60 }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name="contactPhone" label="Contact phone" rules={[{ max: 20 }]}><Input autoComplete="off" inputMode="tel" /></Form.Item>
          <Form.Item name="contactEmail" label="Contact email" rules={[{ type: 'email', message: 'Enter an email address.' }]}><Input autoComplete="off" inputMode="email" /></Form.Item>
          <Form.Item name="transport" label="Usual way to send a batch" extra="The person sending can still choose another way.">
            <Select options={data.transports.map((t) => ({ value: t.key, label: t.ok ? t.label : `${t.label} (not set up)` }))} />
          </Form.Item>
        </Form>
        {canEdit && <div className="bl-row"><Button type="primary" disabled={!dirty} loading={busy} onClick={() => void save()}>Save identifiers</Button></div>}
      </Card>
    </>
  );
}

function Payers({ canEditPayer }: { canEditPayer: boolean }) {
  const phone = usePhone();
  const query = useRecords('payer', { pageSize: 100, sort: [{ field: 'name', dir: 'asc' }] });
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const rows = query.data?.records ?? [];
  const text = (v: unknown) => (v === null || v === undefined || v === '' ? '' : String(v));
  const gaps = (r: RecordRow) => {
    const out: string[] = [];
    if (!r.claim_route) out.push('how claims are sent');
    if (r.claim_route === 'edi_837p' && !r.payer_id) out.push('payer ID');
    if (r.claim_route === 'edi_837p' && !r.edi_receiver_id) out.push('receiver ID');
    return out;
  };
  const gapTag = (r: RecordRow) => { const g = gaps(r); return g.length ? <Tag color="orange" variant="filled">Missing: {g.join(', ')}</Tag> : <Tag color="green" variant="filled" icon={<CheckCircleFilled />}>Identifiers entered</Tag>; };
  return (
    <Card size="small" title="Payers: how each one receives claims">
      <Typography.Paragraph type="secondary">Each payer has its own route and identifiers. Nothing is copied from one payer to another. SupportSync never signs in to a payer’s website and stores no payer password.</Typography.Paragraph>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load payers" /> : phone ? (
        <div className="bl-card-list">
          {rows.map((r) => (
            <div className="bl-card-item" key={r.id}>
              <div className="bl-card-item-head"><Link to={`/o/payer/${r.id}`}>{text(r.name)}</Link><PickTag list="claim_route" value={r.claim_route} fallback="Route not set" /></div>
              <dl className="bl-kv"><dt>Payer ID</dt><dd className="bl-mono">{text(r.payer_id) || '—'}</dd><dt>Receiver ID</dt><dd className="bl-mono">{text(r.edi_receiver_id) || '—'}</dd></dl>
              {gapTag(r)}
            </div>
          ))}
        </div>
      ) : (
        <Table<RecordRow>
          size="small" rowKey="id" loading={query.isLoading} dataSource={rows} pagination={false} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Payer', render: (_, r) => <Link to={`/o/payer/${r.id}`}>{text(r.name)}</Link> },
            { title: 'Kind', render: (_, r) => <PickTag list="payer_type" value={r.type} /> },
            { title: 'Claims go by', render: (_, r) => <PickTag list="claim_route" value={r.claim_route} fallback="Not set" /> },
            { title: 'Payer ID on claims', render: (_, r) => <span className="bl-mono">{text(r.payer_id) || '—'}</span> },
            { title: 'Receiver ID on files', render: (_, r) => <span className="bl-mono">{text(r.edi_receiver_id) || '—'}</span> },
            { title: 'Ready', render: (_, r) => gapTag(r) },
            ...(canEditPayer ? [{ title: '', key: 'edit', render: (_: unknown, r: RecordRow) => <Button type="text" size="small" icon={<EditOutlined />} aria-label={`Edit ${text(r.name)}`} onClick={() => setEditing(r)}>Edit</Button> }] : []),
          ]}
        />
      )}
      <RecordForm object="payer" open={Boolean(editing)} record={editing} onClose={() => setEditing(null)} />
    </Card>
  );
}

function Eligibility() {
  const { can } = useMeta();
  const query = useQuery({ queryKey: ['eligibility', 'options'], queryFn: () => api<{ settings?: { transport?: string }; simulator?: { notice?: string } | null }>('/api/eligibility/options'), enabled: can('eligibility_check.view'), staleTime: 60_000, retry: false });
  if (!can('eligibility_check.view') || query.isLoading || query.error || !query.data) return null;
  const transport = query.data.settings?.transport ?? '';
  const simulated = transport === 'simulator' || Boolean(query.data.simulator);
  const names: Record<string, string> = { simulator: 'the built-in simulator', stedi: 'the Stedi clearinghouse', caqh_core: 'a direct connection to the payer', manual: 'checks made by hand on the payer’s portal' };
  return (
    <>
    <Line name="Eligibility checks (270 and 271)" state={simulated ? 'simulated' : transport === 'manual' ? 'off' : 'works'} stateLabel={transport === 'manual' ? 'By hand' : undefined}>
      {simulated ? 'Coverage checks are answered by the built-in simulator with fictional answers. Nothing is sent to a payer.' : `Coverage checks use ${names[transport] ?? transport}.`} A payer can have its own setting. <Link to="/eligibility">Open eligibility</Link>
    </Line>
    <Line name="Direct to the payer (CAQH CORE)" state={transport === 'caqh_core' ? 'works' : 'off'} stateLabel={transport === 'caqh_core' ? undefined : 'Built, needs the payer’s account'}>
      Coverage checks can go straight to a payer’s own real-time connection, with no clearinghouse between. Each payer needs its web address and the account it issues after its trading partner agreement is signed. Choose it for a payer on the payer’s eligibility settings.
    </Line>
    <Line name="Stedi clearinghouse" state={transport === 'stedi' ? 'works' : 'off'} stateLabel={transport === 'stedi' ? undefined : 'Optional'}>An optional route for payers with no direct connection. It needs the agency’s Stedi key and enrollment with each payer.</Line>
    <Line name="Availity" state="none">No Availity connection is built. Payers reached only through Availity are checked by hand on its portal and recorded here.</Line>
    </>
  );
}

export function SetupConnections({ readOnly }: { readOnly: boolean }) {
  const { can } = useMeta();
  const query = useSettings();
  const canEdit = can('setup.agency') && !readOnly;
  return (
    <Loaded query={query} rows={10} title="Could not load the connections">
      {(data) => {
        const transport = (key: string) => data.transports.find((t) => t.key === key);
        const stedi = transport('stedi'); const sftp = transport('sftp'); const manual = transport('download');
        return (
          <div className="bl-stack">
            <Alert
              type="info" showIcon title="What is connected today"
              description={`Claim files are made here and ${stedi?.ok ? 'can be sent through the Stedi clearinghouse or downloaded' : 'downloaded, then uploaded by a person to the payer or clearinghouse'}. Payer answers (999, 277CA and 835) are brought in by uploading or pasting the file. ${data.settings.edi.usageIndicator === 'T' ? 'Files are marked as tests.' : 'Files are marked as production.'}`}
            />
            <Card size="small" title="Sending claims">
              <Line name="Download and upload by hand" state={manual?.ok === false ? 'off' : 'works'}>{manual?.message ?? 'Download the file, upload it to the payer or clearinghouse, then mark the batch as sent.'}</Line>
              <Line name="Stedi clearinghouse" state={stedi?.ok ? 'works' : 'off'} stateLabel={stedi?.ok ? 'Key present, never run live' : undefined}>
                {stedi?.message} {stedi?.ok ? 'This connection has been written but has not been run against the live service from this product. Send one test batch and confirm it arrived before relying on it.' : 'The connection is written but has never been run against the live service.'}
              </Line>
              <Line name="Secure file transfer (SFTP)" state="none" stateLabel="Placeholder">{sftp?.message ?? 'Secure file transfer is not set up yet.'}</Line>
              <Line name="Payer portal, paper CMS-1500 and invoice" state="works" stateLabel="Recorded by a person">A person types the claim into the payer’s portal from the worksheet, mails the printed form or sends the invoice, then records it on the claim with the payer’s confirmation number. SupportSync does not sign in to payer websites.</Line>
            </Card>
            <Card size="small" title="Receiving answers from payers">
              <Line name="File acknowledgment (999), claim acknowledgment (277CA) and remittance (835)" state="works" stateLabel="Upload or paste">A person uploads or pastes each file under Batches and payer files, or Remittances. It is read, matched and applied once; the same file is refused a second time.</Line>
              <Line name="Fetching answers automatically" state="none">Answer files are not collected from a clearinghouse or payer automatically yet.</Line>
              <Line name="Claim status (276 and 277)" state="simulated">The question and the answer are built and stored on the claim. Until a payer or clearinghouse connection is signed, the answer comes from the built-in simulator; a status a person looks up can also be noted on the claim.</Line>
            </Card>
            <Card size="small" title="Coverage checks"><Eligibility /></Card>
            <Card size="small" title="Disputes and appeals">
              <Line name="Dispute and appeal packets" state="works" stateLabel="Print or save as PDF">Each follow-up item assembles its packet: a cover sheet with an index, the letter, the claim as billed, the payer’s remittance for it, what was already sent, and the evidence a person chose. A person completes, signs and sends it, then records the date sent.</Line>
            </Card>
            <Identifiers data={data} canEdit={canEdit} />
            <Payers canEditPayer={can('payer.edit') && !readOnly} />
            <Card size="small" title="Not built yet">
              <ul className="bl-set-list">
                <li>Institutional claims (837I and the UB-04 form). Professional claims (837P and CMS-1500) are built.</li>
                <li>Sending attachments electronically (275).</li>
                <li>Card payments, and printing and mailing member statements.</li>
                <li>An Availity connection.</li>
                <li>The DHCS invoice as a spreadsheet file. The invoice data is shown on the claim for copying.</li>
              </ul>
            </Card>
          </div>
        );
      }}
    </Loaded>
  );
}
