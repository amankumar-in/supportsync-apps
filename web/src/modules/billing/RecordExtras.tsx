// What billing adds to other record pages: a Billing tab on a member, the charge status on a note,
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
import { billingPost, useAll, useBilling, useBillingRefresh } from './data';
import { RecordsCard } from './RecordsCard';
import { Service } from './Service';
import { count, errorText, label, LoadError, Money, money, NotConfirmedTag, paths, PickTag, usePickLabel, type Coded } from './shared';
import type { Charge, Claim } from './types';

const NoRole = ({ what }: { what: string }) => <Notice of={[{ tone: 'info', title: `Your role can’t see ${what}`, why: 'An administrator can give access.' }]} />;
const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));

// ----- Member: Billing tab -----
interface Balance { member_billing: boolean; balance: number; owed: number; unapplied: number; not_billable: number; payer: { billed: number; paid: number; owes: number } | null }
interface LedgerLine { id: string; kind: 'charge' | 'entry'; date: string; number: string | null; chargeNumber: string | null; claimId: string | null; type: string; description: string; amount: number; change: number; balance: number; by: string | null }
interface MemberLedger { balance: number; accountBalance: number; lines: LedgerLine[] }

/** Charges, claims and entries of one member. What the member owes is worked on the account; coverage has its own tab. */
export function MemberBillingTab({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const pick = usePickLabel(); const seeCharges = can('service_line.view'); const seeClaims = can('claim.view'); const showMoney = can('rate.view'); const seeLedger = showMoney && can('billing_transaction.view'); const mine = [{ field: 'member_id', op: 'eq' as const, value: member.id }];
  const charges = useRecords('service_line', { filters: mine, sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 100 }, seeCharges); const claims = useRecords('claim', { filters: mine, sort: [{ field: 'service_from', dir: 'desc' }], pageSize: 100 }, seeClaims);
  const balance = useBilling<Balance>(['member-balance', member.id], `/members/${member.id}/balance`, { enabled: seeCharges }).data; const ledger = useBilling<MemberLedger>(['member-ledger', member.id], `/members/${member.id}/ledger`, { enabled: seeLedger });
  if (!seeCharges && !seeClaims) return <NoRole what="billing" />;
  const p = balance?.payer; const amounts = (key: 'charge' | 'paid' | 'balance', title: string) => ({ title, key, align: 'right' as const, render: (_: unknown, r: Charge) => <Money value={r[key]} strong={key === 'balance'} /> });
  return (
    <div className="bl-tab">
      {balance && <div className="bl-totals"><Facts items={[p && ['Billed', money(p.billed)], p && ['Paid', money(p.paid)], p && ['Payers owe', <b key="p">{money(p.owes)}</b>], balance.member_billing && ['Member owes', <Link key="m" to={paths.memberAccount(member.id)}>{money(balance.owed)}</Link>], balance.member_billing && balance.unapplied > 0.004 && ['Member’s credit', money(balance.unapplied)]]} /></div>}
      {seeCharges && <Section title="Charges" count={charges.data?.total} extra={<Link to={`${paths.charges}?member=${member.id}`}>All charges</Link>}>
        {charges.error ? <LoadError error={charges.error} onRetry={() => void charges.refetch()} title="Could not load charges" /> : <DataTable<Charge> opens={{ to: (r) => `${paths.charges}?charge=${r.id}` }} rowKey="id" loading={charges.isLoading} dataSource={(charges.data?.records ?? []) as Charge[]} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Service', 'Status', 'Balance']} locale={{ emptyText: <Nothing title="No charges yet" /> }} columns={[
          { title: 'Charge', key: 'n', render: (_, r) => <b className="ss-keep">{r.number}</b> }, { title: 'Service', key: 's', render: (_, r) => <><span className="ss-keep">{formatDate(r.service_date)}</span><span className="bl-under"><Service row={r} short /></span></> }, { title: 'Units', key: 'u', align: 'right', dataIndex: 'units' },
          { title: 'Status', key: 't', render: (_, r) => <><PickTag list="line_status" value={r.status} />{r.status === 'held' && r.hold_reason && <span className="bl-under">{pick('hold_reason', r.hold_reason)}</span>}</> }, { title: 'Claim', key: 'c', render: (_, r) => (r.claim_id ? <Link to={paths.claim(r.claim_id)}>{label(r, 'claim_id', 'Claim')}</Link> : 'None') }, ...(showMoney ? [amounts('charge', 'Amount'), amounts('paid', 'Paid'), amounts('balance', 'Balance')] : []),
        ]} />}
      </Section>}
      {seeClaims && <Section title="Claims" count={claims.data?.total} extra={<Link to={`${paths.claims}?member=${member.id}`}>All claims</Link>}>
        {claims.error ? <LoadError error={claims.error} onRetry={() => void claims.refetch()} title="Could not load claims" /> : <DataTable<Claim> opens={{ to: (r) => paths.claim(r.id) }} rowKey="id" loading={claims.isLoading} dataSource={(claims.data?.records ?? []) as Claim[]} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Services', 'Status', 'Balance']} locale={{ emptyText: <Nothing title="No claims yet" /> }} columns={[
          { title: 'Claim', key: 'n', render: (_, r) => <b className="ss-keep">{r.number}</b> }, { title: 'Payer', key: 'p', render: (_, r) => <span className="bl-payer">{label(r, 'payer_id', 'None')}</span> }, { title: 'Services', key: 's', render: (_, r) => <span className="ss-keep">{formatDate(r.service_from)}{r.service_to && r.service_to !== r.service_from ? ` to ${formatDate(r.service_to)}` : ''}</span> }, { title: 'Status', key: 't', render: (_, r) => <PickTag list="claim_status" value={r.status} /> }, { title: 'Sent', key: 'd', render: (_, r) => (r.submitted_at ? formatDate(r.submitted_at) : 'Not sent') },
          ...(showMoney ? [{ title: 'Billed', key: 'b', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.total_charge} /> }, { title: 'Paid', key: 'a', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.total_paid} /> }, { title: 'Balance', key: 'l', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.balance} strong /> }] : []),
        ]} />}
      </Section>}
      {seeLedger && <Section title="Entries" count={ledger.data?.lines.length}>
        {ledger.error ? <LoadError error={ledger.error} onRetry={() => void ledger.refetch()} title="Could not load entries" /> : <DataTable<LedgerLine> opens={null} rowKey="id" loading={ledger.isLoading} dataSource={ledger.data?.lines ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Type', 'Amount', 'Balance']} locale={{ emptyText: <Nothing title="No entries yet" /> }} columns={[
          { title: 'Date', key: 'd', render: (_, r) => <b className="ss-keep">{formatDate(r.date)}</b> }, { title: 'Charge or claim', key: 'e', render: (_, r) => (r.kind === 'charge' ? <Link to={`${paths.charges}?tab=all&charge=${r.id}`}>{r.number}</Link> : <>{r.claimId ? <Link to={paths.claim(r.claimId)}>{r.number ?? 'Claim'}</Link> : r.number}<span className="bl-under">{r.chargeNumber}</span></>) },
          { title: 'Type', key: 't', render: (_, r) => <span className="bl-needs">{r.kind === 'charge' ? 'Charge' : pick('billing_tx_type', r.type)}{r.description && <span className="bl-under">{r.description}</span>}{r.by && <span className="bl-under">{r.by}</span>}</span> }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} /> }, { title: 'Balance', key: 'b', align: 'right', render: (_, r) => <Money value={r.balance} strong /> },
        ]} />}
      </Section>}
      <RecordsCard object="monthly_service_setup" title="CHI and PIN initiations" addText="Add initiation" empty="No initiations" filters={mine} defaults={{ member_id: member.id }} columns={['number', 'family', 'practitioner_id', 'initiating_visit_on', 'consent_on', 'consent_form', 'end_date']} />
      <RecordsCard object="abn_notice" title="Advance Beneficiary Notices" addText="Add notice" empty="No notices" filters={mine} defaults={{ member_id: member.id }} columns={['number', 'service_code', 'service_description', 'option_chosen', 'given_on', 'signed_on', 'valid_until']} />
    </div>
  );
}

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
  if (!seeCharges) return note.service_line_id && signed ? <Notice of={[{ tone: 'info', title: 'Billing has this note', why: 'You get a task if something is to be fixed.' }]} /> : null;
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

