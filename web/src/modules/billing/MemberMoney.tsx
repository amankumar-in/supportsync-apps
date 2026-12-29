// The Charges and payments place of a member (design/member-pages, charges, add charge and correct claim): what a plan did not pay, what was billed and where that money stands, every charge as
// a line, and at the side what is not billed yet and what the member pays. The member's own account (MemberAccountPage) gives its cards when there is something in them; every claim and entry
// opens from "More actions". Precedents: the patient billing page of athenaOne and Tebra.
import { Button, Drawer, Select, Skeleton } from 'antd';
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
import { PlaceActions } from '../../platform/Places';
import { RecordForm } from '../../platform/RecordForm';
import { type RowItem } from '../../ui/Cards';
import { plainReason } from './plain-reasons';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Notice, Panel } from '../../ui/Page';
import { Said } from '../../ui/ListBar';
import { useSize } from '../../ui/size';
import { whole } from '../../ui/whole';
import { caseWithin, ListCase, useListCase } from '../members/ListCase';
import { useAll, useBilling, useBillingRefresh } from './data';
import { mayAccount, MemberAccount } from './MemberAccountPage';
import { AddChargePanel, CorrectClaimPanel } from './MemberChargePanels';
import { Some, type AccountParts, type MoneyAround } from './moneyParts';
import { useServiceName } from './Service';
import { label, LoadError, Money, money, paths, usePhone, usePickLabel } from './shared';
import type { Charge, Claim, ClaimDetail } from './types';
import '../../styles/member-money.css';
import '../../styles/member.css';
import '../../styles/charges-member.css';

interface LedgerLine { id: string; kind: 'charge' | 'entry'; date: string; number: string | null; chargeNumber: string | null; claimId: string | null; type: string; description: string; amount: number; balance: number; by: string | null }

