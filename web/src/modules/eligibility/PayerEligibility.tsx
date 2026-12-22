// On a payer's page: how eligibility questions reach this payer, what is missing, and a test check.
import { CheckCircleFilled, ExportOutlined, SafetyCertificateOutlined, WarningFilled } from '@ant-design/icons';
import { Alert, Button, Descriptions, Form, Modal, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { recheck, runCheck, useEligibilityOptions, useEligibilityRefresh } from './data';
import { ResultCard } from './ResultCard';
import { count, errorText, transportLabel } from './shared';
import type { CheckResult } from './types';

const text = (value: unknown) => (value === null || value === undefined || value === '' ? '' : String(value));

/** What must be filled in on the payer for its kind of connection to work. */
function missingFor(transport: string, payer: RecordRow): string[] {
  const missing: string[] = [];
  if (transport === 'stedi' && !text(payer.eligibility_payer_id) && !text(payer.payer_id)) missing.push('Eligibility payer ID');
  if (transport === 'caqh_core') {
    if (!text(payer.eligibility_credential_key)) missing.push('Eligibility credential key');
    if (!text(payer.eligibility_payer_id) && !text(payer.payer_id)) missing.push('Eligibility payer ID');
  }
  if (transport === 'manual' && !text(payer.provider_portal_url)) missing.push('Provider portal URL');
  return missing;
}

export function SendTestCheckButton({ payer }: { payer: RecordRow }) {
  const { can } = useMeta();
  const options = useEligibilityOptions();
  const refresh = useEligibilityRefresh();
  const [open, setOpen] = useState(false);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [date, setDate] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [result, setResult] = useState<CheckResult | null>(null);
  if (!can('eligibility.run')) return null;
  const option = options.data?.payers.find((p) => p.id === payer.id);
  const manual = option?.manual ?? payer.eligibility_transport === 'manual';

  const send = async (again?: boolean) => {
    setProblem(null);
    if (!memberId) { setProblem('Member is required.'); return; }
    setBusy(true);
    try {
      const next = again && result ? await recheck(result.check.id) : await runCheck({ memberId, payerId: payer.id, serviceDate: date ?? undefined, force: true });
      setResult(next);
      refresh();
    } catch (error) {
      setProblem(error instanceof ApiError && error.code === 'manual_check' ? 'Manual-check payer. No connection to test.' : errorText(error, 'Could not send test check.'));
    } finally { setBusy(false); }
  };
  const close = () => { setOpen(false); setResult(null); setProblem(null); };

  return (
    <>
      <Button icon={<SafetyCertificateOutlined />} onClick={() => setOpen(true)}>Send test check</Button>
      <Modal
        title={`Send test check: ${text(payer.name) || 'payer'}`} open={open} onCancel={close} width={result ? 900 : 560} destroyOnHidden
        footer={result ? <Button onClick={close}>Close</Button> : [<Button key="c" onClick={close}>Cancel</Button>, <Button key="s" type="primary" loading={busy} disabled={manual} onClick={() => void send()}>Send test check</Button>]}
      >
        {result ? <ResultCard data={result} onRecheck={() => void send(true)} rechecking={busy} /> : (
          <Form layout="vertical" requiredMark={false} onFinish={() => void send()} disabled={busy}>
            {manual ? (
              <Alert type="info" showIcon className="ss-gap-bottom" title="Manual-check payer" description="No electronic connection to test." />
            ) : option?.simulated ? (
              <Alert type="warning" showIcon className="ss-gap-bottom" title="Simulated payer" description="Nothing is sent to the payer. Responses are fictional." />
            ) : (
              <Alert type="warning" showIcon className="ss-gap-bottom" title="Sends a real eligibility request" description="Select a member covered by this payer. The check is saved in the member’s history." />
            )}
            <Form.Item label="Member" htmlFor="elig-test-member"><LookupInput id="elig-test-member" object="member" value={memberId ?? undefined} onChange={setMemberId} disabled={manual} /></Form.Item>
            <Form.Item label="Date of service" htmlFor="elig-test-date"><DateInput id="elig-test-date" value={date ?? options.data?.today} onChange={setDate} disabled={manual} /></Form.Item>
            {problem && <Alert type="error" showIcon title={problem} role="alert" />}
          </Form>
        )}
      </Modal>
    </>
  );
}

export function PayerEligibilityTab({ payer }: { payer: RecordRow }) {
  const options = useEligibilityOptions();
  if (options.isLoading) return <Skeleton active paragraph={{ rows: 5 }} />;
  if (options.error || !options.data) return <Alert type="error" showIcon title="Could not load eligibility settings" description={errorText(options.error, 'Try again.')} action={<Button size="small" onClick={() => void options.refetch()}>Retry</Button>} />;
  const option = options.data.payers.find((p) => p.id === payer.id);
  const own = text(payer.eligibility_transport);
  const usesDefault = !own || own === 'default';
  const transport = option?.transport ?? (usesDefault ? options.data.settings.transport : own);
  const missing = missingFor(transport, payer);
  const days = text(payer.eligibility_recheck_days);
  const portal = text(payer.provider_portal_url);
  return (
    <div className="elig-stack">
      {!option && <Alert type="info" showIcon title="Inactive payer" />}
      {transport === 'simulator' && <Alert type="warning" showIcon title="Simulated responses" description="Change “How eligibility is checked” on this payer for a real connection." />}
      {transport === 'manual' && <Alert type="info" showIcon title="Manual checks" />}
      {missing.length > 0 ? (
        <Alert type="warning" showIcon icon={<WarningFilled />} title="Missing connection settings" description={<ul className="elig-list">{missing.map((m) => <li key={m}>{m}</li>)}</ul>} />
      ) : transport !== 'simulator' && transport !== 'manual' ? (
        <Alert type="success" showIcon icon={<CheckCircleFilled />} title="Connection settings complete" description="Use “Send test check” to confirm the connection." />
      ) : null}
      <Descriptions
        size="small" layout="vertical" colon={false} column={{ xs: 1, sm: 2 }}
        items={[
          { key: 'how', label: 'Connection', children: <span>{transportLabel(transport)}{usesDefault ? <Typography.Text type="secondary"> (agency default)</Typography.Text> : null}</span> },
          { key: 'id', label: 'Eligibility payer ID', children: text(payer.eligibility_payer_id) || (text(payer.payer_id) ? `${text(payer.payer_id)} (claims payer ID)` : 'None') },
          { key: 'receiver', label: 'Receiver ID', children: text(payer.edi_receiver_id) || 'None' },
          ...(transport === 'caqh_core' ? [
            { key: 'endpoint', label: 'Endpoint', children: text(payer.eligibility_endpoint) || 'Set on server' },
            { key: 'cred', label: 'Credential key', children: text(payer.eligibility_credential_key) || 'None' },
          ] : []),
          { key: 'days', label: 'Verification window', children: `${count(Number(days || options.data.settings.recheckDays), 'day')}${days ? '' : ' (agency default)'}` },
          { key: 'portal', label: 'Provider portal', children: portal ? (/^https?:\/\//.test(portal) ? <a href={portal} target="_blank" rel="noreferrer noopener">{portal.replace(/^https?:\/\//, '')} <ExportOutlined /></a> : portal) : 'None' },
        ]}
      />
      <Typography.Text type="secondary">Edit the payer to change these settings. No passwords are stored here.</Typography.Text>
    </div>
  );
}