// ----- Authorization: the charges on it -----
/** The units and where it stands are at the top of the page (`AuthorizationStanding`), worked out by the server. Here are the charges behind them. */
export function AuthorizationUseTab({ authorization }: { authorization: RecordRow }) {
  const { can } = useMeta(); const see = can('service_line.view'); const q = useRecords('service_line', { filters: [{ field: 'authorization_id', op: 'eq', value: authorization.id }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 100 }, see);
  if (!see) return <NoRole what="charges" />; if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load charges" />;
  return (
    <Section title="Charges" count={q.data?.total}>
      <DataTable<Charge> opens={{ to: (r) => `${paths.charges}?charge=${r.id}` }} rowKey="id" loading={q.isLoading} dataSource={(q.data?.records ?? []) as Charge[]} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Service', 'Units', 'Status']} locale={{ emptyText: <Nothing title="No charges yet" /> }} columns={[
        { title: 'Charge', key: 'n', render: (_, r) => <b className="ss-keep">{r.number}</b> }, { title: 'Service', key: 's', render: (_, r) => <><span className="ss-keep">{formatDate(r.service_date)}</span><span className="bl-under"><Service row={r} short /></span></> }, { title: 'Status', key: 't', render: (_, r) => <PickTag list="line_status" value={r.status} /> },
        { title: 'Claim', key: 'c', render: (_, r) => (r.claim_id ? <Link to={paths.claim(r.claim_id)}>{label(r, 'claim_id', 'Claim')}</Link> : 'None') }, { title: 'Units', key: 'u', align: 'right', render: (_, r) => <>{r.units}{!r.auth_counted && <span className="bl-under">Not counted yet</span>}</> },
      ]} />
    </Section>
  );
}

