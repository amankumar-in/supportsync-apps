// On a payer's page: how eligibility questions reach this payer, what is missing, and a test check.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput } from '../../platform/FieldInput';
import { Facts, Nothing, Notice, Section } from '../../ui/Page';
import { act } from '../cards/data';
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
      setProblem(error instanceof ApiError && error.code === 'manual_check' && !error.details.setup ? 'Manual-check payer. No connection to test.' : errorText(error, 'Could not send test check.'));
    } finally { setBusy(false); }
  };
  const close = () => { setOpen(false); setResult(null); setProblem(null); };

  return (
    <>
      <Button data-saves onClick={() => setOpen(true)}>Send test check</Button>
      <Modal title="Send test check" open={open} onCancel={close} width={result ? 960 : 480} destroyOnHidden footer={result ? <Button onClick={close}>Close</Button> : [<Button key="c" onClick={close}>Cancel</Button>, <Button key="s" type="primary" loading={busy} disabled={manual} onClick={() => void send()}>Send test check</Button>]}>
        {result ? <ResultCard named data={result} onRecheck={() => void send(true)} rechecking={busy} /> : <>
          <Notice of={[problem && { tone: 'bad', title: problem }, manual ? { tone: 'info', title: 'This payer is checked manually', why: 'There is no connection to test.' } : option?.simulated ? { tone: 'info', title: 'Nothing is sent to the payer', why: 'Answers are simulated for this agency.' } : payer.eligibility_test_mode ? { tone: 'info', title: 'Sent as a test message', why: 'It doesn’t verify coverage.' } : { tone: 'warn', title: 'This asks the payer about a real member', why: 'The check is kept in the member’s history.' }]} />
          <Form layout="vertical" onFinish={() => void send()} disabled={busy}>
            <Form.Item required label="Member" htmlFor="elig-test-member"><LookupInput id="elig-test-member" object="member" value={memberId ?? undefined} onChange={setMemberId} disabled={manual} /></Form.Item>
            <Form.Item required label="Date of service" htmlFor="elig-test-date"><DateInput id="elig-test-date" value={date ?? options.data?.today} onChange={setDate} disabled={manual} /></Form.Item>
          </Form></>}
      </Modal>
    </>
  );
}

interface Health { last_answer: string | null; checks_24h: number; failed_24h: number; failed_in_a_row: number; average_seconds: number | null }
export function PayerEligibilityTab({ payer }: { payer: RecordRow }) {
  const { can, option: label } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const options = useEligibilityOptions(); const [busy, setBusy] = useState(false); const health = useQuery({ queryKey: ['eligibility', 'health', payer.id], queryFn: () => act<Health>('get_payer_eligibility_health', { payer_id: payer.id }) });
  if (options.isLoading) return <Skeleton active paragraph={{ rows: 5 }} />; if (options.error || !options.data) return <Nothing title="This could not be loaded" action={<Button onClick={() => void options.refetch()}>Try again</Button>}>{errorText(options.error, '')}</Nothing>;
  const option = options.data.payers.find((p) => p.id === payer.id); const own = text(payer.eligibility_transport); const agency = !own || own === 'default'; const transport = option?.transport ?? (agency ? options.data.settings.transport : own); const missing = option ? missingFor(transport, payer) : []; const days = text(payer.eligibility_recheck_days); const portal = text(payer.provider_portal_url); const h = health.data; const live = transport !== 'simulator' && transport !== 'manual';
  const published = async () => { setBusy(true); try { const r = await act<{ filled: number; source: string; receiver_id_to_request: string | null }>('use_published_eligibility_rules', { payer_id: payer.id }); void message.success(r.receiver_id_to_request ? `Filled in. Request the receiver ID ${r.receiver_id_to_request} in Billing setup.` : 'Filled in', 8); await client.invalidateQueries(); } catch (e) { void message.info(errorText(e, 'This was not saved.')); } finally { setBusy(false); } };
  const picked = (list: string, key: string) => { const v = text(payer[key]); return v ? label(list, v)?.label ?? v : ''; };
  return (
    <>
      <Notice of={[!option && { tone: 'info', title: 'This payer is not in use' }, missing.length > 0 && { tone: 'warn', title: `Missing: ${missing.join(', ')}`, why: 'Edit the payer to add it.' }, live && h && h.failed_in_a_row >= Number(payer.eligibility_alert_after || 5) && { tone: 'bad', title: `The last ${count(h.failed_in_a_row, 'check')} had no answer`, why: 'An administrator has a task to fix the connection.' }]} />
      <Section title="Connection"><Facts items={[
        ['Method', `${transportLabel(transport)}${agency ? ' (agency setting)' : ''}`], !!text(payer.eligibility_transport_from) && ['Changes', `${picked('eligibility_transport', 'eligibility_transport_next')} from ${formatDate(text(payer.eligibility_transport_from))}`], !!text(payer.eligibility_fallback) && ['When there is no connection', picked('eligibility_transport', 'eligibility_fallback')], live && ['Messages', payer.eligibility_test_mode ? 'Test only' : 'Real'],
        ['Payer ID', text(payer.eligibility_payer_id) || text(payer.payer_id) || 'None'], ['Receiver ID', text(payer.edi_receiver_id) || 'None'], transport === 'caqh_core' && ['Address', text(payer.eligibility_endpoint) || 'Set on the server'], transport === 'caqh_core' && ['Credential name', text(payer.eligibility_credential_key) || 'None'], !!portal && ['Website', /^https?:\/\//.test(portal) ? <a key="p" href={portal} target="_blank" rel="noreferrer noopener">{portal.replace(/^https?:\/\//, '')}</a> : portal],
      ]} /></Section>
      {live && h && <Section title="Health"><Facts items={[['Last answer', h.last_answer ? formatDateTime(h.last_answer) : 'None yet'], ['Last 24 hours', `${count(h.checks_24h, 'check')}, ${h.failed_24h} without an answer`], h.average_seconds !== null && ['Usual time to an answer', `${h.average_seconds} seconds`]]} /></Section>}
      <Section title="What the payer accepts" extra={can('payer.edit') && /cencal/i.test(text(payer.name)) ? <Button size="small" loading={busy} onClick={() => void published()}>Fill in from the plan’s guide</Button> : undefined}><Facts items={[
        ['Details needed to find a member', picked('eligibility_search', 'eligibility_search') || 'Any available details'], ['Dates', [payer.eligibility_days_back !== null && payer.eligibility_days_back !== undefined && `${count(Number(payer.eligibility_days_back), 'day')} back`, payer.eligibility_days_ahead !== null && payer.eligibility_days_ahead !== undefined && `${count(Number(payer.eligibility_days_ahead), 'day')} ahead`].filter(Boolean).join(', ') || 'No limit entered'], ['Dependents', payer.eligibility_no_dependents ? 'Each member has a unique ID' : 'Dependents are checked under the subscriber'],
        ['Service types', text(payer.eligibility_service_types) || 'The agency’s own list'], ['Service types per inquiry', payer.eligibility_one_type ? 'One' : 'Several'], ['NPI sent', text(payer.eligibility_provider_npi) || 'The billing provider’s'], !!text(payer.eligibility_provider_number) && ['Provider number', text(payer.eligibility_provider_number)], ['Checks are valid for', `${count(Number(days || options.data.settings.recheckDays), 'day')}${days ? '' : ' (agency setting)'}`], ['Source', text(payer.eligibility_rules_source) || 'Not confirmed'],
      ]} /></Section>
    </>
  );
}
