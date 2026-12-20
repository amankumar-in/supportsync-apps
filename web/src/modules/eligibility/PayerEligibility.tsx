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
import { errorText, transportLabel } from './shared';
import type { CheckResult } from './types';

const text = (value: unknown) => (value === null || value === undefined || value === '' ? '' : String(value));

/** What must be filled in on the payer for its kind of connection to work. */
function missingFor(transport: string, payer: RecordRow): string[] {
  const missing: string[] = [];
  if (transport === 'stedi' && !text(payer.eligibility_payer_id) && !text(payer.payer_id)) missing.push('Payer ID (eligibility): the ID the clearinghouse uses for this payer.');
  if (transport === 'caqh_core') {
    if (!text(payer.eligibility_credential_key)) missing.push('Eligibility sign-in name: the short name SupportSync gave this connection.');
    if (!text(payer.eligibility_payer_id) && !text(payer.payer_id)) missing.push('Payer ID (eligibility).');
  }
  if (transport === 'manual' && !text(payer.provider_portal_url)) missing.push('Provider portal: the web address staff use to look members up.');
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
    if (!memberId) { setProblem('Choose a member to ask about.'); return; }
    setBusy(true);
    try {
      const next = again && result ? await recheck(result.check.id) : await runCheck({ memberId, payerId: payer.id, serviceDate: date ?? undefined, force: true });
      setResult(next);
      refresh();
    } catch (error) {
      setProblem(error instanceof ApiError && error.code === 'manual_check' ? 'This payer is checked by hand, so there is no connection to test.' : errorText(error, 'The test check could not be sent.'));
    } finally { setBusy(false); }
  };
  const close = () => { setOpen(false); setResult(null); setProblem(null); };

  return (
    <>
      <Button icon={<SafetyCertificateOutlined />} onClick={() => setOpen(true)}>Send test check</Button>
      <Modal
        title={`Send a test eligibility check to ${text(payer.name) || 'this payer'}`} open={open} onCancel={close} width={result ? 900 : 560} destroyOnHidden
        footer={result ? <Button onClick={close}>Close</Button> : [<Button key="c" onClick={close}>Cancel</Button>, <Button key="s" type="primary" loading={busy} disabled={manual} onClick={() => void send()}>Send test check</Button>]}
      >
        {result ? <ResultCard data={result} onRecheck={() => void send(true)} rechecking={busy} /> : (
          <Form layout="vertical" requiredMark={false} onFinish={() => void send()} disabled={busy}>
            {manual ? (
              <Alert type="info" showIcon className="ss-gap-bottom" title="This payer is checked by hand" description="There is no electronic connection to test. Staff look members up on the payer’s portal and record what they see." />
            ) : option?.simulated ? (
              <Alert type="warning" showIcon className="ss-gap-bottom" title="This payer is answered by the simulator" description="The test shows that SupportSync can build the question and read an answer. Nothing is sent to the payer, and the answer is fictional." />
            ) : (
              <Alert type="warning" showIcon className="ss-gap-bottom" title="This sends a real question to the payer" description="Choose a member who is covered by this payer. The check is saved in the member’s history like any other." />
            )}
            <Form.Item label="Member to ask about" htmlFor="elig-test-member" extra="The check is saved in this member’s history."><LookupInput id="elig-test-member" object="member" value={memberId ?? undefined} onChange={setMemberId} disabled={manual} /></Form.Item>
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
  if (options.error || !options.data) return <Alert type="error" showIcon title="Could not load the eligibility settings" description={errorText(options.error, 'Please try again.')} action={<Button size="small" onClick={() => void options.refetch()}>Try again</Button>} />;
  const option = options.data.payers.find((p) => p.id === payer.id);
  const own = text(payer.eligibility_transport);
  const usesDefault = !own || own === 'default';
  const transport = option?.transport ?? (usesDefault ? options.data.settings.transport : own);
  const missing = missingFor(transport, payer);
  const days = text(payer.eligibility_recheck_days);
  const portal = text(payer.provider_portal_url);
  return (
    <div className="elig-stack">
      {!option && <Alert type="info" showIcon title="This payer is not active, so it is not offered when checking coverage." />}
      {transport === 'simulator' && <Alert type="warning" showIcon title="Checks for this payer are answered by the simulator" description="Answers are fictional and nothing leaves SupportSync. Change “How eligibility is checked” on this payer when a real connection is ready." />}
      {transport === 'manual' && <Alert type="info" showIcon title="Staff check this payer by hand" description="They look the member up on the payer’s portal and record what they saw, with a note saying what they looked at." />}
      {missing.length > 0 ? (
        <Alert type="warning" showIcon icon={<WarningFilled />} title="Something is missing for this connection" description={<ul className="elig-list">{missing.map((m) => <li key={m}>{m}</li>)}</ul>} />
      ) : transport !== 'simulator' && transport !== 'manual' ? (
        <Alert type="success" showIcon icon={<CheckCircleFilled />} title="Everything this page can see is filled in" description="Sign-in details are kept on the server and are not shown here. Use “Send test check” to confirm the connection works." />
      ) : null}
      <Descriptions
        size="small" layout="vertical" colon={false} column={{ xs: 1, sm: 2 }}
        items={[
          { key: 'how', label: 'How questions reach this payer', children: <span>{transportLabel(transport)}{usesDefault ? <Typography.Text type="secondary"> (your agency’s default)</Typography.Text> : null}</span> },
          { key: 'id', label: 'Payer ID sent', children: text(payer.eligibility_payer_id) || (text(payer.payer_id) ? `${text(payer.payer_id)} (the claims payer ID is used)` : 'Not set') },
          { key: 'receiver', label: 'Receiver ID', children: text(payer.edi_receiver_id) || 'Not set' },
          ...(transport === 'caqh_core' ? [
            { key: 'endpoint', label: 'Web address of the payer’s connection', children: text(payer.eligibility_endpoint) || 'Set on the server' },
            { key: 'cred', label: 'Sign-in name', children: text(payer.eligibility_credential_key) || 'Not set' },
          ] : []),
          { key: 'days', label: 'Coverage counts as verified for', children: `${days || options.data.settings.recheckDays} days${days ? '' : ' (your agency’s default)'}` },
          { key: 'portal', label: 'Provider portal', children: portal ? (/^https?:\/\//.test(portal) ? <a href={portal} target="_blank" rel="noreferrer noopener">{portal.replace(/^https?:\/\//, '')} <ExportOutlined /></a> : portal) : 'Not set' },
        ]}
      />
      <Typography.Text type="secondary">To change any of this, select Edit and open “Electronic connection”. Passwords are never kept on this page.</Typography.Text>
    </div>
  );
}
