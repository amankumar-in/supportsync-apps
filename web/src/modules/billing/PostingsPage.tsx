// Posted payments: finds claims by what was posted on them, with totals over the whole search, and shows every ledger entry of a claim with who entered it.
// Precedent: payment posting search and the payment history print of the benchmark EHR and Tebra. The filters stand in the address, so the print page asks the same question.
import { PaymentsFrame, payments } from './PaymentsFrame';
import { Button, Drawer, Input, InputNumber, Select, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import dayjs from 'dayjs';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyToday, formatDate, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { LookupInput, UserInput } from '../../platform/FieldInput';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Facts, Head, MoreActions, Nothing, Notice, Page, Section } from '../../ui/Page';
import { act } from '../cards/data';
import { count, LoadError, money, Money, MoreFilters, NoAccess, paths, ClaimStatus, usePhone, usePickLabel } from './shared';
import { askedPayer, PayerFilter } from './payerFilter';

interface Found { id: string; number: string; status: string; payer_decision?: string | null; member_id: string; member: string; payer: string | null; service_from: string; service_to: string | null; sent_on: string | null; charged: number; paid: number; adjusted: number; written_off: number; member_owes: number; balance: number; entries: number }
interface Totals { claims: number; charges: number; charged: number; paid: number; adjusted: number; written_off: number; balance: number }
interface Entry { id: string; number: string; claim_id: string; type: string; amount: number; posted_on: string; group_code: string | null; reason_code: string | null; reason_text: string | null; write_off_reason: string | null; reference: string | null; notes: string | null; remittance_id: string | null; remittance: string | null; charge: string | null; service_date: string | null; service_code: string | null; entered_by: string; approved_by: string | null }
const KEYS = ['q', 'member', 'payer', 'staff', 'site', 'claim', 'serviceFrom', 'serviceTo', 'sentFrom', 'sentTo', 'postedFrom', 'postedTo', 'owes', 'type', 'reason', 'tag', 'least', 'most', 'all'] as const; type Key = (typeof KEYS)[number]; const PAGE = 50;
const OWES = [{ value: 'payer', label: 'Payer' }, { value: 'next_payer', label: 'Next payer' }, { value: 'member', label: 'Member' }];
const read = (params: URLSearchParams) => Object.fromEntries(KEYS.map((k) => [k, params.get(k) || null])) as Record<Key, string | null>;
/** The question in the address, as the server takes it. */
function ask(p: Record<Key, string | null>) {
  const range = (a: string | null, b: string | null) => (a || b ? { from: a, to: b } : null);
  return { q: p.q, member_id: p.member, ...askedPayer(p.payer), user_id: p.staff, site_id: p.site, claim_id: p.claim, service: range(p.serviceFrom, p.serviceTo), submitted: range(p.sentFrom, p.sentTo), posted: range(p.postedFrom, p.postedTo), owes: p.owes, type: p.type, write_off_reason: p.reason, tag: p.tag, balance_from: p.least === null ? null : Number(p.least), balance_to: p.most === null ? null : Number(p.most), with_entries: !p.all && !p.claim };
}
const useSearch = (p: Record<Key, string | null>, limit: number, offset: number, on: boolean) => useQuery({ queryKey: ['billing', 'posted', p, limit, offset], queryFn: () => act<{ claims: Found[]; totals: Totals }>('search_posted_claims', { ...ask(p), limit, offset }), enabled: on, placeholderData: (before) => before });
const useEntries = (ids: string[]) => useQuery({ queryKey: ['billing', 'postings-of', ids], queryFn: () => act<{ entries: Entry[] }>('list_claim_postings', { claim_ids: ids }), enabled: ids.length > 0 });
const span = (c: Found) => `${formatDate(c.service_from)}${c.service_to && c.service_to !== c.service_from ? ` to ${formatDate(c.service_to)}` : ''}`;
const totalFacts = (t: Totals): Array<[string, ReactNode]> => [['Charged', money(t.charged)], ['Paid', money(t.paid)], ['Adjusted', money(t.adjusted)], ['Written off', money(t.written_off)], ['Balance', money(t.balance)]];