const days = (from: unknown, to: unknown) => (from ? `${formatDate(from)}${to && to !== from ? ` to ${formatDate(to)}` : ''}` : 'no date');
const decision = (c: Claim) => (c as { payer_decision?: string | null }).payer_decision ?? null;
const refusedByPlan = (c: Claim) => c.status === 'adjudicated' && ['denied', 'not_paid'].includes(decision(c) ?? '');
const notPaid = (c: Claim) => c.status === 'rejected' || refusedByPlan(c);
/** The day without its year, while it is this year. */
const short = (v: unknown) => (String(v ?? '').slice(0, 4) === agencyToday().slice(0, 4) ? formatDate(v).replace(/, \d{4}$/, '') : formatDate(v));
/** Whole dollars without their zeros, as the figures of a place are read. */
const sum$ = (v: unknown) => money(v).replace(/\.00$/, '');
/** A word inside a sentence; a name that starts with capitals (ECM) keeps them. */
const lowerFirst = (t: string) => (/^[A-Z][a-z ]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
type State = 'waiting' | 'not_paid' | 'paid' | 'other';

export function MemberBillingTab({ member }: { member: RecordRow }) {
  const { can, object, option } = useMeta(); const pick = usePickLabel(); const nameOf = useServiceName(); const phone = useSize() === 'phone'; const id = member.id;
  const name = String(member.preferred_name || member.first_name || 'The member');
  const seeCharges = can('service_line.view'); const seeClaims = can('claim.view'); const seeMoney = can('rate.view'); const seeLedger = seeMoney && can('billing_transaction.view');
  const mine = [{ field: 'member_id', op: 'eq' as const, value: id }]; const chosen = useListCase(id);
  const lines = useAll<Charge>('service_line', { filters: mine, sort: [{ field: 'service_date', dir: 'desc' }] }, seeCharges);
  const shownLines = useRecords('service_line', { filters: mine, within: caseWithin(chosen), sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 200 }, seeCharges);
  const claims = useAll<Claim>('claim', { filters: mine, sort: [{ field: 'service_from', dir: 'desc' }] }, seeClaims);
  const notes = useRecords('note', { filters: mine, sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 200 }, can('note.view'));
  const all = claims.data ?? []; const bad = all.find((c) => !c.voided_at && notPaid(c));
  const detail = useBilling<ClaimDetail>(['claim', bad?.id ?? ''], `/claims/${bad?.id}`, { enabled: Boolean(bad) && seeClaims });
  const visits = useRecords('calendar_event', { filters: mine, sort: [{ field: 'start_at', dir: 'desc' }], pageSize: 200 }, seeCharges && can('calendar_event.view'));
  const [adding, stopAdding, add] = useAsked('charge'); const [correcting, setCorrecting] = useState<string | null>(null); const [drawer, setDrawer] = useState<'claims' | 'entries' | null>(null);
  const [tab, setTab] = useState<'all' | State>('all'); const [every, setEvery] = useState(false);
  const openFirst = useAsked('initiation')[2]; const openNotice = useAsked('notice')[2];
  if (!seeCharges && !seeClaims && !mayAccount(can)) return <Notice of={[{ tone: 'info', title: 'Your role can’t see billing', why: <AskAdmin /> }]} />;
  if (lines.isLoading || claims.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;

  const failed = lines.error ?? claims.error ?? shownLines.error;
  const typeList = object('note')?.fields.find((f) => f.key === 'type')?.picklist;
  const noteOf = (noteId: unknown) => (noteId ? notes.data?.records.find((n) => n.id === noteId) : undefined);
  // A line says what happened: the kind of the note, else the appointment, else how the contact took place. The code's own name is on the opened charge.
  const serviceWords = (r: Charge) => {
    const row = r as Charge & { note_id?: string | null; calendar_event_id?: string | null; is_outreach?: boolean | null; contact_method?: string | null };
    const n = noteOf(row.note_id); const said = (n && option(typeList, n.type)?.label) || String(visits.data?.records.find((v) => v.id === row.calendar_event_id)?.title ?? '');
    if (said) return said;
    const phoned = row.contact_method === 'phone'; const video = row.contact_method === 'video' || row.contact_method === 'telehealth';
    if (row.is_outreach) return phoned ? 'Outreach call' : 'Outreach';
    if (phoned || video) return phoned ? 'Phone call' : 'Video visit';
    const code = nameOf(r)?.replace(/\s*\([^)]*\)/g, '').split(',')[0]!.replace(/^Multidisciplinary t/, 'T');
    return code || r.charge_label || 'Service';
  };
  const claimOf = (r: Charge) => (r.claim_id ? all.find((c) => c.id === r.claim_id) : undefined);
  // A charge can be held for several reasons at once, and a task can ask for any one of them: all of them are said here. "Other" alone takes its words from the detail.
  const holdWhy = (r: Charge): string[] => {
    const many = (r as Charge & { hold_reasons?: string[] | null }).hold_reasons; const keys = [...new Set([r.hold_reason, ...(many ?? [])])].filter((k): k is string => Boolean(k));
    const named = keys.filter((k) => k !== 'other' || keys.length === 1).map((k) => (k === 'other' && r.hold_detail ? r.hold_detail.split(/\.\s+/)[0]! : pick('hold_reason', k)));
    return named.filter((w) => w && w !== 'None').map((w) => w.replace(/\.$/, ''));
  };
  const stand = (r: Charge): { state: State; words: string; why?: string } => {
    const c = claimOf(r);
    if (r.status === 'denied' || (c && notPaid(c))) return { state: 'not_paid', words: c?.status === 'rejected' ? 'Rejected' : 'Not paid' };
    if (r.status === 'paid') return { state: 'paid', words: c?.paid_on ? `Paid ${short(c.paid_on)}` : 'Paid' };
    if (r.status === 'held') { const [why, ...more] = holdWhy(r); return { state: 'waiting', words: 'On hold', why: why && more.length ? `${why} and ${more.length} more` : why }; }
    if (r.status === 'non_billable' || r.status === 'written_off') return { state: 'other', words: pick('line_status', r.status) };
    if (r.status === 'encounter_only') return { state: 'other', words: 'Report only' };
    if (c?.submitted_at) return { state: 'waiting', words: `Sent ${short(c.submitted_at)}` };
    return { state: 'waiting', words: c ? 'Claim not sent' : 'Not billed yet' };
  };

  // What was billed to the plans, and where that money stands.
  const sent = all.filter((c) => c.submitted_at && !c.voided_at && !['voided', 'superseded'].includes(c.status));
  const total = sent.reduce((n, c) => n + Number(c.total_charge ?? 0), 0); const paid = sent.reduce((n, c) => n + Number(c.total_paid ?? 0), 0);
  // A line the plan refused on a claim it otherwise answered is not waiting for anything: it counts as not paid, as its tab counts it.
  const refused = (lines.data ?? []).filter((r) => r.status === 'denied' && !(r as { voided_at?: unknown }).voided_at && sent.some((c) => c.id === r.claim_id && !notPaid(c) && c.status !== 'closed')).reduce((n, r) => n + Number(r.balance ?? r.charge ?? 0), 0);
  const lost = sent.filter(notPaid).reduce((n, c) => n + Number(c.balance ?? c.total_charge ?? 0), 0) + refused;
  const waits = sent.filter((c) => !notPaid(c) && c.status !== 'closed').reduce((n, c) => n + Number(c.balance ?? Math.max(0, Number(c.total_charge ?? 0) - Number(c.total_paid ?? 0))), 0) - refused;
  const plans = [...new Set(sent.map((c) => label(c, 'payer_id', 'the plan')))]; const first = sent.map((c) => String(c.service_from ?? c.submitted_at).slice(0, 10)).sort()[0];
  const monthOf = first ? `${new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(`${first}T12:00:00Z`))}${first.slice(0, 4) === agencyToday().slice(0, 4) ? '' : ` ${first.slice(0, 4)}`}` : '';
  const parts = [{ key: 'paid', label: 'Paid', value: paid }, { key: 'waiting', label: 'Waiting', value: waits }, { key: 'lost', label: 'Not paid', value: lost }];

  const rows = ((shownLines.data?.records ?? []) as Charge[]).filter((r) => !r.voided_at).map((r) => ({ r, s: stand(r) }));
  const counts = (k: State) => rows.filter((x) => x.s.state === k).length;
  const tabs = [{ value: 'all' as const, label: `All ${rows.length}` }, ...([['waiting', 'Waiting'], ['not_paid', 'Not paid'], ['paid', 'Paid']] as const).filter(([k]) => counts(k)).map(([k, w]) => ({ value: k, label: `${w} ${counts(k)}` }))];
  const inTab = rows.filter((x) => tab === 'all' || x.s.state === tab); const shown = every ? inTab : inTab.slice(0, 6);

  // What is written but not signed: it becomes a charge only with the signature.
  const unsigned = (notes.data?.records ?? []).filter((n) => n.status === 'draft' && n.billable !== false);

  // The one thing to put right: a claim the plan did not pay, else a charge on hold.
  const work = detail.data?.workItems.find((w) => w.status !== 'closed') ?? detail.data?.workItems[0];
  const reason = plainReason(work?.payer_reason_codes) ?? (work?.payer_reason_text ?? detail.data?.rejection[0]?.text ?? '').replace(/^[A-Z]{2}-?\w+\s+/, '').replace(/\bId\b/g, 'ID');
  // A claim can hold several services: then none of them is named alone.
  const badLines = bad ? (lines.data ?? []).filter((r) => r.claim_id === bad.id && !(r as { voided_at?: unknown }).voided_at) : [];
  const badWhat = badLines.length > 1 ? `${badLines.length} services from` : `the ${lowerFirst(badLines[0] ? serviceWords(badLines[0]) : 'service')} on`;
  // Counted over all the member's charges, as the billed total is, whichever case the list below follows.
  const onHold = (lines.data ?? []).filter((r) => r.status === 'held' && !(r as { voided_at?: unknown }).voided_at).map((r) => ({ r, s: stand(r) })); const held = onHold[0];
  // What is on hold was never billed, so it stands apart from the billed total; a charge without a code or a price has no amount yet.
  const priced = onHold.filter((x) => x.r.charge !== null); const heldSum = priced.reduce((n, x) => n + Number(x.r.charge), 0); const unpriced = onHold.length - priced.length;
  const reasons = [...onHold.reduce((m, x) => { for (const w of holdWhy(x.r)) m.set(w, (m.get(w) ?? 0) + 1); return m; }, new Map<string, number>())];
  const shareOfCost = onHold.some(({ r }) => { const row = r as Charge & { hold_reasons?: string[] | null }; return row.hold_reason === 'share_of_cost_unmet' || Boolean(row.hold_reasons?.includes('share_of_cost_unmet')); });
  const problem = bad ? {
    title: bad.status === 'rejected' ? `${label(bad, 'payer_id', 'The plan')} did not take in the claim for ${short(bad.service_from)}` : `${label(bad, 'payer_id', 'The plan')} did not pay for ${badWhat} ${short(bad.service_from)}`,
    why: [reason && reason.replace(/\.?$/, '.'), work?.deadline && `It can be corrected until ${formatDate(work.deadline)}.`].filter(Boolean).join(' ') || 'Open the claim to see why.', amount: seeMoney && (bad.balance ?? bad.total_charge) !== null ? sum$(bad.balance ?? bad.total_charge) : null,
    act: can('billing.correct') ? <Button type="primary" onClick={() => setCorrecting(bad.id)}>Correct claim</Button> : <Link to={paths.claim(bad.id)}><Button type="primary">Open the claim</Button></Link>,
  } : onHold.length > 1 ? {
    title: `${onHold.length} charges are on hold`, why: [reasons.length ? `${reasons.map(([w, n]) => `${w} (${n})`).join(', ')}.` : '', 'They can’t be billed until this is put right.'].filter(Boolean).join(' '), amount: seeMoney && priced.length && !(total > 0) ? sum$(heldSum) : null,
    act: <Link to={`${paths.charges}?tab=held&member=${id}`}><Button type="primary">Open the charges</Button></Link>,
  } : held ? {
    title: `${serviceWords(held.r)} on ${short(held.r.service_date)} is on hold`, why: [holdWhy(held.r).length ? `${holdWhy(held.r).join(', ')}.` : '', 'It can’t be billed until this is put right.'].filter(Boolean).join(' '), amount: seeMoney && held.r.charge !== null ? sum$(held.r.charge) : null,
    act: <Link to={`${paths.charges}?tab=all&charge=${held.r.id}`}><Button type="primary">Open the charge</Button></Link>,
  } : null;

  const canAdd = can('service_line.create'); const none = !all.length && !rows.length && !failed;
  const page = (account: AccountParts) => {
    const menu = [
      ...account.items, ...(account.take ? [{ key: 'pay', label: 'Take a payment', onClick: account.take }] : []),
      ...(seeClaims && all.length ? [{ key: 'claims', label: 'All claims', onClick: () => setDrawer('claims') }] : []), ...(seeLedger && !none ? [{ key: 'entries', label: 'Every entry', onClick: () => setDrawer('entries') }] : []),
      ...(seeCharges ? [{ key: 'open', label: <Link to={`${paths.charges}?member=${id}`}>Open charges in Billing</Link> }] : []), ...(seeClaims ? [{ key: 'openc', label: <Link to={`${paths.claims}?member=${id}`}>Open claims in Billing</Link> }] : []),
      ...(can('monthly_service_setup.create') ? [{ key: 'first', label: 'Add the first visit for Medicare monthly services', onClick: openFirst }] : []), ...(can('abn_notice.create') ? [{ key: 'abn', label: 'Add a notice that Medicare may not pay', onClick: openNotice }] : []),
    ];
    return (
      <>
        <PlaceActions>{canAdd && (phone ? <Button shape="circle" icon={<Icon name="plus" />} aria-label="Add charge" onClick={add} /> : <Button icon={<Icon name="plus" />} onClick={add}>Add charge</Button>)}<MoreActions items={menu} /></PlaceActions>
        {failed ? <LoadError error={failed} onRetry={() => { void lines.refetch(); void claims.refetch(); void shownLines.refetch(); }} title="Could not load billing" /> : null}
        <div className={unsigned.length || account.nothingOwed || shareOfCost ? 'ch' : 'ch is-one'}>
          <div className="ch-col ch-main">
            {problem && <section className="pg-panel ch-problem" aria-label={problem.title}><div><h2>{whole(problem.title)}</h2><p>{whole(problem.why)}</p></div>{problem.amount && <b>{problem.amount}</b>}{problem.act}</section>}
            {seeMoney && total > 0 && <section className="pg-panel ch-sum" aria-label="Billed">
              <h2><b>{sum$(total)}</b> billed{plans.length === 1 && !phone ? ` to ${plans[0]}` : ''} since {monthOf}</h2>
              <div className="ch-bar" aria-hidden="true">{parts.filter((p) => p.value > 0).map((p) => <progress key={p.key} className={`is-${p.key} w-${Math.max(1, Math.round((p.value / total) * 20))}`} max={1} value={1} />)}</div>
              <ul>{parts.filter((p) => p.value > 0).map((p) => <li key={p.key} className={`is-${p.key}`}><span>{p.label}</span><b>{sum$(p.value)}</b></li>)}</ul>
              {onHold.length > 0 && <p className="ch-held"><span>On hold, not billed</span><b>{[priced.length > 0 && sum$(heldSum), unpriced > 0 && `${unpriced} ${unpriced === 1 ? 'charge' : 'charges'} with no amount yet`].filter(Boolean).join(' and ')}</b></p>}
            </section>}
            {account.panels}
            {seeCharges && <section className="pg-panel ch-list" aria-label="Charges">
              <header><h2>Charges</h2>
                {rows.length > 0 && (phone ? <Select aria-label="Which charges" variant="borderless" popupMatchSelectWidth={false} value={tab} onChange={setTab} options={tabs} />
                  : <div className="ch-tabs" role="tablist" aria-label="Which charges">{tabs.map((t) => <button type="button" role="tab" key={t.value} aria-selected={tab === t.value} onClick={() => setTab(t.value)}>{t.label}</button>)}</div>)}
              </header>
              <ListCase memberId={id} />
              {shownLines.isLoading ? <Skeleton active paragraph={{ rows: 3 }} title={false} /> : !rows.length ? <Nothing title={chosen ? 'No charges for this case' : 'No charges'}>A charge is made when a billable note about {name} is signed.</Nothing> : <ul>{shown.map(({ r, s }) => (
                <li key={r.id}><Link to={`${paths.charges}?tab=all&charge=${r.id}`}>
                  <time>{short(r.service_date)}</time><span className="ch-what" title={s.why}><b>{serviceWords(r)}</b>{s.why && <small>{s.why}</small>}</span><span className="ch-units">{Number(r.units)} {Number(r.units) === 1 ? 'unit' : 'units'}</span>
                  <span className={`ch-state is-${s.state}${s.words === 'On hold' ? ' is-held' : ''}`}>{s.words}</span><b className="ch-amount">{seeMoney && r.charge !== null ? sum$(r.charge) : ''}</b><Icon name="right" />
                </Link></li>
              ))}</ul>}
              {inTab.length > 6 && <Button type="link" aria-expanded={every} onClick={() => setEvery(!every)}>{every ? 'Show less' : `Show all ${inTab.length}`}</Button>}
            </section>}
            {!seeCharges && seeClaims && <Panel title="Claims" count={all.length}><ClaimsList claims={all} seeMoney={seeMoney} /></Panel>}
            <Medicare id={id} />
          </div>
          {(unsigned.length > 0 || account.nothingOwed || shareOfCost) && <div className="ch-col ch-side">
            {unsigned.length > 0 && <section className="pg-panel ch-unbilled" aria-label="Not billed yet"><header><h2>Not billed yet</h2></header>
              <ul>{unsigned.slice(0, 4).map((n) => <li key={n.id}><span><b>{option(typeList, n.type)?.label ?? 'Note'} on {short(n.service_date)}</b><small>The note is not signed</small></span><span className="mb-acts"><Link to={`/o/note/${n.id}`}><Button>Finish note</Button></Link></span></li>)}</ul>
              {unsigned.length > 4 && <p><Link to={memberAddress(id, 'notes')}>All notes</Link></p>}
            </section>}
            {shareOfCost ? <section className="pg-panel ch-nothing" aria-label="What the member pays"><h2>{name} has a share of cost</h2><p>Medi-Cal pays only after it is met for the month.</p></section>
              : account.nothingOwed && <section className="pg-panel ch-nothing" aria-label="What the member pays"><h2>{name} pays nothing</h2><p>A Medi-Cal member is never billed for covered care.</p></section>}
          </div>}
        </div>
        {drawer && <Drawer open size={phone ? '86%' : 860} placement={phone ? 'bottom' : 'right'} title={drawer === 'claims' ? 'All claims' : 'Every entry'} onClose={() => setDrawer(null)}>{drawer === 'claims' ? <ClaimsList claims={all} seeMoney={seeMoney} /> : <Entries id={id} />}</Drawer>}
        {adding && canAdd && <AddChargePanel memberId={id} onClose={stopAdding} />}
        {correcting && bad && <CorrectClaimPanel claimId={correcting} onClose={() => setCorrecting(null)} />}
      </>
    );
  };
  if (!mayAccount(can)) return page({ panels: null, items: [], take: null, nothingOwed: null });
  const around: MoneyAround = { figures: [], frame: page };
  return <MemberAccount id={id} around={around} name={name} />;
}

/** Every claim of the member, for the person who looks something up. */
function ClaimsList({ claims, seeMoney }: { claims: Claim[]; seeMoney: boolean }) {
  const pick = usePickLabel(); const phone = usePhone();
  const claimWord = (c: Claim) => (decision(c) && ['adjudicated', 'closed'].includes(c.status) ? pick('claim_decision', decision(c)) : pick('claim_status', c.status));
  const claimRow = (c: Claim): RowItem => ({ key: c.id, title: days(c.service_from, c.service_to), note: [c.number, label(c, 'payer_id', ''), claimWord(c)].filter(Boolean).join(', '), end: seeMoney ? money(c.balance ?? c.total_charge) : undefined, to: paths.claim(c.id) });
  if (!claims.length) return <p className="mm-line">No claim was made yet.</p>;
  return phone ? <Some label="All claims" items={claims.map(claimRow)} /> : <DataTable<Claim> opens={{ to: (r) => paths.claim(r.id) }} rowKey="id" dataSource={claims} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Services', 'Status', 'Balance']} columns={[
    { title: 'Claim', key: 'n', render: (_, r) => <b className="ss-keep">{r.number}</b> }, { title: 'Payer', key: 'p', render: (_, r) => <span className="bl-payer">{label(r, 'payer_id', 'None')}</span> }, { title: 'Services', key: 's', render: (_, r) => <span className="ss-keep">{days(r.service_from, r.service_to)}</span> }, { title: 'Status', key: 't', render: (_, r) => claimWord(r) }, { title: 'Sent', key: 'd', render: (_, r) => (r.submitted_at ? formatDate(r.submitted_at) : 'Not sent') },
    ...(seeMoney ? [{ title: 'Billed', key: 'b', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.total_charge} /> }, { title: 'Paid', key: 'a', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.total_paid} /> }, { title: 'Balance', key: 'l', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.balance} strong /> }] : []),
  ]} />;
}
/** Each charge, payment and adjustment by day, with the balance after it. */
function Entries({ id }: { id: string }) {
  const pick = usePickLabel(); const ledger = useBilling<{ lines: LedgerLine[] }>(['member-ledger', id], `/members/${id}/ledger`);
  return ledger.error ? <LoadError error={ledger.error} onRetry={() => void ledger.refetch()} title="Could not load entries" /> : <DataTable<LedgerLine> opens={null} rowKey="id" loading={ledger.isLoading} dataSource={ledger.data?.lines ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Type', 'Amount', 'Balance']} locale={{ emptyText: <Nothing title="No entries yet" /> }} columns={[
    { title: 'Date', key: 'd', render: (_, r) => <b className="ss-keep">{formatDate(r.date)}</b> }, { title: 'Charge or claim', key: 'e', render: (_, r) => (r.kind === 'charge' ? <Link to={`${paths.charges}?tab=all&charge=${r.id}`}>{r.number}</Link> : <>{r.claimId ? <Link to={paths.claim(r.claimId)}>{r.number ?? 'Claim'}</Link> : r.number}<span className="bl-under">{r.chargeNumber}</span></>) },
    { title: 'Type', key: 't', render: (_, r) => <span className="bl-needs">{r.kind === 'charge' ? 'Charge' : pick('billing_tx_type', r.type)}{r.description && <span className="bl-under">{r.description}</span>}{r.by && <span className="bl-under">{r.by}</span>}</span> }, { title: 'Amount', key: 'a', align: 'right', render: (_, r) => <Money value={r.amount} /> }, { title: 'Balance', key: 'b', align: 'right', render: (_, r) => <Money value={r.balance} strong /> },
  ]} />;
}

