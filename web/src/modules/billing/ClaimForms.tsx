// The same claim as each output: the CMS-1500 or UB-04 boxes with their source and messages, the electronic claim, the worksheet for a payer's
// website, the invoice and the correction. The one that this claim goes out as comes first.
import { App, Button, Select, Skeleton } from 'antd';
import { Fragment, useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Nothing, Notice, Section, Status } from '../../ui/Page';
import { fetchBytes, saveBytes } from '../documents/api';
import { placeName, placeOf } from './claimShared';
import { useBilling } from './data';
import { copyText, count, LoadError, paths, saveText, usePhone } from './shared';
import type { Claim } from './types';

interface FormBox { box: string; label: string; value: string | null; note?: string; source?: { object: string; id: string; name: string; changed: boolean } | null; messages?: Array<{ level: 'error' | 'warning'; message: string }> }
interface Line24 { line: number; '24A_from': string; '24A_to': string; '24B_place_of_service': string; '24D_procedure': string; '24_shaded'?: string; '24D_modifiers': string[]; '24E_diagnosis_pointer': string; '24F_charges': string; '24G_units': string; '24J_rendering_npi': string }
interface Ub04Line { line: number; '42_revenue_code': string; '43_description': string; '44_hcpcs': string; '45_service_date': string; '46_units': string; '47_total_charges': string; '48_non_covered': string }
interface Paper { form: string; carrier?: { name: string; address: string | null }; boxes: FormBox[]; lines: Array<Line24 | Ub04Line>; pages: number; copy?: string | null }
interface Worksheet { fields: Array<{ item: string; label: string; value: string | null }>; lines: Array<Line24 | Ub04Line>; total: string }

type View = 'paper' | '837' | 'worksheet' | 'invoice' | 'correction';
/** The invoice as an Excel file, in the plan's or the county contract's layout. */
export async function downloadInvoice(claim: Claim): Promise<string> { const f = await fetchBytes(`/api/billing/claims/${claim.id}/invoice.xlsx`); saveBytes(f.data, f.type, f.name); return 'Invoice downloaded'; }

export function ClaimForms({ claim, way }: { claim: Claim; way: string }) {
  const phone = usePhone(); const facility = claim.form === '837i'; const invoice = claim.form === 'invoice'; const correction = ['7', '8'].includes(String(claim.frequency)) && Boolean(claim.original_claim_id);
  const all: Array<{ value: View; label: string } | false> = [correction && { value: 'correction', label: 'Correction' }, !invoice && { value: '837', label: 'Electronic claim' }, !invoice && { value: 'paper', label: facility ? 'UB-04' : 'CMS-1500' }, !invoice && { value: 'worksheet', label: 'Website worksheet' }, invoice && { value: 'invoice', label: 'Invoice' }];
  const options = all.filter((x) => x !== false);
  const [view, setView] = useState<View>(invoice ? 'invoice' : way === 'portal' ? (correction ? 'correction' : 'worksheet') : way === 'paper' ? 'paper' : '837');
  return (
    <>
      {options.length > 1 && (phone ? <Select aria-label="Form" className="ss-full" options={options} value={view} onChange={setView} /> : <Choose view label="Form" options={options} value={view} onChange={setView} />)}
      {view === 'paper' && <PaperView claim={claim} facility={facility} />}{view === '837' && <EdiView claim={claim} facility={facility} />}{view === 'worksheet' && <WorksheetView claim={claim} />}{view === 'invoice' && <InvoiceView claim={claim} />}{view === 'correction' && <CorrectionView claim={claim} />}
    </>
  );
}
function useForm<T>(claim: Claim, name: string, title: string): { data?: T; wait: ReactNode } {
  const q = useBilling<T>([`claim-${name}`, claim.id, claim.updated_at], `/claims/${claim.id}/${name}`);
  return { data: q.data, wait: q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title={title} /> : <Skeleton active paragraph={{ rows: 8 }} /> };
}