// ----- Payer: contracts and rates -----
export function PayerContractsTab({ payer }: { payer: RecordRow }) {
  const { can } = useMeta(); const seeContracts = can('payer_contract.view'); const seeRates = can('rate.view'); const day = agencyToday(); const q = useRecords('payer_contract', { filters: [{ field: 'payer_id', op: 'eq', value: payer.id }], sort: [{ field: 'effective_from', dir: 'desc' }], pageSize: 50 }, seeContracts); const list = q.data?.records ?? [];
  const ids = list.map((c) => c.id); const rates = useAll('rate', { filters: [{ field: 'contract_id', op: 'in', value: ids }], sort: [{ field: 'service_code', dir: 'asc' }] }, seeRates && ids.length > 0);
  if (!seeContracts) return <NoRole what="payer contracts" />; if (q.isLoading) return <Skeleton active paragraph={{ rows: 5 }} />; if (q.error) return <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load contracts" />;
  if (!list.length) return <Nothing title="No contracts yet" action={can('payer_contract.create') && <Link className="ant-btn ant-btn-default" to={`${paths.setup}?tab=contracts`}>Add contract</Link>} />;
  return <div className="bl-tab">{list.map((c) => <Contract key={c.id} c={c} edit={can('payer_contract.edit')} rates={seeRates ? (rates.data ?? []).filter((r) => r.contract_id === c.id) : null} loading={rates.isLoading} error={rates.error} day={day} />)}</div>;
}
function Contract({ c, rates, loading, error, day, edit }: { c: RecordRow; rates: RecordRow[] | null; loading: boolean; error: unknown; day: string; edit: boolean }) {
  const pick = usePickLabel(); const on = (r: RecordRow) => text(r.effective_from).slice(0, 10) <= day && (!r.effective_to || text(r.effective_to).slice(0, 10) >= day); const now = (rates ?? []).filter(on); const more = (rates?.length ?? 0) - now.length;
  const filing = c.filing_rule === 'months_after_service_month' && c.filing_months ? `End of month ${text(c.filing_months)} after the month of service` : c.timely_filing_days ? `${count(Number(c.timely_filing_days), 'day')} after the service` : 'Not set';
  return (
    <Section title={text(c.name)} extra={<><PickTag list="active_status" value={c.status ?? 'active'} /> <Link to={`${paths.setup}?tab=contracts&contract=${c.id}`}>{edit ? 'Edit' : 'Contract'}</Link></>}>
      {!c.terms_confirmed && <p><NotConfirmedTag /></p>}
      <Facts items={[['Program', label(c, 'program_id', 'All programs')], ['Dates', c.effective_to ? `${formatDate(c.effective_from)} to ${formatDate(c.effective_to)}` : `From ${formatDate(c.effective_from)}`], ['Unit rule', pick('unit_rule', c.unit_rule) || 'None'], ['Last day to file', filing], ['Authorization', c.auth_required ? 'Needed' : 'Not needed'], ['Claims', pick('claim_grouping', c.claim_grouping) || 'One claim per member per month']]} />
      {rates && (error ? <LoadError error={error} title="Could not load rates" /> : <DataTable<RecordRow> opens={null} rowKey="id" loading={loading} dataSource={now} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Rate', 'Staff']} locale={{ emptyText: <Nothing title="No current rates" /> }} columns={[
        { title: 'Service', key: 's', render: (_, r) => <><b><Service row={r as Coded} short /></b>{r.description ? <span className="bl-under">{text(r.description)}</span> : null}</> }, { title: 'Staff', key: 'c', render: (_, r) => pick('staff_classification', r.staff_classification) || 'Any' }, { title: 'Paid by', key: 'b', render: (_, r) => pick('payment_basis', r.payment_basis) }, { title: 'From', key: 'f', render: (_, r) => <span className="ss-keep">{formatDate(r.effective_from)}</span> }, { title: 'Rate', key: 'r', align: 'right', render: (_, r) => (Number(r.amount) > 0 ? <Money value={r.amount} strong /> : <Status tone="warn">No rate</Status>) },
      ]} />)}
      {more > 0 && <p className="bl-under">{count(more, 'earlier or later rate')} in Billing setup</p>}
    </Section>
  );
}
