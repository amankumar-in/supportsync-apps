// What billing adds to other record pages: the charges and payments of a member (MemberMoney), the charge status on a note,
// units and charges on an authorization, and contracts and rates on a payer.
import { App, Button, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Facts, Nothing, Notice, Section, Status, type Situation } from '../../ui/Page';
import { blocking, findingSituation, warningsOf } from './chargeShared';
import { billingPost, useAll, useBillingRefresh } from './data';
import { Service } from './Service';
import { count, errorText, label, LoadError, Money, NotConfirmedTag, paths, PickTag, usePickLabel, type Coded } from './shared';
import type { Charge } from './types';
import { AskAdmin } from '../../platform/denied';

export { MemberBillingTab } from './MemberMoney';

const NoRole = ({ what }: { what: string }) => <Notice of={[{ tone: 'info', title: `Your role can’t see ${what}`, why: <AskAdmin /> }]} />;
const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));

// ----- Note: charge status -----
const CHARGE_WORDS: Record<string, string> = { ready: 'Ready to bill', encounter_only: 'Ready to report', on_claim: 'On a claim', paid: 'Paid', held: 'On hold', denied: 'Denied', non_billable: 'Not billable', written_off: 'Written off' };

/** What billing has made of a note, in one notice: what to fix first, each with its place, else where the charge stands. No amounts. */
export function NoteChargeBanner({ note }: { note: RecordRow }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const seeCharges = can('service_line.view');
  const charges = useRecords('service_line', { filters: [{ field: 'note_id', op: 'eq', value: note.id }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 5 }, seeCharges);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const signed = note.status === 'signed' || note.status === 'amended';
  if (!note.billable) return null;

  // People who do not work in billing see only that billing has the note; details stay with billing.
  if (!seeCharges) return note.service_line_id && signed ? <Notice of={[{ tone: 'info', title: 'This note is with billing', why: 'You’ll get a task if something needs fixing.' }]} /> : null;
  if (charges.isLoading) return <Skeleton active paragraph={{ rows: 1 }} title={false} className="ss-gap-bottom" />;
  if (charges.error) return <div className="ss-gap-bottom"><LoadError error={charges.error} onRetry={() => void charges.refetch()} title="Could not load charge" /></div>;

  const rows = (charges.data?.records ?? []) as Charge[];
  const create = async () => {
    setBusy(true); setRefused(null);
    try {
      const result = await billingPost<{ created: boolean; reason?: string; line?: { number: string } }>(`/charges/from-note/${note.id}`);
      if (result.created) message.success(`Charge ${result.line?.number ?? ''} created`); else setRefused(result.reason ?? 'No charge created');
      refresh();
    } catch (e) { setRefused(errorText(e)); }
    finally { setBusy(false); }
  };

  if (!rows.length) return signed ? <Notice of={[{ tone: 'warn', title: 'This signed note has no charge', why: refused ?? undefined, action: can('service_line.create') && <Button size="small" loading={busy} onClick={() => void create()}>Make charge</Button> }]} /> : null;
  const open = (charge: Charge) => <Link className="ant-btn ant-btn-default ant-btn-sm" to={charge.claim_id ? paths.claim(charge.claim_id) : `${paths.charges}?charge=${charge.id}`}>{charge.claim_id ? 'Claim' : 'Charge'}</Link>;
  return <Notice of={rows.flatMap((charge): Situation[] => {
    const found = [...blocking(charge), ...warningsOf(charge)].map((f) => findingSituation(charge, f, { canCorrect: false, onCorrect: () => undefined })); const name = `Charge ${charge.number}, ${(CHARGE_WORDS[charge.status] ?? '').toLowerCase()}`;
    return [...found, ...(found.length && charge.status === 'held' ? [] : [{ tone: charge.status === 'denied' ? 'warn' as const : 'info' as const, title: name, why: charge.status === 'non_billable' ? charge.non_billable_reason : undefined, action: open(charge) }])];
  })} />;
}

// ----- Payer: contracts and rates -----
export function PayerContractsTab({ payer }: { payer: RecordRow }) {
  const { can } = useMeta(); const seeContracts = can('payer_contract.view'); const seeRates = can('rate.view'); const day = agencyToday(); const q = useRecords('payer_contract', { filters: [{ field: 'payer_id', op: 'eq', value: payer.id }], sort: [{ field: 'effective_from', dir: 'desc' }], pageSize: 50 }, seeContracts); const list = q.data?.records ?? [];
  const ids = list.map((c) => c.id); const rates = useAll('rate', { filters: [{ field: 'contract_id', op: 'in', value: ids }], sort: [{ field: 'service_code', dir: 'asc' }] }, seeRates && ids.length > 0);
  if (!seeContracts) return <NoRole what="payer contracts" />; if (q.isLoading) return <Skeleton active paragraph={{ rows: 5 }} />; if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load contracts" />;
  if (!list.length) return <Nothing title="No contracts yet" action={can('payer_contract.create') && <Link className="ant-btn ant-btn-default" to={paths.setupAt('contracts')}>Add contract</Link>} />;
  return <div className="bl-tab">{list.map((c) => <Contract key={c.id} c={c} edit={can('payer_contract.edit')} rates={seeRates ? (rates.data ?? []).filter((r) => r.contract_id === c.id) : null} loading={rates.isLoading} error={rates.error} day={day} />)}</div>;
}
function Contract({ c, rates, loading, error, day, edit }: { c: RecordRow; rates: RecordRow[] | null; loading: boolean; error: unknown; day: string; edit: boolean }) {
  const pick = usePickLabel(); const on = (r: RecordRow) => text(r.effective_from).slice(0, 10) <= day && (!r.effective_to || text(r.effective_to).slice(0, 10) >= day); const now = (rates ?? []).filter(on); const more = (rates?.length ?? 0) - now.length;
  const filing = c.filing_rule === 'months_after_service_month' && c.filing_months ? `End of month ${text(c.filing_months)} after the month of service` : c.timely_filing_days ? `${count(Number(c.timely_filing_days), 'day')} after the service` : 'Not set';
  return (
    <Section title={text(c.name)} extra={<><PickTag list="active_status" value={c.status ?? 'active'} /> <Link to={paths.setupAt('contracts', c.id)}>{edit ? 'Edit' : 'Contract'}</Link></>}>
      {!c.terms_confirmed && <p><NotConfirmedTag /></p>}
      <Facts items={[['Program', label(c, 'program_id', 'All programs')], ['Dates', c.effective_to ? `${formatDate(c.effective_from)} to ${formatDate(c.effective_to)}` : `From ${formatDate(c.effective_from)}`], ['Unit rule', pick('unit_rule', c.unit_rule) || 'None'], ['Last day to file', filing], ['Authorization', c.auth_required ? 'Needed' : 'Not needed'], ['Claims', pick('claim_grouping', c.claim_grouping) || 'One claim per member per month']]} />
      {rates && (error ? <LoadError error={error} title="Could not load rates" /> : <DataTable<RecordRow> opens={null} rowKey="id" loading={loading} dataSource={now} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Rate', 'Staff']} locale={{ emptyText: <Nothing title="No current rates" /> }} columns={[
        { title: 'Service', key: 's', render: (_, r) => <><b><Service row={r as Coded} short /></b>{r.description ? <span className="bl-under">{text(r.description)}</span> : null}</> }, { title: 'Staff', key: 'c', render: (_, r) => pick('staff_classification', r.staff_classification) || 'Any' }, { title: 'Paid by', key: 'b', render: (_, r) => pick('payment_basis', r.payment_basis) }, { title: 'From', key: 'f', render: (_, r) => <span className="ss-keep">{formatDate(r.effective_from)}</span> }, { title: 'Rate', key: 'r', align: 'right', render: (_, r) => (Number(r.amount) > 0 ? <Money value={r.amount} strong /> : <Status tone="warn">No rate</Status>) },
      ]} />)}
      {more > 0 && <p className="bl-under">{count(more, 'earlier or later rate')} in Billing setup</p>}
    </Section>
  );
}