// ----- Two papers Medicare asks for -----
const PAPERS = [
  { object: 'monthly_service_setup', add: 'initiation', title: 'Monthly services for Medicare', button: 'Add the first visit', what: 'CHI and PIN are monthly help that Medicare pays. They need a first visit with a doctor and the member’s consent.' },
  { object: 'abn_notice', add: 'notice', title: 'Notices that Medicare may not pay', button: 'Add a notice', what: 'The Advance Beneficiary Notice (ABN): the member chose on paper whether to get a service that Medicare may not pay.' },
] as const;
function Medicare({ id }: { id: string }) {
  const { can } = useMeta(); const filters = [{ field: 'member_id', op: 'eq' as const, value: id }];
  const setups = useRecords('monthly_service_setup', { filters, pageSize: 200 }, can('monthly_service_setup.view')); const notices = useRecords('abn_notice', { filters, pageSize: 200 }, can('abn_notice.view')); const parts = [{ ...PAPERS[0], q: setups }, { ...PAPERS[1], q: notices }].filter((p) => can(`${p.object}.view`));
  return (
    <>
      {parts.filter((p) => p.q.error || p.q.data?.records.length).map((p) => <Papers key={p.object} p={p} rows={p.q.data?.records} error={p.q.error} again={() => void p.q.refetch()} />)}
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