export function PostingsPage() {
  const { can, picklist } = useMeta(); const phone = usePhone(); const navigate = useNavigate(); const allowed = can('billing_transaction.view'); const [params, setParams] = useSearchParams(); const p = read(params); const [text, setText] = useState(p.q ?? ''); const [page, setPage] = useState(1); const [open, setOpen] = useState<Found | null>(null);
  const update = (changes: Partial<Record<Key, string | null>>) => { setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); } return next; }, { replace: true }); setPage(1); };
  useEffect(() => { const t = setTimeout(() => { if ((p.q ?? '') !== text.trim()) update({ q: text.trim() || null }); }, 300); return () => clearTimeout(t); }); // The search box writes the address a moment after the last key.
  const q = useSearch(p, PAGE, (page - 1) * PAGE, allowed); const rows = q.data?.claims ?? []; const t = q.data?.totals; const found = t?.claims ?? 0; const asked = new URLSearchParams(Object.entries(p).filter((e): e is [string, string] => Boolean(e[1]))).toString();
  if (!allowed) return null;
  const options = (list: string) => (picklist(list)?.options ?? []).map((o) => ({ value: o.value, label: o.label })); const one = (key: Key, name: string, list: Array<{ value: string; label: string }>) => <Select key={key} allowClear className="bl-filter" placeholder={name} aria-label={name} value={p[key] ?? undefined} options={list} showSearch={searchBox(list.length)} onChange={(v?: string) => update({ [key]: v ?? null })} />;
  const range = (a: Key, b: Key, name: string, words: string) => <DatePicker.RangePicker key={a} aria-label={name} format={DATE_FORMATS} placeholder={[`${words} from`, 'to']} value={p[a] && p[b] ? [dayjs(p[a]), dayjs(p[b])] : null} onChange={(d) => update({ [a]: d?.[0]?.format('YYYY-MM-DD') ?? null, [b]: d?.[1]?.format('YYYY-MM-DD') ?? null })} />;
  const amount = (key: Key, name: string) => <InputNumber key={key} className="ss-full" precision={2} prefix="$" placeholder={name} aria-label={name} value={p[key] === null ? null : Number(p[key])} onChange={(v) => update({ [key]: v === null ? null : String(v) })} />;
  const main = [range('postedFrom', 'postedTo', 'Posting date', 'Posted'), one('type', 'Entry type', options('billing_tx_type'))];
  const rest = [<PayerFilter key="p" value={p.payer} onChange={(v) => update({ payer: v ?? null })} />, <LookupInput key={`m${p.member}`} object="member" placeholder="Member" value={p.member ?? undefined} onChange={(v) => update({ member: (v as string | null) ?? null })} />, <UserInput key="s" placeholder="Staff" value={p.staff ?? undefined} onChange={(v) => update({ staff: (v as string | null) ?? null })} />, ...(can('site.view') ? [<LookupInput key={`t${p.site}`} object="site" placeholder="Site" value={p.site ?? undefined} onChange={(v) => update({ site: (v as string | null) ?? null })} />] : []), range('serviceFrom', 'serviceTo', 'Date of service', 'Service'), range('sentFrom', 'sentTo', 'Date sent', 'Sent'), one('all', 'Claims with posted payments', [{ value: 'yes', label: 'Also claims with nothing posted' }]), one('owes', 'Who owes', OWES), one('reason', 'Write-off reason', options('write_off_reason')), one('tag', 'Tag', options('claim_tag')), amount('least', 'Balance at least'), amount('most', 'Balance at most')];
  const restOn = [p.payer, p.member, p.staff, p.site, p.serviceFrom, p.sentFrom, p.owes, p.reason, p.tag, p.least, p.most, p.all].filter((x) => x !== null).length; const mainOn = [p.postedFrom, p.type].filter(Boolean).length;
  return (
    <PaymentsFrame actions={<MoreActions items={[{ key: 'p', label: 'Print payment history', disabled: !found, onClick: () => navigate(`${paths.postedPrint}?${asked}`) }, ...(can('reports.view') ? [{ key: 'r', label: 'Payment detail report', onClick: () => navigate(`${paths.reports}?report=payment_detail`) }] : [])]} />}>
      <div className="ss-list-toolbar">
        <Input allowClear className="bl-search" prefix={<Icon name="search" />} placeholder="Claim or check number" aria-label="Search posted payments" value={text} onChange={(e) => setText(e.target.value)} />
        {phone ? <MoreFilters active={mainOn + restOn}>{main}{rest}</MoreFilters> : <>{main}<MoreFilters active={restOn}>{rest}</MoreFilters></>}{asked && <Button type="text" onClick={() => { setText(''); update(Object.fromEntries(KEYS.map((k) => [k, null])));  }}>Clear</Button>}
      </div>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load posted payments" /> : <>
        {t && found > 0 && <div className="bl-totals ss-gap-bottom"><Facts items={totalFacts(t)} /></div>}
        <DataTable<Found> opens={{ run: setOpen }} rowKey="id" loading={q.isLoading} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Claim', 'Service', 'Paid', 'Balance']} locale={{ emptyText: <Nothing sign="search" title={asked ? 'Nothing found' : 'Nothing posted yet'} /> }} pagination={{ current: page, pageSize: PAGE, total: found, onChange: setPage, hideOnSinglePage: true, showTotal: (n) => count(n, 'claim') }} columns={[
          { title: 'Member', key: 'm', render: (_, c) => <b className="ss-keep">{c.member}</b> }, { title: 'Claim', key: 'n', render: (_, c) => <><span className="ss-keep">{c.number}</span><span className="bl-under">{c.payer}</span></> }, { title: 'Service', key: 's', render: (_, c) => <span className="ss-keep">{span(c)}</span> }, ...(phone ? [] : [{ title: 'Status', key: 't', render: (_: unknown, c: Found) => <ClaimStatus claim={c} /> }]),
          ...(phone ? [] : [{ title: 'Charged', key: 'c', align: 'right' as const, render: (_: unknown, c: Found) => <Money value={c.charged} /> }]), { title: 'Paid', key: 'p', align: 'right', render: (_, c) => <Money value={c.paid} strong /> }, { title: 'Adjusted', key: 'a', align: 'right', render: (_, c) => <Money value={c.adjusted} /> }, { title: 'Balance', key: 'b', align: 'right', render: (_, c) => <Money value={c.balance} /> },
        ]} />
      </>}
      {open && <ClaimEntries c={open} onClose={() => setOpen(null)} />}
    </PaymentsFrame>
  );
}

