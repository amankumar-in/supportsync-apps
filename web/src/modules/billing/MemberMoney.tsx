// The Charges and payments place of a member: what is open and what it waits for, what the plans paid, and what the member owes. The account of the member (MemberAccountPage)
// is the middle of it; this file gives it the work with the plans, and every charge, claim and entry under it. Precedents: the patient billing page of athenaOne and Tebra.
import { Button, Skeleton } from 'antd';
import { Fragment, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useAsked } from '../../lib/asked';
import { agencyToday, formatDate } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { AskAdmin } from '../../platform/denied';
import { FieldValue } from '../../platform/FieldValue';
import { RecordForm } from '../../platform/RecordForm';
import { Band, Nones, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { Nothing, Notice, Panel } from '../../ui/Page';
import { Said } from '../../ui/ListBar';
import { caseWithin, ListCase, useListCase } from '../members/ListCase';
import { useAll, useBilling, useBillingRefresh } from './data';
import { mayAccount, MemberAccount } from './MemberAccountPage';
import { Some, type MoneyAround } from './moneyParts';
import { Service } from './Service';
import { codeText, label, LoadError, Money, money, paths, usePhone, usePickLabel } from './shared';
import type { Charge, Claim } from './types';
import '../../styles/member-money.css';

interface Balance { payer: { billed: number; paid: number; owes: number } | null }
interface LedgerLine { id: string; kind: 'charge' | 'entry'; date: string; number: string | null; chargeNumber: string | null; claimId: string | null; type: string; description: string; amount: number; balance: number; by: string | null }

const days = (from: unknown, to: unknown) => (from ? `${formatDate(from)}${to && to !== from ? ` to ${formatDate(to)}` : ''}` : 'no date');
const sum = <T,>(rows: T[], of: (r: T) => unknown) => rows.reduce((n, r) => n + Number(of(r) ?? 0), 0);
const since = (ever: number | undefined, now: number) => (ever !== undefined && Math.abs(ever - now) > 0.004 ? `${money(ever)} since the start` : undefined);
const decision = (c: Claim) => (c as { payer_decision?: string | null }).payer_decision ?? null;
const refusedByPlan = (c: Claim) => c.status === 'adjudicated' && ['denied', 'not_paid'].includes(decision(c) ?? '');

interface Open { row: RowItem; weight: number; band?: { title: string; why: ReactNode; to: string; act: string } }
/** Where an open claim stands and what it waits for, in words. Lower weights are more pressing. */
function claimOpen(c: Claim, seeMoney: boolean): Open {
  const to = paths.claim(c.id); const plan = label(c, 'payer_id', 'the plan'); const end = seeMoney ? money(c.balance ?? c.total_charge) : undefined; const about = `Services ${days(c.service_from, c.service_to)}`;
  const say = (weight: number, waits: string, tone: RowItem['tone'], icon: RowItem['icon'], band?: Open['band']): Open => ({ weight, band, row: { key: c.id, icon, tone, title: `Claim ${c.number}`, note: `${waits} ${about}.`, end, to } });
  if (c.status === 'rejected') return say(0, 'Rejected. Correct it and send it again.', 'coral', 'warning', { title: `Claim ${c.number} was rejected`, why: `${plan} did not take it in. Open it to see why, correct it and send it again.`, to, act: 'Open the claim' });
  if (refusedByPlan(c)) return say(1, 'Denied. Correct it, appeal it or close it.', 'coral', 'warning', { title: `${plan} did not pay claim ${c.number}`, why: 'Open it to see the reason, then correct it, appeal it or close it.', to, act: 'Open the claim' });
  if (c.status === 'adjudicated') return say(3, decision(c) === 'partly_paid' ? 'Paid in part. See what is still open.' : 'Answered by the plan. See what is still open.', 'warn', 'info');
  if (c.status === 'draft') return say(4, 'Draft. It waits to be checked and approved.', 'warn', 'edit');
  if (c.status === 'approved') return say(5, 'Approved. It waits to be sent.', 'warn', 'send');
  if (c.status === 'submitted') return say(7, `Sent ${formatDate(c.submitted_at)}. It waits for ${plan} to take it in.`, 'info', 'clock');
  return say(8, `${plan} has it. It waits for the payment.`, 'info', 'clock');
}
/** Why a charge is held. With several reasons the server says “Other” and writes them out: the first is said here, the charge has them all. */
const holdWords = (r: Charge, reason: string) => { if (r.hold_reason !== 'other' || !r.hold_detail) return reason; const [first, more] = r.hold_detail.split(/\.\s+/); return `${first}${more ? ', and there is more' : ''}`; };
function chargeOpen(r: Charge, reason: string, seeMoney: boolean): Open {
  const to = `${paths.charges}?tab=all&charge=${r.id}`; const row = { key: r.id, title: `Charge ${r.number}`, end: seeMoney ? money(r.charge) : undefined, to }; const day = `Service of ${formatDate(r.service_date)}.`;
  if (r.status === 'held') return { weight: 2, row: { ...row, icon: 'lock', tone: 'coral', note: `On hold: ${reason.replace(/\.$/, '') || 'see the charge'}. ${day}` }, band: { title: `Charge ${r.number} is on hold`, why: `${reason ? `${reason.replace(/\.$/, '')}. ` : ''}It can’t be billed until this is put right.`, to, act: 'Open the charge' } };
  return { weight: 6, row: { ...row, icon: 'billing', tone: 'info', note: `${r.status === 'encounter_only' ? 'Ready to report.' : 'Ready to bill. It goes on the next claim.'} ${day}` } };
}

export function MemberBillingTab({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const pick = usePickLabel(); const id = member.id; const name = String(member.preferred_name || member.first_name || 'The member');
  const seeCharges = can('service_line.view'); const seeClaims = can('claim.view'); const seeMoney = can('rate.view'); const seeLedger = seeMoney && can('billing_transaction.view');
  const mine = [{ field: 'member_id', op: 'eq' as const, value: id }]; const year = `${agencyToday().slice(0, 4)}-01-01`;
  const lines = useAll<Charge>('service_line', { filters: [...mine, { field: 'status', op: 'in', value: ['held', 'ready', 'encounter_only'] }], sort: [{ field: 'service_date', dir: 'asc' }] }, seeCharges);
  const claims = useAll<Claim>('claim', { filters: mine, sort: [{ field: 'service_from', dir: 'desc' }] }, seeClaims); const some = useRecords('service_line', { filters: mine, pageSize: 1 }, seeCharges);
  const balance = useBilling<Balance>(['member-balance', id], `/members/${id}/balance`, { enabled: seeCharges });
  if (!seeCharges && !seeClaims && !mayAccount(can)) return <Notice of={[{ tone: 'info', title: 'Your role can’t see billing', why: <AskAdmin /> }]} />;
  if (lines.isLoading || claims.isLoading || some.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;

  const failed = lines.error ?? claims.error ?? some.error; const all = claims.data ?? [];
  const pending = all.filter((c) => !c.voided_at && (['draft', 'approved', 'submitted', 'accepted', 'rejected'].includes(c.status) || (c.status === 'adjudicated' && (refusedByPlan(c) || (seeMoney ? Number(c.balance ?? 0) > 0.004 : decision(c) === 'partly_paid')))));
  const open = [...pending.map((c) => claimOpen(c, seeMoney)), ...(lines.data ?? []).filter((r) => !r.voided_at && !r.claim_id).map((r) => chargeOpen(r, holdWords(r, pick('hold_reason', r.hold_reason)), seeMoney))].sort((a, b) => a.weight - b.weight);
  const first = open[0]?.band; const rest = first ? open.slice(1) : open; const none = !all.length && !some.data?.total;
  const p = balance.data?.payer; const sentNow = all.filter((c) => c.submitted_at && c.submitted_at >= year && !['voided', 'superseded'].includes(c.status)); const paidNow = all.filter((c) => c.paid_on && c.paid_on >= year);
  // Three zeros say nothing: then it is one line under what is open, and without anything open no part at all, so that it never stands beside what the member owes as if nothing were owed.
  const zero = seeMoney && !none && !failed && !balance.isLoading && (seeClaims || Boolean(p)) && [sum(sentNow, (c) => c.total_charge), sum(paidNow, (c) => c.total_paid), p?.billed, p?.paid, p?.owes].every((v) => Math.abs(Number(v ?? 0)) < 0.005); const still = zero && <p className="mm-line mm-after">Nothing was billed to a health plan so far.</p>;
  const work: MoneyAround = {
    band: first && <Band mark={<Icon name="warning" size={24} />} title={first.title} actions={<Link className="ant-btn ant-btn-primary" to={first.to}>{first.act}</Link>}>{first.why}</Band>,
    figures: seeMoney && !none && !zero ? [
      ...(seeClaims ? [{ key: 'b', label: 'Billed this year', value: money(sum(sentNow, (c) => c.total_charge)), note: since(p?.billed, sum(sentNow, (c) => c.total_charge)) }, { key: 'p', label: 'Plans paid this year', value: money(sum(paidNow, (c) => c.total_paid)), note: since(p?.paid, sum(paidNow, (c) => c.total_paid)) }] : p ? [{ key: 'b', label: 'Billed to plans', value: money(p.billed) }, { key: 'p', label: 'Paid by plans', value: money(p.paid) }] : []),
      ...(p ? [{ key: 'o', label: 'Plans owe', value: money(p.owes) }] : []),
    ] : [],
    open: failed ? <Panel title="Open now"><LoadError error={failed} onRetry={() => { void lines.refetch(); void claims.refetch(); void some.refetch(); }} title="Could not load what is open" /></Panel>
      : !seeCharges && !seeClaims ? null
      : rest.length ? <Panel title={first ? 'Also open' : 'Open now'} count={rest.length}><Some label={first ? 'Also open' : 'Open now'} items={rest.map((o) => o.row)} />{still}</Panel>
      : none ? <Panel title="Nothing is billed yet"><p className="mm-line">A charge is made when a billable note about {name} is signed.</p><p className="mm-ways mm-after"><Link className="ant-btn ant-btn-default" to={memberAddress(id, 'notes')}>See the notes</Link></p></Panel>
      : !first && !zero && <Panel title="With health plans"><p className="mm-line">Nothing is open. Every charge is billed, and every claim is answered.</p></Panel>,
    after: <>
      {!none && <Lists id={id} seeCharges={seeCharges} seeClaims={seeClaims} seeMoney={seeMoney} seeLedger={seeLedger} claims={all} />}
      <Medicare id={id} name={name} />
    </>,
  };
  return <MemberAccount id={id} around={work} name={name} />;
}

/** Every charge, claim and entry, for the person who looks something up. */
function Lists({ id, seeCharges, seeClaims, seeMoney, seeLedger, claims }: { id: string; seeCharges: boolean; seeClaims: boolean; seeMoney: boolean; seeLedger: boolean; claims: Claim[] }) {
  const pick = usePickLabel(); const phone = usePhone(); const chosen = useListCase(id); const [entries, setEntries] = useState(false);
  const charges = useRecords('service_line', { filters: [{ field: 'member_id', op: 'eq', value: id }], within: caseWithin(chosen), sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 100 }, seeCharges);
  const ledger = useBilling<{ lines: LedgerLine[] }>(['member-ledger', id], `/members/${id}/ledger`, { enabled: seeLedger && entries });
  const claimWord = (c: Claim) => (decision(c) && ['adjudicated', 'closed'].includes(c.status) ? pick('claim_decision', decision(c)) : pick('claim_status', c.status)); const held = (r: Charge) => (r.status === 'held' && r.hold_reason ? pick('hold_reason', r.hold_reason) : null);
  const says = (...parts: unknown[]) => parts.filter(Boolean).map(String).join(', '); const amount = (v: unknown) => (seeMoney && v !== null && v !== undefined ? money(v) : undefined);
  /** On a phone the lists are rows: the day, what it is and how it stands, and what is open. */
  const chargeRow = (r: Charge): RowItem => ({ key: r.id, title: formatDate(r.service_date), note: says(r.number, codeText(r), pick('line_status', r.status), held(r)), end: amount(r.balance ?? r.charge), to: `${paths.charges}?tab=all&charge=${r.id}` });
  const claimRow = (c: Claim): RowItem => ({ key: c.id, title: days(c.service_from, c.service_to), note: says(c.number, label(c, 'payer_id', ''), claimWord(c)), end: amount(c.balance ?? c.total_charge), to: paths.claim(c.id) });
  const amounts = (key: 'charge' | 'paid' | 'balance', title: string) => ({ title, key, align: 'right' as const, render: (_: unknown, r: Charge) => <Money value={r[key]} strong={key === 'balance'} /> });
  return (
    <>
      {seeCharges && <Panel title="All charges" count={charges.data?.total} extra={<Link to={`${paths.charges}?member=${id}`}>Open in Billing</Link>}>
        <ListCase memberId={id} />
        {charges.error ? <LoadError error={charges.error} onRetry={() => void charges.refetch()} title="Could not load charges" /> : phone && charges.data?.records.length ? <Some label="All charges" items={(charges.data.records as Charge[]).map(chargeRow)} /> : <DataTable<Charge> opens={{ to: (r) => `${paths.charges}?tab=all&charge=${r.id}` }} rowKey="id" loading={charges.isLoading} dataSource={(charges.data?.records ?? []) as Charge[]} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Service', 'Status', 'Balance']} locale={{ emptyText: <Nothing title="No charges for this case" /> }} columns={[
          { title: 'Charge', key: 'n', render: (_, r) => <b className="ss-keep">{r.number}</b> }, { title: 'Service', key: 's', render: (_, r) => <><span className="ss-keep">{formatDate(r.service_date)}</span><span className="bl-under"><Service row={r} short /></span></> }, { title: 'Units', key: 'u', align: 'right', dataIndex: 'units' },
          { title: 'Status', key: 't', render: (_, r) => <>{pick('line_status', r.status)}{held(r) && <span className="bl-under">{held(r)}</span>}</> }, { title: 'Claim', key: 'c', render: (_, r) => (r.claim_id ? <Link to={paths.claim(r.claim_id)}>{label(r, 'claim_id', 'Claim')}</Link> : 'None') }, ...(seeMoney ? [amounts('charge', 'Amount'), amounts('paid', 'Paid'), amounts('balance', 'Balance')] : []),
        ]} />}
      </Panel>}
      {seeClaims && <Panel title="All claims" count={claims.length} extra={<Link to={`${paths.claims}?member=${id}`}>Open in Billing</Link>}>
        {claims.length === 0 ? <p className="mm-line">No claim was made yet.</p> : phone ? <Some label="All claims" items={claims.map(claimRow)} /> : <DataTable<Claim> opens={{ to: (r) => paths.claim(r.id) }} rowKey="id" dataSource={claims} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Services', 'Status', 'Balance']} columns={[
          { title: 'Claim', key: 'n', render: (_, r) => <b className="ss-keep">{r.number}</b> }, { title: 'Payer', key: 'p', render: (_, r) => <span className="bl-payer">{label(r, 'payer_id', 'None')}</span> }, { title: 'Services', key: 's', render: (_, r) => <span className="ss-keep">{days(r.service_from, r.service_to)}</span> }, { title: 'Status', key: 't', render: (_, r) => claimWord(r) }, { title: 'Sent', key: 'd', render: (_, r) => (r.submitted_at ? formatDate(r.submitted_at) : 'Not sent') },
          ...(seeMoney ? [{ title: 'Billed', key: 'b', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.total_charge} /> }, { title: 'Paid', key: 'a', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.total_paid} /> }, { title: 'Balance', key: 'l', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.balance} strong /> }] : []),
        ]} />}
      </Panel>}
      {seeLedger && <Panel title="Every entry" extra={<Button size="small" type="link" aria-expanded={entries} onClick={() => setEntries(!entries)}>{entries ? 'Hide' : 'Show'}</Button>}>
        {!entries ? <p className="mm-line">Each charge, payment and adjustment by day, with the balance after it.</p> : ledger.error ? <LoadError error={ledger.error} onRetry={() => void ledger.refetch()} title="Could not load entries" /> : <DataTable<LedgerLine> opens={null} rowKey="id" loading={ledger.isLoading} dataSource={ledger.data?.lines ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Type', 'Amount', 'Balance']} locale={{ emptyText: <Nothing title="No entries yet" /> }} columns={[
          { title: 'Date', key: 'd', render: (_, r) => <b className="ss-keep">{formatDate(r.date)}</b> }, { title: 'Charge or claim', key: 'e', render: (_, r) => (r.kind === 'charge' ? <Link to={`${paths.charges}?tab=all&charge=${r.id}`}>{r.number}</Link> : <>{r.claimId ? <Link to={paths.claim(r.claimId)}>{r.number ?? 'Claim'}</Link> : r.number}<span className="bl-under">{r.chargeNumber}</span></>) },
          { title: 'Type', key: 't', render: (_, r) => <span className="bl-needs">{r.kind === 'charge' ? 'Charge' : pick('billing_tx_type', r.type)}{r.description && <span className="bl-under">{r.description}</span>}{r.by && <span className="bl-under">{r.by}</span>}</span> }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} /> }, { title: 'Balance', key: 'b', align: 'right', render: (_, r) => <Money value={r.balance} strong /> },
        ]} />}
      </Panel>}
    </>
  );
}

