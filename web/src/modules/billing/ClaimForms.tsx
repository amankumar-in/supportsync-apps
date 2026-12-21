// The same claim drawn as each output: the CMS-1500 boxes, the 837P file, the payer-website worksheet and the DHCS invoice.
import { CopyOutlined, DownloadOutlined, PrinterOutlined } from '@ant-design/icons';
import { Alert, App, Button, Segmented, Skeleton, Space, Table, Tag, Typography } from 'antd';
import { Fragment, useState } from 'react';
import { useBilling } from './data';
import { copyText, LoadError, saveText, usePhone } from './shared';
import type { Claim } from './types';

interface FormBox { box: string; label: string; value: string | null; note?: string }
interface Line24 { line: number; '24A_from': string; '24A_to': string; '24B_place_of_service': string; '24D_procedure': string; '24D_modifiers': string[]; '24E_diagnosis_pointer': string; '24F_charges': string; '24G_units': string; '24J_rendering_npi': string }
interface Cms1500 { form: string; carrier: { name: string; address: string | null }; boxes: FormBox[]; lines: Line24[]; pages: number }
interface Worksheet { claimNumber: string; payer: string; notice: string; fields: Array<{ item: string; label: string; value: string | null }>; lines: Line24[]; total: string }
interface Preview { text: string; valid: boolean; errors: string[]; note: string }
type Invoice = Record<string, unknown> & { layout?: string; sent?: boolean };

type View = 'cms1500' | '837p' | 'worksheet' | 'invoice' | 'correction';

/** Which outputs fit the claim: everything electronic shows the 837P; portal, paper and invoice routes show their own sheet first. */
export function ClaimForms({ claim, route }: { claim: Claim; route: string | null }) {
  const correction = claim.frequency === '7' || claim.frequency === '8';
  const first: View = correction && route === 'portal' ? 'correction' : route === 'portal' ? 'worksheet' : route === 'invoice' || claim.form === 'invoice' ? 'invoice' : route === 'paper' ? 'cms1500' : '837p';
  const [view, setView] = useState<View>(first);
  const phone = usePhone();
  return (
    <div className="bl-stack">
      <Typography.Paragraph type="secondary">Every output is drawn from the one stored claim, so they always carry the same data. {claim.status === 'draft' ? 'This draft changes as its charges are corrected; approval freezes it.' : 'This is the claim as approved.'}</Typography.Paragraph>
      <Segmented
        block={!phone} vertical={phone} value={view} onChange={(v) => setView(v as View)} aria-label="Which form to show"
        options={[...(correction ? [{ value: 'correction', label: 'Payer correction form' }] : []), { value: '837p', label: 'Electronic claim (837P)' }, { value: 'cms1500', label: 'CMS-1500 paper form' }, { value: 'worksheet', label: 'Payer website worksheet' }, { value: 'invoice', label: 'DHCS invoice' }]}
      />
      {view === 'cms1500' && <Cms1500View claim={claim} />}
      {view === '837p' && <EdiView claim={claim} />}
      {view === 'worksheet' && <WorksheetView claim={claim} />}
      {view === 'invoice' && <InvoiceView claim={claim} />}
      {view === 'correction' && <CorrectionView claim={claim} />}
    </div>
  );
}

const lineColumns = [
  { title: '24A Dates', key: 'a', render: (_: unknown, l: Line24) => (l['24A_from'] === l['24A_to'] ? l['24A_from'] : `${l['24A_from']} – ${l['24A_to']}`) },
  { title: '24B Place', key: 'b', render: (_: unknown, l: Line24) => l['24B_place_of_service'] },
  { title: '24D Code and modifiers', key: 'd', render: (_: unknown, l: Line24) => <span className="bl-code">{[l['24D_procedure'], ...l['24D_modifiers']].join(' ')}</span> },
  { title: '24E Pointer', key: 'e', render: (_: unknown, l: Line24) => l['24E_diagnosis_pointer'] },
  { title: '24F Charges', key: 'f', align: 'right' as const, render: (_: unknown, l: Line24) => `$${l['24F_charges']}` },
  { title: '24G Units', key: 'g', align: 'right' as const, render: (_: unknown, l: Line24) => l['24G_units'] },
  { title: '24J Rendering NPI', key: 'j', render: (_: unknown, l: Line24) => l['24J_rendering_npi'] || '—' },
];

