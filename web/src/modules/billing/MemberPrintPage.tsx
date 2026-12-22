// The printed member statement and the superbill, each on its own page so the browser prints the document and nothing else.
import { PrinterOutlined } from '@ant-design/icons';
import { Alert, Button, Typography } from 'antd';
import { useSearchParams } from 'react-router';
import { formatDate, formatMoney } from '../../lib/format';
import { useBilling } from './data';
import { BUCKETS, BUCKET_LABEL, type StatementContent, type StatementView, type Superbill } from './memberData';
import { BillingPage, Loaded } from './shared';

export function MemberPrintPage() {
  const [params] = useSearchParams();
  const statement = params.get('statement'); const preview = params.get('preview'); const superbill = params.get('superbill');
  const from = params.get('from') ?? ''; const to = params.get('to') ?? '';
  const saved = useBilling<StatementView>(['statement', statement ?? ''], statement ? `/statements/${statement}` : null, { enabled: Boolean(statement) });
  const draft = useBilling<StatementContent>(['statement-preview', preview ?? '', params.get('message') ?? '', params.get('reasons') ?? ''], preview ? `/member-accounts/${preview}/statement-preview?${new URLSearchParams({ ...(params.get('message') ? { message: params.get('message')! } : {}), ...(params.get('reasons') ? { reasons: '1' } : {}) })}` : null, { enabled: Boolean(preview) });
  const bill = useBilling<Superbill>(['superbill', superbill ?? '', from, to], superbill ? `/member-accounts/${superbill}/superbill?from=${from}&to=${to}` : null, { enabled: Boolean(superbill && from && to) });
  const title = superbill ? 'Superbill' : statement ? `Statement ${saved.data?.number ?? ''}` : 'Statement preview';
  return (
    <BillingPage title={title} about={preview ? 'A preview. Nothing is saved or sent.' : undefined} actions={<Button type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>Print</Button>}>
      {statement && <Loaded query={saved} rows={8} title="Could not load this statement">{(s) => <StatementDoc c={s.content} number={s.number} />}</Loaded>}
      {preview && <Loaded query={draft} rows={8} title="Could not build the statement">{(c) => <StatementDoc c={c} />}</Loaded>}
      {superbill && <Loaded query={bill} rows={8} title="Could not build the superbill">{(b) => <SuperbillDoc b={b} />}</Loaded>}
    </BillingPage>
  );
}

export function StatementDoc({ c, number }: { c: StatementContent; number?: string }) {
  return (
    <article className="bl-doc bl-printable" aria-label="Statement">
      {c.mail_note && <Alert type={c.mail_to ? 'info' : 'warning'} showIcon className="bl-no-print ss-gap-bottom" title={c.mail_note} />}
      <header className="bl-doc-head">
        <div><strong className="bl-doc-agency">{c.agency.name}</strong>{c.agency.address && <div>{c.agency.address}</div>}{c.agency.phone && <div>{c.agency.phone}</div>}</div>
        <div className="bl-doc-meta"><div className="bl-doc-title">Statement</div>{number && <div>{number}</div>}<div>{formatDate(c.statement_date)}</div><div>Account {c.member.number}</div></div>
      </header>
      <address className="bl-doc-to">{c.mail_to ? c.mail_to.lines.filter(Boolean).map((l) => <div key={l}>{l}</div>) : <div>{c.member.name}</div>}</address>
      <div className="bl-doc-due"><span>Amount due</span><strong>{formatMoney(Math.max(0, c.balance))}</strong></div>
      {c.message && <p className="bl-doc-message">{c.message}</p>}
      <table className="bl-doc-table">
        <caption>Services</caption>
        <thead><tr><th>Date</th><th>Service</th><th className="bl-num">Charge</th><th className="bl-num">Plan paid or adjusted</th><th className="bl-num">You paid</th><th className="bl-num">You owe</th></tr></thead>
        <tbody>
          {c.charges.map((l) => (
            <tr key={l.number}><td>{formatDate(l.service_date)}</td><td>{l.description}{l.reasons.map((r) => <div key={r} className="bl-doc-reason">{r}</div>)}</td><td className="bl-num">{formatMoney(l.charge)}</td><td className="bl-num">{formatMoney(l.plan_paid + l.adjusted)}</td><td className="bl-num">{formatMoney(l.you_paid)}</td><td className="bl-num">{formatMoney(l.you_owe)}</td></tr>
          ))}
          {!c.charges.length && <tr><td colSpan={6}>No charges.</td></tr>}
        </tbody>
      </table>
      {c.payments.length > 0 && (
        <table className="bl-doc-table">
          <caption>Payments{c.activity_from ? ` since ${formatDate(c.activity_from)}` : ''}</caption>
          <thead><tr><th>Date</th><th>Payment</th><th className="bl-num">Amount</th></tr></thead>
          <tbody>{c.payments.map((p) => <tr key={`${p.date}${p.description}`}><td>{formatDate(p.date)}</td><td>{p.description}</td><td className="bl-num">{formatMoney(p.amount)}</td></tr>)}</tbody>
        </table>
      )}
      <table className="bl-doc-table bl-doc-aging">
        <caption>How old the balance is</caption>
        <thead><tr>{BUCKETS.map((b) => <th key={b} className="bl-num">{BUCKET_LABEL[b]}</th>)}</tr></thead>
        <tbody><tr>{BUCKETS.map((b) => <td key={b} className="bl-num">{formatMoney(c.aging[b] ?? 0)}</td>)}</tr></tbody>
      </table>
      <dl className="bl-doc-totals">
        {c.previous_balance !== null && <><dt>Balance on your last statement</dt><dd>{formatMoney(c.previous_balance)}</dd></>}
        <dt>You owe on these services</dt><dd>{formatMoney(c.owes)}</dd>
        {c.credit > 0 && <><dt>Credit on your account</dt><dd>{formatMoney(-c.credit)}</dd></>}
        <dt><strong>Amount due</strong></dt><dd><strong>{formatMoney(Math.max(0, c.balance))}</strong></dd>
      </dl>
      {c.payment_options && <section><Typography.Title level={5}>How to pay</Typography.Title><p className="bl-doc-pre">{c.payment_options}</p></section>}
    </article>
  );
}

