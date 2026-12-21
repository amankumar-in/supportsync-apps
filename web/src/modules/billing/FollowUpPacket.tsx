// A dispute or appeal packet for one follow-up item, laid out for printing or saving as a PDF: a cover sheet with an
// index, the letter, the claim as billed, the payer's remittance for it, what was already sent, and the list of
// evidence a person chose. A person completes, signs and sends it. Nothing here signs or sends.
import { PrinterOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Input, Select, Skeleton, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useRecord } from '../../lib/records';
import { useDocumentList } from '../documents/files/data';
import { useClaim } from './data';
import { LETTER_KINDS, letterTemplate, mergeLetter, type LetterKind } from './followUpData';
import { useLetterFacts } from './FollowUpLetter';
import { useFollowUpWork } from './FollowUpWork';
import { BillingPage, codeText, LoadError, money, paths } from './shared';
import type { ClaimDetail, WorkItem } from './types';

const SORT = { key: 'created_at', dir: 'asc' as const };
const NO_FILTERS = {};
const DECISIONS = { overturned_full: 'Overturned in full', overturned_part: 'Overturned in part', upheld: 'Upheld', withdrawn: 'Withdrawn by the agency' } as const;

function Packet({ item, detail }: { item: WorkItem; detail: ClaimDetail | undefined }) {
  const facts = useLetterFacts(item, detail);
  const work = useFollowUpWork(item.id);
  const scope = useMemo(() => ({ view: 'all' as const, record: { object: 'work_item', id: item.id } }), [item.id]);
  const files = useDocumentList(scope, NO_FILTERS, SORT, 1, 100);
  const [kind, setKind] = useState<LetterKind>(item.type === 'underpayment' ? 'dispute' : 'appeal');
  const [edited, setEdited] = useState<string | null>(null);
  const [left, setLeft] = useState<string[]>([]);
  const letter = edited ?? mergeLetter(letterTemplate(kind), facts);
  const claim = detail?.claim;
  const remit = (detail?.remittanceLines ?? []).filter((l) => !item.service_line_id || l.service_line_id === item.service_line_id || l.id === item.remittance_line_id);
  const lines = (detail?.lines ?? []).filter((l) => !item.service_line_id || l.id === item.service_line_id);
  const docs = ((files.data?.documents ?? []) as Array<{ id: string; name: string; number: string; pages: number | null; document_date: string | null; category: string | null }>);
  const included = docs.filter((d) => !left.includes(d.id));
  const index = ['Letter', 'The claim as billed', ...(remit.length ? ['The payer’s remittance for this claim'] : []), ...((work.data?.steps.length ?? 0) ? ['What was sent before, and the payer’s decisions'] : []), ...(included.length ? [`Evidence (${included.length} ${included.length === 1 ? 'document' : 'documents'}, attached behind this packet)`] : [])];
  const kindLabel = LETTER_KINDS.find((k) => k.value === kind)?.label ?? 'Appeal';

  return (
    <div className="bl-packet">
      <div className="bl-packet-tools bl-no-print">
        <Alert type="info" showIcon title="A person completes, signs and sends this packet" description="SupportSync puts the facts on file in order. It does not sign, send or decide what to argue. Edit the letter, choose the evidence, then print it or save it as a PDF and add the evidence files behind it." />
        <div className="bl-row">
          <label htmlFor="bl-packet-kind">Kind of packet</label>
          <Select id="bl-packet-kind" className="bl-fu-letter-kind" value={kind} onChange={(v) => { setKind(v); setEdited(null); }} options={LETTER_KINDS.map((k) => ({ value: k.value, label: k.label }))} />
          <Button type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>Print or save as PDF</Button>
        </div>
        <label htmlFor="bl-packet-letter"><Typography.Text strong>The letter</Typography.Text></label>
        <Input.TextArea id="bl-packet-letter" className="bl-fu-letter" value={letter} onChange={(e) => setEdited(e.target.value)} autoSize={{ minRows: 10, maxRows: 24 }} />
        <div>
          <Typography.Text strong>Evidence to list</Typography.Text>
          <div className="bl-hint">Files attached to this follow-up item. Attach more from the item’s Files section. Untick one to leave it out of the index.</div>
          {files.isLoading ? <Skeleton active paragraph={{ rows: 1 }} title={false} /> : docs.length === 0
            ? <Typography.Paragraph type="secondary">No files are attached to this item yet.</Typography.Paragraph>
            : <Checkbox.Group className="bl-ovp-checks" value={included.map((d) => d.id)} onChange={(v) => setLeft(docs.map((d) => d.id).filter((id) => !(v as string[]).includes(id)))} options={docs.map((d) => ({ value: d.id, label: `${d.name}${d.pages ? ` (${d.pages} ${d.pages === 1 ? 'page' : 'pages'})` : ''}` }))} />}
        </div>
      </div>

      <article className="bl-packet-sheet" aria-label="Packet">
        <section className="bl-packet-page">
          <h1>Packet: {kindLabel.charAt(0).toLowerCase() + kindLabel.slice(1)}</h1>
          <dl className="bl-kv">
            <dt>From</dt><dd>{facts.agencyName}{facts.agencyNpi ? `, NPI ${facts.agencyNpi}` : ''}</dd>
            <dt>To</dt><dd>{facts.payerName}</dd>
            <dt>Member</dt><dd>{facts.memberName}{facts.memberId ? `, ID ${facts.memberId}` : ''}</dd>
            <dt>Claim</dt><dd>{facts.claimNumber}{facts.payerClaimNumber ? ` (payer’s number ${facts.payerClaimNumber})` : ''}</dd>
            <dt>Dates of service</dt><dd>{facts.serviceDates || '—'}</dd>
            <dt>Amount in question</dt><dd>{facts.amount || '—'}</dd>
            <dt>Payer’s reason</dt><dd>{[facts.reasonCodes, facts.reasonText].filter(Boolean).join(' · ') || '—'}</dd>
            <dt>Prepared</dt><dd>{facts.today} by {facts.senderName}</dd>
          </dl>
          <h2>Contents</h2>
          <ol>{index.map((line) => <li key={line}>{line}</li>)}</ol>
        </section>

        <section className="bl-packet-page">
          <h2>1. Letter</h2>
          <pre className="bl-packet-letter">{letter}</pre>
        </section>

        <section className="bl-packet-page">
          <h2>2. The claim as billed</h2>
          {claim && (
            <dl className="bl-kv">
              <dt>Claim number</dt><dd>{claim.number}</dd>
              <dt>Payer’s claim number</dt><dd>{claim.payer_claim_number ?? '—'}</dd>
              <dt>Billing provider</dt><dd>{detail?.document.billingProvider.name}{detail?.document.billingProvider.npi ? `, NPI ${detail.document.billingProvider.npi}` : ''}</dd>
              <dt>Total billed</dt><dd>{money(claim.total_charge)}</dd>
            </dl>
          )}
          <table className="bl-packet-table">
            <thead><tr><th>Date of service</th><th>Code</th><th>Units</th><th>Place</th><th>Diagnosis</th><th>Billed</th></tr></thead>
            <tbody>{lines.map((l) => <tr key={l.id}><td>{formatDate(l.service_date)}</td><td>{codeText(l)}</td><td>{l.units}</td><td>{l.place_of_service ?? ''}</td><td>{[l.diagnosis_1, l.diagnosis_2, l.diagnosis_3, l.diagnosis_4].filter(Boolean).join(', ')}</td><td>{money(l.charge)}</td></tr>)}</tbody>
          </table>
        </section>

        {remit.length > 0 && (
          <section className="bl-packet-page">
            <h2>3. The payer’s remittance for this claim</h2>
            <table className="bl-packet-table">
              <thead><tr><th>Date of service</th><th>Code</th><th>Billed</th><th>Allowed</th><th>Paid</th><th>Reasons the payer gave</th></tr></thead>
              <tbody>{remit.map((l) => <tr key={l.id}><td>{formatDate(l.service_date)}</td><td>{[l.service_code, l.modifiers].filter(Boolean).join(' ')}</td><td>{money(l.billed)}</td><td>{l.allowed == null ? '' : money(l.allowed)}</td><td>{money(l.paid)}</td><td>{[l.adjustment_summary, l.remark_codes].filter(Boolean).join(' · ')}</td></tr>)}</tbody>
            </table>
          </section>
        )}

        {(work.data?.steps.length ?? 0) > 0 && (
          <section className="bl-packet-page">
            <h2>{remit.length ? 4 : 3}. What was sent before, and the payer’s decisions</h2>
            <table className="bl-packet-table">
              <thead><tr><th>Sent</th><th>What</th><th>Reference</th><th>Decision</th><th>Date</th></tr></thead>
              <tbody>{work.data!.steps.map((s) => <tr key={s.id}><td>{formatDate(s.sent_on)}</td><td>{s.kind === 'dispute' ? 'Payment dispute' : s.kind === 'appeal' ? 'Appeal' : 'Request to reconsider'}, level {s.level}</td><td>{s.reference ?? ''}</td><td>{s.decision ? DECISIONS[s.decision] : 'No decision yet'}</td><td>{s.decision_on ? formatDate(s.decision_on) : ''}</td></tr>)}</tbody>
            </table>
          </section>
        )}

        {included.length > 0 && (
          <section className="bl-packet-page">
            <h2>Evidence attached behind this packet</h2>
            <table className="bl-packet-table">
              <thead><tr><th>#</th><th>Document</th><th>Dated</th><th>Pages</th></tr></thead>
              <tbody>{included.map((d, i) => <tr key={d.id}><td>{i + 1}</td><td>{d.name}</td><td>{d.document_date ? formatDate(d.document_date) : ''}</td><td>{d.pages ?? ''}</td></tr>)}</tbody>
            </table>
          </section>
        )}
      </article>
    </div>
  );
}

export function FollowUpPacketPage() {
  const { id } = useParams();
  const query = useRecord('work_item', id);
  const item = query.data as WorkItem | undefined;
  const claim = useClaim(item?.claim_id ?? undefined);
  return (
    <BillingPage title={item ? `Packet for ${item.number}` : 'Packet'} about={<Link to={`${paths.followUp}${item ? `?item=${item.id}` : ''}`}>Back to the follow-up item</Link>}>
      {(query.isLoading || claim.isLoading) && <Skeleton active paragraph={{ rows: 8 }} />}
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this follow-up item" /> : null}
      {item && !claim.isLoading && <Packet key={item.id} item={item} detail={claim.data} />}
    </BillingPage>
  );
}