// ----- Two papers Medicare asks for -----
const PAPERS = [
  { object: 'monthly_service_setup', add: 'initiation', title: 'Monthly services for Medicare', button: 'Add the first visit', what: 'CHI and PIN are monthly help that Medicare pays. They need a first visit with a doctor and the member’s consent.' },
  { object: 'abn_notice', add: 'notice', title: 'Notices that Medicare may not pay', button: 'Add a notice', what: 'The Advance Beneficiary Notice (ABN): the member chose on paper whether to get a service that Medicare may not pay.' },
] as const;
function Medicare({ id, name }: { id: string; name: string }) {
  const { can } = useMeta(); const filters = [{ field: 'member_id', op: 'eq' as const, value: id }];
  const setups = useRecords('monthly_service_setup', { filters, pageSize: 200 }, can('monthly_service_setup.view')); const notices = useRecords('abn_notice', { filters, pageSize: 200 }, can('abn_notice.view')); const parts = [{ ...PAPERS[0], q: setups }, { ...PAPERS[1], q: notices }].filter((p) => can(`${p.object}.view`));
  const empty = parts.filter((p) => p.q.data && !p.q.data.records.length);
  return (
    <>
      {parts.filter((p) => !empty.includes(p)).map((p) => <Papers key={p.object} p={p} rows={p.q.data?.records} error={p.q.error} again={() => void p.q.refetch()} />)}
      <Nones items={empty.map((p) => ({ key: p.object, icon: 'file', title: p.title, note: `None for ${name}. ${p.what}`, action: can(`${p.object}.create`) && <AddPaper p={p} /> }))} />
      {parts.map((p) => <PaperForm key={p.object} p={p} id={id} again={() => void p.q.refetch()} />)}
    </>
  );
}
type Paper = (typeof PAPERS)[number];
function AddPaper({ p }: { p: Paper }) { const open = useAsked(p.add)[2]; return <Button size="small" onClick={open}>{p.button}</Button>; }
function PaperForm({ p, id, again }: { p: Paper; id: string; again: () => void }) {
  const { can } = useMeta(); const refresh = useBillingRefresh(); const [on, close] = useAsked(p.add);
  return can(`${p.object}.create`) ? <RecordForm object={p.object} open={on} defaults={{ member_id: id }} onClose={close} onSaved={() => { refresh(); again(); }} /> : null;
}
function Papers({ p, rows, error, again }: { p: Paper; rows?: RecordRow[]; error: unknown; again: () => void }) {
  const { can, field } = useMeta(); const refresh = useBillingRefresh(); const [edit, setEdit] = useState<RecordRow | null>(null); const mayEdit = can(`${p.object}.edit`); const monthly = p.object === 'monthly_service_setup';
  const say = (r: RecordRow, key: string) => { const f = field(p.object, key); return f && r[key] ? <FieldValue field={f} record={r} compact /> : null; };
  const item = (r: RecordRow): RowItem => {
    const bits = (monthly ? [r.practitioner_id && <>With {say(r, 'practitioner_id')}</>, r.consent_on ? <>consent {formatDate(r.consent_on)} {say(r, 'consent_form')}</> : 'no consent recorded', r.end_date && <>ended {formatDate(r.end_date)}</>] : [say(r, 'option_chosen'), r.signed_on ? `signed ${formatDate(r.signed_on)}` : 'not signed', r.valid_until && `valid through ${formatDate(r.valid_until)}`]) as ReactNode[];
    return { key: r.id, day: String(monthly ? r.initiating_visit_on : r.given_on).slice(0, 10), title: monthly ? say(r, 'family') ?? String(r.number) : String(r.service_description ?? r.service_code ?? r.number), note: <>{[String(r.number), !monthly && r.service_code, ...bits].filter(Boolean).map((x, i) => <Fragment key={i}>{i > 0 && ', '}{x as ReactNode}</Fragment>)}</>, ...(mayEdit ? { onClick: () => setEdit(r) } : { to: `/o/${p.object}/${r.id}` }) };
  };
  return (
    <Panel title={<Said words={p.what}>{p.title}</Said>} count={rows?.length} extra={can(`${p.object}.create`) && <AddPaper p={p} />}>
      {error ? <LoadError error={error} onRetry={again} /> : !rows ? <Skeleton active title={false} paragraph={{ rows: 2 }} /> : <Some label={p.title} items={rows.map(item)} />}
      <RecordForm object={p.object} open={Boolean(edit)} record={edit ?? undefined} onClose={() => setEdit(null)} onSaved={() => { refresh(); again(); }} />
    </Panel>
  );
}