function SuperbillDoc({ b }: { b: Superbill }) {
  return (
    <article className="bl-doc bl-printable" aria-label="Superbill">
      {b.note && <Alert type="info" showIcon className="bl-no-print ss-gap-bottom" title={`${b.left_out} service${b.left_out === 1 ? ' is' : 's are'} not on this superbill`} description={b.note} />}
      <header className="bl-doc-head">
        <div><strong className="bl-doc-agency">{b.agency.name}</strong>{b.agency.address && <div>{b.agency.address}</div>}{b.agency.phone && <div>{b.agency.phone}</div>}<div>NPI {b.agency.npi ?? 'not on file'} · Tax ID {b.agency.tax_id ?? 'not on file'}</div></div>
        <div className="bl-doc-meta"><div className="bl-doc-title">Superbill</div><div>{formatDate(b.from)} to {formatDate(b.to)}</div><div>Made {formatDate(b.made_on)}</div></div>
      </header>
      <address className="bl-doc-to"><div>{b.member.name}</div>{b.member.date_of_birth && <div>Date of birth {formatDate(b.member.date_of_birth)}</div>}</address>
      <p>An itemized record of services you paid for yourself. You can send it to your health plan to ask for repayment; whether the plan repays is the plan’s decision.</p>
      <table className="bl-doc-table">
        <thead><tr><th>Date</th><th>Procedure code</th><th>Diagnosis codes</th><th>Place</th><th className="bl-num">Units</th><th>Provider</th><th className="bl-num">Charge</th><th className="bl-num">You paid</th></tr></thead>
        <tbody>
          {b.services.map((s) => <tr key={s.number}><td>{formatDate(s.service_date)}</td><td>{[s.code, ...s.modifiers].join(' ')}</td><td>{s.diagnoses.join(', ')}</td><td>{s.place_of_service ?? ''}</td><td className="bl-num">{s.units}</td><td>{s.provider ?? ''}{s.provider_npi ? ` (NPI ${s.provider_npi})` : ''}</td><td className="bl-num">{formatMoney(s.charge)}</td><td className="bl-num">{formatMoney(s.paid)}</td></tr>)}
          {!b.services.length && <tr><td colSpan={8}>No self-pay service in these dates.</td></tr>}
        </tbody>
      </table>
      <dl className="bl-doc-totals"><dt>Total charges</dt><dd>{formatMoney(b.total_charges)}</dd><dt><strong>Total you paid</strong></dt><dd><strong>{formatMoney(b.total_paid)}</strong></dd></dl>
    </article>
  );
}