const code = (v: ReactNode) => <span className="bl-code">{v || 'None'}</span>;
function LineTable({ lines }: { lines: Array<Line24 | Ub04Line> }) {
  if (lines[0] && '42_revenue_code' in lines[0]) return <DataTable<Ub04Line> scroll={{ x: 'max-content' }} opens={null} size="small" rowKey="line" pagination={false} dataSource={lines as Ub04Line[]} cards={['45 Date', '46 Units', '47 Charges']} columns={[
    { title: '42 Revenue code', key: '42', render: (_, l) => <b>{code(l['42_revenue_code'])}</b> }, { title: '43 Description', key: '43', render: (_, l) => l['43_description'] || 'None' }, { title: '44 Code', key: '44', render: (_, l) => code(l['44_hcpcs']) }, { title: '45 Date', key: '45', render: (_, l) => l['45_service_date'] },
    { title: '46 Units', key: '46', align: 'right', render: (_, l) => l['46_units'] }, { title: '47 Charges', key: '47', align: 'right', render: (_, l) => `$${l['47_total_charges']}` }, { title: '48 Not covered', key: '48', align: 'right', render: (_, l) => (l['48_non_covered'] ? `$${l['48_non_covered']}` : '$0.00') },
  ]} />;
  return <DataTable<Line24> scroll={{ x: 'max-content' }} opens={null} size="small" rowKey="line" pagination={false} dataSource={lines as Line24[]} cards={['24A Dates', '24F Charges', '24G Units']} columns={[
    { title: '24D Code', key: 'd', render: (_, l) => <><b>{code([l['24D_procedure'], ...l['24D_modifiers']].join(' '))}</b>{l['24_shaded'] && <p className="ss-quiet">{l['24_shaded']}</p>}</> }, { title: '24A Dates', key: 'a', render: (_, l) => (l['24A_from'] === l['24A_to'] ? l['24A_from'] : `${l['24A_from']} to ${l['24A_to']}`) }, { title: '24B Place', key: 'b', render: (_, l) => l['24B_place_of_service'] },
    { title: '24E Pointer', key: 'e', render: (_, l) => l['24E_diagnosis_pointer'] || 'None' }, { title: '24F Charges', key: 'f', align: 'right', render: (_, l) => `$${l['24F_charges']}` }, { title: '24G Units', key: 'g', align: 'right', render: (_, l) => l['24G_units'] }, { title: '24J Rendering NPI', key: 'j', render: (_, l) => code(l['24J_rendering_npi']) },
  ]} />;
}

function PaperView({ claim, facility }: { claim: Claim; facility: boolean }) {
  const name = facility ? 'UB-04' : 'CMS-1500'; const { data: form, wait } = useForm<Paper>(claim, facility ? 'ub04' : 'cms1500', `Could not load the ${name}`); const [empty, setEmpty] = useState(false); const navigate = useNavigate(); if (!form) return wait;
  const boxes = empty ? form.boxes : form.boxes.filter((b) => b.value !== null || b.note || b.messages?.length);
  return (
    <>
      <Section title={form.copy ?? form.form} extra={<span className="bl-row"><Button size="small" type="text" onClick={() => setEmpty(!empty)}>{empty ? 'Hide empty boxes' : 'Show empty boxes'}</Button><Button size="small" onClick={() => void navigate(`${paths.claims}/print?ids=${claim.id}`)}>Print</Button></span>}>
        <DataTable<FormBox> scroll={{ x: 'max-content' }} opens={null} size="small" rowKey="box" pagination={false} dataSource={boxes} cards={['Value', 'From']} columns={[
          { title: 'Box', key: 'box', render: (_, b) => <><b>{b.box}</b> {b.label}</> },
          { title: 'Value', key: 'value', render: (_, b) => <>{b.value ? <span className="bl-mono">{b.value}</span> : <span className="ss-quiet">{b.note ?? 'Empty'}</span>}{b.messages?.map((m) => <p key={m.message}><Status tone={m.level === 'error' ? 'bad' : 'warn'}>{m.message}</Status></p>)}</> },
          { title: 'From', key: 'from', render: (_, b) => (b.source ? <><Link to={placeOf(b.source.object, b.source.id)}>{placeName(b.source.object)}</Link>{b.source.changed && ', changed since approval'}</> : null) },
        ]} />
      </Section>
      <Section title="Service lines" count={form.lines.length}><LineTable lines={form.lines} /></Section>
    </>
  );
}

/** What a segment of the electronic claim holds, for a person who does not read X12. */
const SEGMENT: Record<string, string> = { ISA: 'Envelope', GS: 'Group', ST: 'Start of the claim file', BHT: 'File reference', NM1: 'Name and ID', N3: 'Street', N4: 'City, state and ZIP', PER: 'Contact', HL: 'Level', PRV: 'Provider specialty', SBR: 'Coverage', DMG: 'Date of birth and sex', CLM: 'Claim', DTP: 'Date', DTM: 'Date', REF: 'Reference number', HI: 'Diagnoses and codes', LX: 'Service line', SV1: 'Professional service', SV2: 'Institutional service', PWK: 'Attachment', NTE: 'Note', AMT: 'Amount', CAS: 'Adjustment', SVD: 'Paid by an earlier payer', OI: 'Other coverage', LIN: 'Drug', CTP: 'Drug quantity', CL1: 'Admission', SE: 'End of the claim file', GE: 'End of group', IEA: 'End of envelope' };
function EdiView({ claim, facility }: { claim: Claim; facility: boolean }) {
  const { data: p, wait } = useForm<{ text: string; valid: boolean; errors: string[]; note: string }>(claim, '837', 'Could not load the electronic claim'); const { message } = App.useApp(); if (!p) return wait;
  const kind = facility ? '837I' : '837P'; const segments = p.text.split(/~\s*/).filter(Boolean);
  return (
    <>
      <Notice of={p.errors.map((e) => ({ tone: 'bad' as const, title: e }))} />
      <Section title={`Electronic claim (${kind})`} extra={<span className="bl-row">{p.valid && <Status tone="good">Valid</Status>}<Button size="small" type="text" onClick={() => void copyText(p.text).then((ok) => (ok ? message.success('Copied') : message.error('Could not copy')))}>Copy</Button><Button size="small" onClick={() => saveText(`${claim.number}-preview-${kind}.edi`, p.text)}>Download</Button></span>}>
        <p className="ss-quiet">{p.note}</p>
        <ol className="bl-segments">{segments.map((s, i) => { const id = s.split(/[^A-Z0-9]/)[0] ?? ''; return <li key={`${i}-${id}`}><span className="ss-quiet">{SEGMENT[id] ?? id}</span><span className="bl-mono">{s}~</span></li>; })}</ol>
      </Section>
    </>
  );
}

