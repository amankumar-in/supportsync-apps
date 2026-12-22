// Connections: says plainly what is connected, what is simulated and what is not built, and holds the identifiers written on electronic files.
import { CheckCircleFilled, CloseCircleFilled, EditOutlined, ExperimentOutlined, MinusCircleFilled } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, Segmented, Select, Tag, Typography } from 'antd';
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
import { DataTable, useRowOpens, type RowOpens } from '../../platform/DataTable';

type State = 'works' | 'off' | 'simulated' | 'none';
const STATE: Record<State, { label: string; color: string | undefined; icon: ReactNode }> = {
  works: { label: 'Working', color: 'green', icon: <CheckCircleFilled /> },
  off: { label: 'Not connected', color: 'orange', icon: <CloseCircleFilled /> },
  simulated: { label: 'Simulated', color: 'gold', icon: <ExperimentOutlined /> },
  none: { label: 'Not available', color: undefined, icon: <MinusCircleFilled /> },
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
      try { await saveSettings({ edi: { usageIndicator: mode } }); message.success(mode === 'P' ? 'Mode set to production' : 'Mode set to test'); refresh(); }
      catch (e) { message.error(errorText(e)); }
    };
    modal.confirm(mode === 'P' ? {
      title: 'Switch to production?', okText: 'Switch to production', okButtonProps: { danger: true }, cancelText: 'Cancel', onOk: apply,
      content: 'From the next batch, claim files are marked as production and payers pay them. Switch only after the payer or clearinghouse approves your test files. Existing batches keep their mark.',
    } : {
      title: 'Switch to test?', okText: 'Switch to test', onOk: apply,
      content: 'Payers don’t pay claims in test files.',
    });
  };

  return (
    <>
      <Card size="small" title={<span>File mode <TestModeTag mode={edi.usageIndicator} /></span>}>
        <div className="bl-stack-tight">
          <div><Segmented disabled={!canEdit} value={edi.usageIndicator} onChange={(v) => setMode(v as 'T' | 'P')} options={[{ value: 'T', label: 'Test files' }, { value: 'P', label: 'Production files' }]} /></div>
        </div>
      </Card>
      <Card size="small" title="Submitter identifiers">
        {!edi.senderId && <Alert type="warning" showIcon className="ss-gap-bottom" title="Sender ID is missing" description="Claim files can’t be created until a sender ID is entered." />}
        <Form form={form} layout="vertical" requiredMark="optional" disabled={!canEdit} onValuesChange={() => setDirty(true)} className="bl-set-form-grid">
          <Form.Item name="senderId" label="Sender ID" extra="ISA06, up to 15 characters" rules={[{ max: 15, message: 'Enter 15 characters or fewer.' }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name="senderQualifier" label="Sender ID qualifier" extra="ISA05, usually ZZ" rules={[{ required: true, len: 2, message: 'Enter 2 characters.' }]}><Input autoComplete="off" maxLength={2} /></Form.Item>
          <Form.Item name="submitterName" label="Submitter name" rules={[{ max: 60 }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name="submitterId" label="Submitter ID" rules={[{ max: 80 }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name="contactName" label="Billing contact" rules={[{ max: 60 }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name="contactPhone" label="Contact phone" rules={[{ max: 20 }]}><Input autoComplete="off" inputMode="tel" /></Form.Item>
          <Form.Item name="contactEmail" label="Contact email" rules={[{ type: 'email', message: 'Enter a valid email.' }]}><Input autoComplete="off" inputMode="email" /></Form.Item>
          <Form.Item name="transport" label="Default submission method">
            <Select options={data.transports.map((t) => ({ value: t.key, label: t.ok ? t.label : `${t.label} (not set up)` }))} />
          </Form.Item>
        </Form>
        {canEdit && <div className="bl-row"><Button type="primary" disabled={!dirty} loading={busy} onClick={() => void save()}>Save identifiers</Button></div>}
      </Card>
    </>
  );
}

function Payers({ canEditPayer }: { canEditPayer: boolean }) {
  const opens: RowOpens<RecordRow> = { to: (r) => `/o/payer/${r.id}` };
  const rowOpens = useRowOpens<RecordRow>();
  const card = (r: RecordRow, base: string) => { const o = rowOpens(r, opens); return { ...o, className: [base, o.className].filter(Boolean).join(' ') }; };
  const phone = usePhone();
  const query = useRecords('payer', { pageSize: 100, sort: [{ field: 'name', dir: 'asc' }] });
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const rows = query.data?.records ?? [];
  const text = (v: unknown) => (v === null || v === undefined || v === '' ? '' : String(v));
  const gaps = (r: RecordRow) => {
    const out: string[] = [];
    if (!r.claim_route) out.push('submission method');
    if (r.claim_route === 'edi_837p' && !r.payer_id) out.push('Payer ID');
    if (r.claim_route === 'edi_837p' && !r.edi_receiver_id) out.push('Receiver ID');
    return out;
  };
  const gapTag = (r: RecordRow) => { const g = gaps(r); return g.length ? <Tag color="orange" variant="filled">Missing: {g.join(', ')}</Tag> : <Tag color="green" variant="filled" icon={<CheckCircleFilled />}>Complete</Tag>; };
  return (
    <Card size="small" title="Payers">
      <Typography.Paragraph type="secondary">SupportSync stores no payer portal passwords.</Typography.Paragraph>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load payers" /> : phone ? (
        <div className="bl-card-list">
          {rows.map((r) => (
            <div key={r.id} {...card(r, 'bl-card-item')}>
              <div className="bl-card-item-head"><Link to={`/o/payer/${r.id}`} className="ss-row-link">{text(r.name)}</Link><PickTag list="claim_route" value={r.claim_route} fallback="No route" /></div>
              <dl className="bl-kv"><dt>Payer ID</dt><dd className="bl-mono">{text(r.payer_id) || '—'}</dd><dt>Receiver ID</dt><dd className="bl-mono">{text(r.edi_receiver_id) || '—'}</dd></dl>
              {gapTag(r)}
            </div>
          ))}
        </div>
      ) : (
        <DataTable<RecordRow> opens={opens}
          size="small" rowKey="id" loading={query.isLoading} dataSource={rows} pagination={false} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Payer', render: (_, r) => <Link to={`/o/payer/${r.id}`} className="ss-row-link">{text(r.name)}</Link> },
            { title: 'Type', render: (_, r) => <PickTag list="payer_type" value={r.type} /> },
            { title: 'Submission method', render: (_, r) => <PickTag list="claim_route" value={r.claim_route} fallback="None" /> },
            { title: 'Payer ID', render: (_, r) => <span className="bl-mono">{text(r.payer_id) || '—'}</span> },
            { title: 'Receiver ID', render: (_, r) => <span className="bl-mono">{text(r.edi_receiver_id) || '—'}</span> },
            { title: 'Status', render: (_, r) => gapTag(r) },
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
  const names: Record<string, string> = { simulator: 'Built-in simulator', stedi: 'Stedi clearinghouse', caqh_core: 'Direct to payer (CAQH CORE)', manual: 'Manual checks on payer portal' };
  return (
    <>
    <Line name="Eligibility (270/271)" state={simulated ? 'simulated' : transport === 'manual' ? 'off' : 'works'} stateLabel={transport === 'manual' ? 'By hand' : undefined}>
      {simulated ? 'Simulator with fictional responses. Nothing is sent to a payer.' : (names[transport] ?? transport)} · <Link to="/eligibility">Open Eligibility</Link>
    </Line>
    <Line name="Direct to the payer (CAQH CORE)" state={transport === 'caqh_core' ? 'works' : 'off'} stateLabel={transport === 'caqh_core' ? undefined : 'Needs payer account'}>
      Real-time eligibility directly with a payer. Needs the payer endpoint and trading partner account.
    </Line>
    <Line name="Stedi clearinghouse" state={transport === 'stedi' ? 'works' : 'off'} stateLabel={transport === 'stedi' ? undefined : 'Optional'}>Optional clearinghouse route. Needs a Stedi key and payer enrollment.</Line>
    <Line name="Availity" state="none">Check eligibility on the Availity portal and record the result.</Line>
    </>
  );
}

export function SetupConnections({ readOnly }: { readOnly: boolean }) {
  const { can } = useMeta();
  const query = useSettings();
  const canEdit = can('setup.agency') && !readOnly;
  return (
    <Loaded query={query} rows={10} title="Could not load connections">
      {(data) => {
        const transport = (key: string) => data.transports.find((t) => t.key === key);
        const stedi = transport('stedi'); const sftp = transport('sftp'); const manual = transport('download');
        return (
          <div className="bl-stack">
            <Alert
              type="info" showIcon title="Connection status"
              description={`Submission: ${stedi?.ok ? 'Stedi clearinghouse or manual upload' : 'Manual upload'} · Acknowledgments and remittances: manual import · Mode: ${data.settings.edi.usageIndicator === 'T' ? 'Test' : 'Production'}`}
            />
            <Card size="small" title="Claim submission">
              <Line name="Manual upload" state={manual?.ok === false ? 'off' : 'works'}>{manual?.message ?? 'Download the file, upload it to the payer or clearinghouse, then mark the batch as uploaded.'}</Line>
              <Line name="Stedi clearinghouse" state={stedi?.ok ? 'works' : 'off'} stateLabel={stedi?.ok ? 'Key present, untested' : undefined}>
                {stedi?.message} Not tested against the live service. Send a test batch before relying on it.
              </Line>
              <Line name="SFTP" state="none" stateLabel="Not available">{sftp?.message ?? 'SFTP is not available.'}</Line>
              <Line name="Portal, paper CMS-1500, invoice" state="works" stateLabel="Manual">Submit the claim outside SupportSync, then record the submission with the payer confirmation number.</Line>
            </Card>
            <Card size="small" title="Acknowledgments and remittances">
              <Line name="999, 277CA, and 835" state="works" stateLabel="Manual import">Import each file under Batches or Remittances. A file can be imported once.</Line>
              <Line name="Automatic retrieval" state="none">Not available</Line>
              <Line name="Claim status (276/277)" state="simulated">Built-in simulator until a payer or clearinghouse connection is set up.</Line>
            </Card>
            <Card size="small" title="Eligibility (270/271)"><Eligibility /></Card>
            <Card size="small" title="Appeals">
              <Line name="Appeal packets" state="works" stateLabel="Print or save as PDF">Each follow-up item can create a packet. A person signs and submits it.</Line>
            </Card>
            <Identifiers data={data} canEdit={canEdit} />
            <Payers canEditPayer={can('payer.edit') && !readOnly} />
            <Card size="small" title="Not available">
              <ul className="bl-set-list">
                <li>Institutional claims (837I, UB-04)</li>
                <li>Electronic attachments (275)</li>
                <li>Live card processor (test processor only)</li>
                <li>Statement mailing service (mail file export only)</li>
                <li>Availity connection</li>
                <li>DHCS invoice spreadsheet export</li>
              </ul>
            </Card>
          </div>
        );
      }}
    </Loaded>
  );
}