function ClaimEntries({ c, onClose }: { c: Found; onClose: () => void }) {
  const q = useEntries([c.id]); const pick = usePickLabel();
  return (
    <Drawer open size={960} title={`${c.member}, ${c.number}`} onClose={onClose} extra={<div className="bl-row"><Link className="ant-btn ant-btn-default" to={`${paths.postedPrint}?claim=${c.id}`}>Print</Link><Link className="ant-btn ant-btn-default" to={paths.claim(c.id)}>Go to claim</Link></div>}>
      <Facts items={[['Payer', c.payer ?? 'None'], ['Service', span(c)], ['Sent', formatDate(c.sent_on) || 'Not sent'], ['Charged', money(c.charged)], ['Paid', money(c.paid)], ['Balance', money(c.balance)]]} />
      <Section title="Entries" count={q.data?.entries.length || undefined}>
        {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : <DataTable<Entry> className="bl-panel-table" opens={{ to: (e) => (e.remittance_id ? paths.remittance(e.remittance_id) : null) }} rowKey="id" loading={q.isLoading} pagination={false} scroll={{ x: 'max-content' }} dataSource={q.data?.entries ?? []} cards={['Amount', 'Charge', 'Entered by']} locale={{ emptyText: <Nothing title="Nothing posted on this claim" /> }} columns={[
          { title: 'Entry', key: 'e', render: (_, e) => <><b>{pick('billing_tx_type', e.type)}</b><span className="bl-under">{formatDate(e.posted_on)}</span></> }, { title: 'Reason', key: 'r', render: (_, e) => <span className="bl-needs"><Why e={e} /></span> }, { title: 'Charge', key: 'c', render: (_, e) => (e.charge ? <><span className="ss-keep">{e.charge}</span><span className="bl-under">{formatDate(e.service_date)} {e.service_code}</span></> : 'Claim') },
          { title: 'Remittance', key: 'm', render: (_, e) => <>{e.remittance ?? 'None'}{e.reference && <span className="bl-under">{e.reference}</span>}</> }, { title: 'Entered by', key: 'b', render: (_, e) => <>{e.entered_by}{e.approved_by && <span className="bl-under">Approved by {e.approved_by}</span>}</> }, { title: 'Amount', key: 'a', align: 'right', render: (_, e) => <Money value={e.amount} strong /> },
        ]} />}
      </Section>
    </Drawer>
  );
}
function Why({ e }: { e: Entry }) {
  const pick = usePickLabel(); const code = e.reason_code ? `${e.group_code ? `${e.group_code}-` : ''}${e.reason_code}` : ''; const words = e.write_off_reason ? pick('write_off_reason', e.write_off_reason) : e.reason_text;
  return <>{code && <span className="bl-code">{code}</span>} {words ?? (code || e.notes ? '' : 'None')}{e.notes && <span className="bl-under">{e.notes}</span>}</>;
}