function WorksheetView({ claim }: { claim: Claim }) {
  const { data: w, wait } = useForm<Worksheet>(claim, 'worksheet', 'Could not load the worksheet'); const { message } = App.useApp(); const phone = usePhone(); const [copied, setCopied] = useState<string[]>([]); if (!w) return wait;
  const copy = async (item: string, value: string | null) => { if (value && await copyText(value)) setCopied((c) => [...new Set([...c, item])]); else message.error('Could not copy'); };
  return (
    <>
      <Section title="To enter on the payer’s website" extra={<span className="ss-quiet">{copied.length ? `${copied.length} of ${count(w.fields.length, 'value')} copied` : null}</span>}>
        {phone && <p>Entering a claim on a payer’s website is easier on a larger screen.</p>}
        <DataTable scroll={{ x: 'max-content' }} opens={null} size="small" rowKey="item" pagination={false} dataSource={w.fields} cards={['Value']} columns={[
          { title: 'Item', key: 'i', render: (_, f) => <><b>{f.item}</b> {f.label}</> }, { title: 'Value', key: 'value', render: (_, f) => <span className="bl-mono">{f.value}</span> },
          { title: '', key: 'copy', render: (_, f) => <Button size="small" aria-label={`Copy ${f.label}`} onClick={() => void copy(f.item, f.value)}>{copied.includes(f.item) ? 'Copied' : 'Copy'}</Button> },
        ]} />
      </Section>
      <Section title="Service lines" count={w.lines.length} extra={<b>Total ${w.total}</b>}><LineTable lines={w.lines} /></Section>
    </>
  );
}

/** The data for the payer's own correction form or website, with what changed (BILL-208). */
function CorrectionView({ claim }: { claim: Claim }) {
  const { data, wait } = useForm<Record<string, unknown> & { layout: string; method: string }>(claim, 'correction-form', 'Could not load the correction'); if (!data) return wait; const { layout, method, ...tables } = data;
  return <><Notice of={[method === 'not_confirmed' && { tone: 'warn', title: 'This payer’s correction process isn’t confirmed', why: 'Ask the payer before sending this one.', action: <Link className="ant-btn ant-btn-default ant-btn-sm" to={placeOf('payer', claim.payer_id, 'correction_method')}>Health plan</Link> }]} />{method !== 'not_confirmed' && <p>{layout}</p>}<Groups tables={tables} /></>;
}
function InvoiceView({ claim }: { claim: Claim }) {
  const { data, wait } = useForm<Record<string, unknown> & { layout?: string; sent?: boolean }>(claim, 'invoice', 'Could not load the invoice'); if (!data) return wait; const { layout, sent, ...tables } = data;
  return <><p>{sent ? 'As submitted' : 'The invoice number is assigned when the submission is recorded'}{layout ? `. ${layout}` : ''}</p><Groups tables={tables} /></>;
}
/** Named groups of values: an object becomes names and values, a list becomes a table. */
function Groups({ tables }: { tables: Record<string, unknown> }) {
  const shown = Object.entries(tables).filter(([, v]) => v && typeof v === 'object' && !(Array.isArray(v) && !v.length)); const cell = (v: unknown) => (v === null || v === undefined || v === '' ? <span className="ss-quiet">Empty</span> : <span className="bl-mono">{String(v)}</span>);
  if (!shown.length) return <Nothing title="Nothing to show" />;
  return <>{shown.map(([name, value]) => <Section key={name} title={name.replace(/^./, (c) => c.toUpperCase())}>{Array.isArray(value)
    ? <DataTable opens={null} size="small" pagination={false} rowKey={(_, i) => String(i)} scroll={{ x: 'max-content' }} dataSource={value as Array<Record<string, unknown>>} cards={Object.keys((value as Array<Record<string, unknown>>)[0] ?? {}).slice(1)} columns={Object.keys((value as Array<Record<string, unknown>>)[0] ?? {}).map((k) => ({ title: k, key: k, render: (_: unknown, r: Record<string, unknown>) => cell(r[k]) }))} />
    : <dl className="bl-kv">{Object.entries(value as Record<string, unknown>).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{cell(v)}</dd></Fragment>)}</dl>}</Section>)}</>;
}