function Cms1500View({ claim }: { claim: Claim }) {
  const query = useBilling<Cms1500>(['claim-cms1500', claim.id, claim.updated_at], `/claims/${claim.id}/cms1500`);
  const [showEmpty, setShowEmpty] = useState(false);
  if (query.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (query.error || !query.data) return <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not draw the CMS-1500" />;
  const form = query.data;
  const boxes = showEmpty ? form.boxes : form.boxes.filter((b) => b.value !== null || b.note);
  return (
    <div className="bl-stack bl-printable">
      <div className="bl-row-spread">
        <Typography.Text strong>{form.form} · {form.carrier.name}{form.pages > 1 ? ` · ${form.pages} pages` : ''}</Typography.Text>
        <Space wrap className="bl-no-print">
          <Button size="small" onClick={() => setShowEmpty(!showEmpty)}>{showEmpty ? 'Hide empty boxes' : 'Show every box'}</Button>
          <Button size="small" icon={<PrinterOutlined />} onClick={() => window.print()}>Print</Button>
        </Space>
      </div>
      <Alert type="info" showIcon className="bl-no-print" title="Signature boxes stay empty" description="The software never makes a signature. Whether this payer takes a software-printed CMS-1500 is set on the payer’s route in Billing setup." />
      <Table
        className="bl-table" size="small" rowKey="box" pagination={false} dataSource={boxes}
        columns={[
          { title: 'Box', dataIndex: 'box', width: 64 },
          { title: 'Item', dataIndex: 'label' },
          { title: 'Value', key: 'value', render: (_, b) => (b.value ? <span className="bl-mono">{b.value}</span> : <span className="ss-empty">{b.note ?? 'Empty'}</span>) },
        ]}
      />
      <Typography.Text strong>Box 24: service lines</Typography.Text>
      <Table className="bl-table" size="small" rowKey="line" pagination={false} dataSource={form.lines} columns={lineColumns} scroll={{ x: 'max-content' }} />
    </div>
  );
}

function EdiView({ claim }: { claim: Claim }) {
  const query = useBilling<Preview>(['claim-837', claim.id, claim.updated_at], `/claims/${claim.id}/837`);
  const { message } = App.useApp();
  if (query.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (query.error || !query.data) return <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not build the electronic claim" />;
  const p = query.data;
  const segments = p.text.split(/~\s*/).filter(Boolean);
  return (
    <div className="bl-stack">
      {p.valid ? <Alert type="success" showIcon title="Passes the 837P structure check (005010X222A1)" description={p.note} /> : <Alert type="error" showIcon title="Does not pass the 837P structure check" description={<ul className="bl-plain-list">{p.errors.map((e) => <li key={e}>{e}</li>)}</ul>} />}
      <Space wrap>
        <Button size="small" icon={<CopyOutlined />} onClick={() => void copyText(p.text).then((ok) => (ok ? message.success('Copied') : message.error('Could not copy')))}>Copy</Button>
        <Button size="small" icon={<DownloadOutlined />} onClick={() => saveText(`${claim.number}-preview-837P.edi`, p.text)}>Download the preview</Button>
      </Space>
      <ol className="bl-segments" aria-label="Segments of the electronic claim">
        {segments.map((s, i) => { const id = s.split('*')[0]; return <li key={`${i}-${id}`}><Tag className="bl-code">{id}</Tag><span className="bl-mono">{s}~</span></li>; })}
      </ol>
    </div>
  );
}

function WorksheetView({ claim }: { claim: Claim }) {
  const query = useBilling<Worksheet>(['claim-worksheet', claim.id, claim.updated_at], `/claims/${claim.id}/worksheet`);
  const { message } = App.useApp();
  const [copied, setCopied] = useState<string[]>([]);
  if (query.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (query.error || !query.data) return <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not build the worksheet" />;
  const w = query.data;
  const copy = async (item: string, value: string | null) => { if (value && await copyText(value)) { setCopied((c) => [...new Set([...c, item])]); message.success(`Copied item ${item}`); } };
  return (
    <div className="bl-stack">
      <Alert type="info" showIcon title={w.notice} description={`Copied ${copied.length} of ${w.fields.length} items. Items use their national CMS-1500 names and numbers. Entering a claim on a website is easier on a larger screen.`} />
      <Table
        className="bl-table" size="small" rowKey="item" pagination={false} dataSource={w.fields}
        columns={[
          { title: 'Item', dataIndex: 'item', width: 64 },
          { title: 'Name', dataIndex: 'label' },
          { title: 'Value', key: 'value', render: (_, f) => <span className="bl-mono">{f.value}</span> },
          { title: '', key: 'copy', width: 120, render: (_, f) => <Button size="small" icon={<CopyOutlined />} type={copied.includes(f.item) ? 'default' : 'primary'} ghost={!copied.includes(f.item)} onClick={() => void copy(f.item, f.value)}>{copied.includes(f.item) ? 'Copied' : 'Copy'}</Button> },
        ]}
      />
      <Table className="bl-table" size="small" rowKey="line" pagination={false} dataSource={w.lines} columns={lineColumns} scroll={{ x: 'max-content' }} />
      <Typography.Text strong>Total charge: ${w.total}</Typography.Text>
    </div>
  );
}

/** The data for the payer's own correction form or website correction, with what changed (BILL-208). */
function CorrectionView({ claim }: { claim: Claim }) {
  const query = useBilling<Record<string, unknown> & { layout: string; method: string }>(['claim-correction', claim.id, claim.updated_at], `/claims/${claim.id}/correction-form`);
  if (query.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (query.error || !query.data) return <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not build the correction form data" />;
  const { layout, method, ...tables } = query.data;
  return (
    <div className="bl-stack">
      <Alert type={method === 'not_confirmed' ? 'warning' : 'info'} showIcon title={layout} description="Copy these onto the payer’s correction form or website, send it, then record on this claim that it was sent. Sign and date the form as the payer asks." />
      <KeyValueSections tables={tables} />
    </div>
  );
}

function InvoiceView({ claim }: { claim: Claim }) {
  const query = useBilling<Invoice>(['claim-invoice', claim.id, claim.updated_at], `/claims/${claim.id}/invoice`);
  if (query.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (query.error || !query.data) return <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not build the invoice" />;
  const { layout, sent, ...tables } = query.data;
  return (
    <div className="bl-stack">
      <Alert type={sent ? 'success' : 'info'} showIcon title={sent ? 'This is the invoice as it was sent' : 'Preview: the invoice number is given when it is sent'} description={layout} />
      <KeyValueSections tables={tables} />
    </div>
  );
}

/** Named groups of values: an object becomes a list of labels and values, a list becomes a table. */
function KeyValueSections({ tables }: { tables: Record<string, unknown> }) {
  const sections = Object.entries(tables).filter(([, v]) => v && typeof v === 'object' && !(Array.isArray(v) && v.length === 0));
  const cell = (v: unknown) => (v === null || v === undefined || v === '' ? <span className="ss-empty">—</span> : <span className="bl-mono">{String(v)}</span>);
  return (
    <>
      {sections.map(([name, value]) => (Array.isArray(value)
        ? (
          <div key={name} className="bl-stack-tight">
            <Typography.Text strong className="bl-cap">{name}</Typography.Text>
            <Table className="bl-table" size="small" pagination={false} rowKey={(_, i) => String(i)} scroll={{ x: 'max-content' }} dataSource={value as Array<Record<string, unknown>>}
              columns={Object.keys((value as Array<Record<string, unknown>>)[0] ?? {}).map((k) => ({ title: k, key: k, render: (_: unknown, row: Record<string, unknown>) => cell(row[k]) }))} />
          </div>
        ) : (
          <div key={name} className="bl-stack-tight">
            <Typography.Text strong className="bl-cap">{name}</Typography.Text>
            <dl className="bl-kv">{Object.entries(value as Record<string, unknown>).map(([k, v]) => <Fragment key={k}><dt>{k}</dt><dd>{cell(v)}</dd></Fragment>)}</dl>
          </div>
        )))}
    </>
  );
}