/** The payment history of a search or of one claim, on paper. */
export function PostingsPrintPage() {
  const { can, meta } = useMeta(); const allowed = can('billing_transaction.view'); const [params] = useSearchParams(); const p = read(params); const pick = usePickLabel(); const q = useSearch(p, 500, 0, allowed); const claims = q.data?.claims ?? []; const e = useEntries(claims.map((c) => c.id)); const t = q.data?.totals; const [error, setError] = useState<unknown>(null); const one = p.claim && claims.length === 1 ? claims[0]! : null; const rest = params.toString();
  if (!allowed) return <Page><NoAccess what="see posted payments" /></Page>;
  // The print is written to the audit log first, so that no copy leaves without a trace.
  const print = async () => { setError(null); try { await act('record_payment_history_print', { claims: claims.length, claim_id: one?.id ?? null }); window.print(); } catch (x) { setError(x); } };
  const failed = q.error ?? e.error ?? error; const ready = Boolean(t) && (!claims.length || Boolean(e.data));
  return (
    <Page className="bl-print-page">
      <Head tab="Payment history" title="Print payment history" back={one ? { to: paths.claim(one.id), label: 'Claim' } : { to: payments('posted', rest), label: 'Posted payments' }} actions={<Button type="primary" icon={<Icon name="print" />} disabled={!ready || !claims.length} onClick={() => void print()}>Print</Button>} />
      <div className="bl-no-print"><Notice of={[Boolean(t && t.claims > claims.length) && { tone: 'warn', title: `Only the first ${claims.length} of ${formatNumber(t!.claims)} claims are printed`, why: 'Go back and narrow the search to print the rest.' }]} /></div>
      {failed ? <LoadError error={failed} title="Couldn’t create the payment history" /> : !ready ? <Skeleton active /> : !claims.length ? <Nothing title="Nothing found" /> : (
        <article className="bl-doc ss-box">
          <header className="bl-doc-head"><strong className="bl-doc-agency">{meta.agency.name}</strong><div className="bl-doc-meta"><div className="bl-doc-title">Payment history</div>{p.postedFrom && <div>Posted {formatDate(p.postedFrom)} to {formatDate(p.postedTo)}</div>}{p.serviceFrom && <div>Service {formatDate(p.serviceFrom)} to {formatDate(p.serviceTo)}</div>}<div>Printed {formatDate(agencyToday())}</div></div></header>
          {claims.map((c) => { const list = e.data!.entries.filter((x) => x.claim_id === c.id); return (
            <table className="bl-doc-table" key={c.id}><caption>{c.member}, {c.number}, {c.payer}, {span(c)}</caption>
              <thead><tr><th>Posted</th><th>Entry</th><th>Reason</th><th>Service</th><th>Reference</th><th>Entered by</th><th className="bl-num">Amount</th></tr></thead>
              <tbody>{list.map((x) => <tr key={x.id}><td className="ss-keep">{formatDate(x.posted_on)}</td><td>{pick('billing_tx_type', x.type)}</td><td><Why e={x} /></td><td><span className="ss-keep">{formatDate(x.service_date)}</span> {x.service_code}</td><td>{x.reference ?? x.remittance}</td><td>{x.entered_by}</td><td className="bl-num">{money(x.amount)}</td></tr>)}{!list.length && <tr><td colSpan={7}>Nothing posted</td></tr>}
                <tr><td colSpan={6}>Charged {money(c.charged)}, paid {money(c.paid)}, adjusted {money(c.adjusted)}, written off {money(c.written_off)}</td><td className="bl-num"><b>Balance {money(c.balance)}</b></td></tr></tbody></table>); })}
          {t && claims.length > 1 && <dl className="bl-doc-totals">{totalFacts(t).map(([k, v]) => [<dt key={k}>{k}</dt>, <dd key={`${k}-v`}>{v}</dd>])}</dl>}
        </article>
      )}
    </Page>
  );
}
