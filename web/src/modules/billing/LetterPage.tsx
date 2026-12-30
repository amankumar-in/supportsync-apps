// The letter for an appeal, dispute or reconsideration, and the packet it goes with: cover sheet, letter, claim as billed, remittance, what was
// sent before and the chosen documents, laid out for paper. A person completes, prints, signs and sends it; nothing here signs or sends.
import { App, Button, Checkbox, Form, Skeleton } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { agencyToday, formatDate, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { Choose } from '../../ui/Choose';
import { Head, MoreActions, Notice, Page, Section } from '../../ui/Page';
import { useDocumentList } from '../documents/files/data';
import { MergeEditor } from '../documents/merge/MergeEditor';
import { useClaim } from './data';
import { isOpen, LETTER_FIELDS, LETTER_KINDS, letterTemplate, lettersGaps, mergeLetter, patchItem, serviceDates, type LetterFacts, type LetterKind } from './followUpData';
import { DECISION, KIND, SentDialog, useFollowUpWork, type FollowUpWork } from './FollowUpWork';
import { Service } from './Service';
import { codeText, copyText, count, errorText, label, LoadError, money, NoAccess, paths } from './shared';
import type { ClaimDetail, WorkItem } from './types';

const SORT = { key: 'created_at', dir: 'asc' as const }; const NO_FILTERS = {};

export function useLetterFacts(item: WorkItem, detail: ClaimDetail | undefined): LetterFacts {
  const { meta } = useMeta();
  return useMemo(() => {
    const claim = detail?.claim; const line = detail?.remittanceLines.find((l) => l.id === item.remittance_line_id); const charge = detail?.lines.find((l) => l.id === item.service_line_id); const address = meta.agency.address ?? {}; const provider = detail?.document.billingProvider;
    const street = [provider?.street ?? address.street, provider?.unit].filter(Boolean).join(' '); const city = [provider?.city ?? address.city, [provider?.state ?? address.state, provider?.zip ?? address.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    return {
      agencyName: provider?.name ?? meta.agency.legal_name ?? meta.agency.name, agencyAddress: [street, city].filter(Boolean).join('\n'), agencyPhone: formatPhone(provider?.phone ?? meta.agency.phone ?? ''), agencyNpi: provider?.npi ?? meta.agency.npi ?? '',
      senderName: meta.user.name, senderTitle: meta.membership.title ?? '', payerName: detail?.document.payer.name ?? label(item, 'payer_id', ''), memberName: label(item, 'member_id', ''), memberId: detail?.document.subscriber.memberId ?? '',
      claimNumber: claim?.number ?? label(item, 'claim_id', ''), payerClaimNumber: claim?.payer_claim_number ?? line?.payer_claim_number ?? '', serviceDates: serviceDates(claim, line), codes: charge ? codeText(charge) : line ? codeText(line) : [...new Set((detail?.lines ?? []).map((l) => codeText(l)))].join(', '),
      billed: line?.billed != null ? money(line.billed) : charge?.charge != null ? money(charge.charge) : claim ? money(claim.total_charge) : '', paid: line?.paid != null ? money(line.paid) : claim ? money(claim.total_paid) : '',
      amount: item.amount != null ? money(item.amount) : '', reasonCodes: item.payer_reason_codes ?? '', reasonText: item.payer_reason_text ?? '', remittanceDate: formatDate(item.notice_on ?? item.received_on), today: formatDate(agencyToday()),
    };
  }, [item, detail, meta]);
}

export function LetterPage() {
  const { id } = useParams(); const { can } = useMeta(); const allowed = can('work_item.view') && can('claim.view'); const query = useRecord('work_item', allowed ? id : undefined); const item = query.data as WorkItem | undefined; const claim = useClaim(item?.claim_id ?? undefined); const work = useFollowUpWork(allowed ? id : null);
  const back = { to: id ? paths.followUpItem(id) : paths.followUp, label: item ? String(item.number) : 'Follow-up' }; const error = query.error ?? claim.error ?? work.error;
  if (!allowed) return <Page cards parts className="is-setup"><NoAccess what="write letters to payers" /></Page>;
  if (error) return <Page cards parts className="is-setup"><Head title="Appeal letter and packet" back={back} /><LoadError error={error} onRetry={() => { void query.refetch(); void claim.refetch(); void work.refetch(); }} title="Could not load the letter" /></Page>;
  if (!item || !work.data || claim.isLoading) return <Page cards parts className="is-setup"><Head title="Appeal letter and packet" back={back} /><Skeleton active paragraph={{ rows: 12 }} /></Page>;
  return <Letter key={item.id} item={item} detail={claim.data} work={work.data} back={back} />;
}

function Letter({ item, detail, work, back }: { item: WorkItem; detail: ClaimDetail | undefined; work: FollowUpWork; back: { to: string; label: string } }) {
  const { can } = useMeta(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const drafted = (useLocation().state as { body?: string } | null)?.body ?? null; const facts = useLetterFacts(item, detail); const canEdit = can('work_item.edit') && isOpen(item);
  // The saved letter first, then an accepted draft, then the agency's own letter for this payer and reason, then the plain one.
  const start = (kind: LetterKind) => letterTemplate(kind, drafted ?? work.letters.find((l) => l.kind === kind)?.text);
  const own = !drafted && item.letter_text ? { kind: item.letter_kind as LetterKind, text: item.letter_text } : null; const first: LetterKind = own?.kind ?? (item.type === 'underpayment' ? 'dispute' : work.letters[0]?.kind ?? 'appeal');
  const [kind, setKind] = useState<LetterKind>(first); const [text, setText] = useState(own?.text ?? start(first)); const [round, setRound] = useState(0); const [state, setState] = useState<'same' | 'changed' | 'saved' | 'failed'>(drafted ? 'changed' : 'same'); const [left, setLeft] = useState<string[]>([]); const [sent, setSent] = useState(false);
  const now = useRef({ kind, text }); useEffect(() => { now.current = { kind, text }; });
  const save = async () => { const what = now.current; try { await patchItem(item.id, { letter_kind: what.kind, letter_text: what.text }); setState(now.current.text === what.text && now.current.kind === what.kind ? 'saved' : 'changed'); return true; } catch (e) { setState('failed'); message.error(errorText(e)); return false; } };
  const saveNow = useRef(save); useEffect(() => { saveNow.current = save; });
  useEffect(() => { if (state !== 'changed' || !canEdit) return undefined; const t = setTimeout(() => void saveNow.current(), 1200); return () => clearTimeout(t); }, [state, text, kind, canEdit]);
  const fresh = (next: LetterKind) => { setKind(next); setText(start(next)); setRound((r) => r + 1); setState('changed'); };
  const change = (next: LetterKind) => (text === start(kind) ? fresh(next) : modal.confirm({ title: 'Start another letter?', content: 'Your changes to this letter will be replaced.', okText: 'Start another letter', onOk: () => fresh(next) }));

  const scope = useMemo(() => ({ view: 'all' as const, record: { object: 'work_item', id: item.id } }), [item.id]); const files = useDocumentList(scope, NO_FILTERS, SORT, 1, 100); const docs = (files.data?.documents ?? []) as Array<{ id: string; name: string; pages: number | null; document_date: string | null }>; const included = docs.filter((d) => !left.includes(d.id));
  const letter = mergeLetter(text, facts); const gaps = lettersGaps(text, facts); const claim = detail?.claim; const lines = (detail?.lines ?? []).filter((l) => !item.service_line_id || l.id === item.service_line_id);
  const remit = (detail?.remittanceLines ?? []).filter((l) => !item.service_line_id || l.service_line_id === item.service_line_id || l.id === item.remittance_line_id); const parts = ['Letter', 'Claim as billed', ...(remit.length ? ['Remittance'] : []), ...(work.steps.length ? ['Earlier appeals and decisions'] : []), ...(included.length ? ['Supporting documents'] : [])]; const no = (part: string) => parts.indexOf(part) + 1;
  const next = () => { const box = document.querySelector<HTMLElement>('.bl-letter .dm-words'); if (!box) return; const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); for (let n = walk.nextNode(); n; n = walk.nextNode()) { const hit = /\[[^\]\n]{8,}\]/.exec(n.textContent ?? ''); if (!hit) continue; box.focus(); const range = document.createRange(); range.setStart(n, hit.index); range.setEnd(n, hit.index + hit[0].length); const chosen = window.getSelection(); chosen?.removeAllRanges(); chosen?.addRange(range); n.parentElement?.scrollIntoView({ block: 'center' }); return; } };
  const print = async () => { if (state === 'changed' && canEdit && !(await save())) return; window.print(); };
  return (
    <Page cards parts className="bl-letter is-setup">
      <Head tab="Appeal letter and packet" title="Appeal letter and packet" back={back} status={state === 'same' ? undefined : <span className="ss-quiet">{state === 'saved' ? 'Saved' : state === 'failed' ? 'Not saved' : 'Saving'}</span>} about={`${KIND[kind]} to ${facts.payerName || 'the payer'}, claim ${facts.claimNumber.replaceAll('-', '\u2011')},\u00a0${facts.amount}`}
        actions={<><MoreActions items={[{ key: 'copy', label: 'Copy the letter', onClick: () => void copyText(letter).then((ok) => (ok ? message.success('Letter copied') : message.error('Could not copy'))) }, ...(canEdit ? [{ key: 'reset', label: 'Start again', onClick: () => modal.confirm({ title: 'Start the letter again?', content: 'Your text will be replaced with the default text.', okText: 'Start again', okButtonProps: { danger: true }, onOk: () => fresh(kind) }) }] : [])]}>{canEdit && !work.open && <Button data-saves onClick={() => setSent(true)}>Record as sent</Button>}{gaps.open > 0 && <Button onClick={() => void print()}>Print or save as PDF</Button>}</MoreActions>{!gaps.open && <Button type="primary" onClick={() => void print()}>Print or save as PDF</Button>}</>} />
      <Notice of={[
        gaps.open > 0 && { tone: 'warn', title: `${count(gaps.open, 'placeholder')} left to fill in`, why: 'Replace each one in your own words.', action: canEdit && <Button onClick={next}>Go to the next one</Button> },
        gaps.empty.length > 0 && { tone: 'warn', title: `Not on file: ${gaps.empty.join(', ')}`, why: 'Enter it in the letter or add it to the record.' },
        work.open && { tone: 'info', title: `${KIND[work.open.kind]} sent ${formatDate(work.open.sent_on)}`, why: 'Record its decision before another one is recorded as sent.' },
      ]} />
      <Section title="Letter" className="bl-no-print">
        <Form layout="vertical" component="div" className="bl-letter-form">
          <Form.Item label="Type"><Choose label="Type" options={LETTER_KINDS} value={kind} onChange={change} disabled={!canEdit} /></Form.Item>
          <MergeEditor key={round} value={text} groups={LETTER_FIELDS} label="Letter" disabled={!canEdit} onChange={(v) => { setText(v); setState('changed'); }} />
        </Form>
      </Section>
      <Section title="Documents to enclose" className="bl-no-print">
        {files.isLoading ? <Skeleton active title={false} paragraph={{ rows: 2 }} /> : files.error ? <LoadError error={files.error} title="Could not load the documents" /> : docs.length ? <Checkbox.Group className="bl-stack-tight l-grid l-g8" value={included.map((d) => d.id)} onChange={(v) => setLeft(docs.map((d) => d.id).filter((x) => !(v as string[]).includes(x)))} options={docs.map((d) => ({ value: d.id, label: `${d.name}${d.pages ? `, ${count(d.pages, 'page')}` : ''}` }))} />
          : <p className="ss-quiet">None yet. Documents you add to <Button type="link" className="ss-inline-link" onClick={() => navigate(back.to)}>{back.label}</Button> are listed here.</p>}
      </Section>
      <Section title="Packet" className="bl-packet-section">
        <article className="bl-packet-sheet" aria-label="Packet as printed">
          <section className="bl-packet-page l-grid l-g12">
            <h1>{KIND[kind]}</h1>
            <dl className="bl-kv">
              <dt>From</dt><dd>{facts.agencyName}{facts.agencyNpi ? `, NPI ${facts.agencyNpi}` : ''}</dd><dt>To</dt><dd>{facts.payerName}</dd><dt>Member</dt><dd>{facts.memberName}{facts.memberId ? `, ID ${facts.memberId}` : ''}</dd><dt>Claim</dt><dd>{facts.claimNumber}{facts.payerClaimNumber ? `, payer claim number ${facts.payerClaimNumber}` : ''}</dd>
              <dt>Dates of service</dt><dd>{facts.serviceDates || 'Not recorded'}</dd><dt>Amount in question</dt><dd>{facts.amount || 'Not recorded'}</dd><dt>Payer reason</dt><dd>{[facts.reasonCodes, facts.reasonText].filter(Boolean).join(': ') || 'Not recorded'}</dd><dt>Prepared</dt><dd>{facts.today} by {facts.senderName}</dd>
            </dl>
            <h2>Contents</h2><ol>{parts.map((x) => <li key={x}>{x}{x === 'Supporting documents' ? ` (${included.length})` : ''}</li>)}</ol>
          </section>
          <section className="bl-packet-page l-grid l-g12"><h2>1. Letter</h2><pre className="bl-packet-letter">{letter}</pre></section>
          <section className="bl-packet-page l-grid l-g12">
            <h2>2. Claim as billed</h2>
            {claim && <dl className="bl-kv"><dt>Claim number</dt><dd>{claim.number}</dd><dt>Payer claim number</dt><dd>{claim.payer_claim_number ?? 'Not recorded'}</dd><dt>Billing provider</dt><dd>{detail?.document.billingProvider.name}{detail?.document.billingProvider.npi ? `, NPI ${detail.document.billingProvider.npi}` : ''}</dd><dt>Total billed</dt><dd>{money(claim.total_charge)}</dd></dl>}
            <div className="l-scroll"><table className="bl-packet-table"><thead><tr><th>Date of service</th><th>Code</th><th>Units</th><th>Place of service</th><th>Diagnosis</th><th>Billed</th></tr></thead><tbody>{lines.map((l) => <tr key={l.id}><td>{formatDate(l.service_date)}</td><td><Service row={l} /></td><td>{l.units}</td><td>{l.place_of_service ?? ''}</td><td>{[l.diagnosis_1, l.diagnosis_2, l.diagnosis_3, l.diagnosis_4].filter(Boolean).join(', ')}</td><td>{money(l.charge)}</td></tr>)}</tbody></table></div>
          </section>
          {remit.length > 0 && <section className="bl-packet-page l-grid l-g12"><h2>{no('Remittance')}. Remittance</h2>
            <div className="l-scroll"><table className="bl-packet-table"><thead><tr><th>Date of service</th><th>Code</th><th>Billed</th><th>Allowed</th><th>Paid</th><th>Payer reasons</th></tr></thead><tbody>{remit.map((l) => <tr key={l.id}><td>{formatDate(l.service_date)}</td><td><Service row={l} /></td><td>{money(l.billed)}</td><td>{l.allowed == null ? '' : money(l.allowed)}</td><td>{money(l.paid)}</td><td>{[l.adjustment_summary, l.remark_codes].filter(Boolean).join(', ')}</td></tr>)}</tbody></table></div></section>}
          {work.steps.length > 0 && <section className="bl-packet-page l-grid l-g12"><h2>{no('Earlier appeals and decisions')}. Earlier appeals and decisions</h2>
            <div className="l-scroll"><table className="bl-packet-table"><thead><tr><th>Sent</th><th>What</th><th>Reference</th><th>Decision</th><th>Date</th></tr></thead><tbody>{work.steps.map((s) => <tr key={s.id}><td>{formatDate(s.sent_on)}</td><td>{KIND[s.kind]}, level {s.level}</td><td>{s.reference ?? ''}</td><td>{s.decision ? DECISION[s.decision] : 'No decision yet'}</td><td>{formatDate(s.decision_on)}</td></tr>)}</tbody></table></div></section>}
          {included.length > 0 && <section className="bl-packet-page l-grid l-g12"><h2>{no('Supporting documents')}. Supporting documents</h2>
            <div className="l-scroll"><table className="bl-packet-table"><thead><tr><th>No.</th><th>Document</th><th>Date</th><th>Pages</th></tr></thead><tbody>{included.map((d, i) => <tr key={d.id}><td>{i + 1}</td><td>{d.name}</td><td>{formatDate(d.document_date)}</td><td>{d.pages ?? ''}</td></tr>)}</tbody></table></div></section>}
        </article>
      </Section>
      {sent && <SentDialog item={item} work={work} kind={kind} letter={letter} onClose={() => { setSent(false); }} />}
    </Page>
  );
}
