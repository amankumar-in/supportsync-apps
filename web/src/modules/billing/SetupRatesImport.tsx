// Loading rates from a CSV file. Every row must say where in the contract its amount comes from, or nothing is loaded.
import { DownloadOutlined, InboxOutlined } from '@ant-design/icons';
import { Alert, App, Button, Input, Modal, Tag, Typography, Upload } from 'antd';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';
import { useMemo, useState } from 'react';
import { useMeta } from '../../lib/meta';
import type { Picklist } from '../../lib/types';
import { parseCsv } from '../../platform/ImportWizard';
import { useBillingRefresh } from './data';
import { count, errorText, readFileText, saveCsv } from './shared';
import { createRecord, pendingOf, type Contract, type Rate } from './setupData';
import { DataTable } from '../../platform/DataTable';

dayjs.extend(customParseFormat);

export const RATE_CSV_HEADER = ['Code', 'Modifier 1', 'Modifier 2', 'Modifier 3', 'Modifier 4', 'Description', 'Staff classification', 'Telehealth', 'Outreach', 'Payment basis', 'Rate', 'Charge amount', 'Maximum units per day', 'Maximum units per month', 'Effective from', 'Effective to', 'Contract clause', 'Revenue code'];
export const rateCsvRow = (r: Rate): Array<string | number | null> => [r.service_code, r.modifier_1, r.modifier_2, r.modifier_3, r.modifier_4, r.description, r.staff_classification, r.telehealth ? 'Yes' : 'No', r.outreach ? 'Yes' : 'No', r.payment_basis,
  r.amount && Number(r.amount) > 0 ? Number(r.amount) : null, r.charge_amount, r.max_units_per_day, r.max_units_per_month, r.effective_from, r.effective_to, r.contract_clause, r.revenue_code ?? null];

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const COLUMNS: Record<string, string> = {
  code: 'service_code', servicecode: 'service_code', procedurecode: 'service_code', modifier1: 'modifier_1', modifier2: 'modifier_2', modifier3: 'modifier_3', modifier4: 'modifier_4', description: 'description', staff: 'staff_classification', staffclassification: 'staff_classification',
  phoneorvideo: 'telehealth', telehealth: 'telehealth', outreach: 'outreach', paid: 'payment_basis', paymentbasis: 'payment_basis', rate: 'amount', amount: 'amount', billedcharge: 'charge_amount', chargeamount: 'charge_amount',
  mostunitsaday: 'max_units_per_day', maxunitsperday: 'max_units_per_day', mostunitsamonth: 'max_units_per_month', maxunitspermonth: 'max_units_per_month', from: 'effective_from', effectivefrom: 'effective_from', to: 'effective_to', effectiveto: 'effective_to',
  revenuecode: 'revenue_code', contractreference: 'contract_clause', contractclause: 'contract_clause',
};
interface Parsed { row: number; values: Record<string, unknown>; errors: string[]; saved?: 'ok' | string }

function readDate(text: string): string | null | undefined {
  if (!text) return null;
  const d = dayjs(text, ['YYYY-MM-DD', 'M/D/YYYY', 'MM/DD/YYYY'], true);
  return d.isValid() ? d.format('YYYY-MM-DD') : undefined;
}
function readMoney(text: string): number | null | undefined {
  if (!text) return null;
  const n = Number(text.replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : undefined;
}
const readYes = (text: string) => /^(y|yes|true|1)$/i.test(text);

/** Reads the pasted or uploaded text into rate rows, with what is wrong on each. */
function readRates(text: string, picklist: (key: string) => Picklist | undefined, contractId: string): { rows: Parsed[]; problem: string | null } {
  if (!text.trim()) return { rows: [], problem: null };
  const cells = parseCsv(text);
  if (cells.length < 2) return { rows: [], problem: 'Add a header row and at least one rate.' };
  const header = cells[0]!.map((h) => COLUMNS[norm(h)] ?? null);
  const NEEDED: Record<string, string> = { service_code: 'Code', amount: 'Rate', effective_from: 'Effective from', contract_clause: 'Contract clause' };
  for (const [needed, title] of Object.entries(NEEDED)) if (!header.includes(needed)) return { rows: [], problem: `Missing column “${title}”. Download the template.` };
  const choose = (list: string, raw: string): string | null | undefined => {
    if (!raw) return null;
    const options = picklist(list)?.options ?? [];
    return (options.find((o) => norm(o.value) === norm(raw) || norm(o.label) === norm(raw)) ?? options.find((o) => norm(o.label).startsWith(norm(raw))))?.value;
  };
  const rows = cells.slice(1).map((line, index): Parsed => {
    const raw: Record<string, string> = {};
    header.forEach((key, i) => { if (key) raw[key] = (line[i] ?? '').trim(); });
    const errors: string[] = [];
    const values: Record<string, unknown> = { contract_id: contractId };
    const code = (raw.service_code ?? '').toUpperCase();
    const revenue = raw.revenue_code ? raw.revenue_code.padStart(4, '0') : '';
    if (revenue && !/^\d{4}$/.test(revenue)) errors.push('Revenue code must have 4 digits.');
    if (code ? !/^[A-Z0-9]{4,7}$/.test(code) : !revenue) errors.push('Enter a valid procedure code or a revenue code.');
    values.service_code = code || null; values.revenue_code = revenue || null;
    for (const n of [1, 2, 3, 4]) {
      const m = (raw[`modifier_${n}`] ?? '').toUpperCase();
      if (m && !/^[A-Z0-9]{2}$/.test(m)) errors.push(`Modifier ${n}: enter 2 characters.`);
      values[`modifier_${n}`] = m || null;
    }
    values.description = raw.description || null;
    const staff = choose('staff_classification', raw.staff_classification ?? '');
    if (staff === undefined) errors.push('Staff classification must be Clinical, Non-clinical, or blank.');
    values.staff_classification = staff ?? null;
    values.telehealth = readYes(raw.telehealth ?? ''); values.outreach = readYes(raw.outreach ?? '');
    const basis = raw.payment_basis ? choose('payment_basis', raw.payment_basis) : 'per_unit';
    if (!basis) errors.push('Payment basis is not valid.');
    values.payment_basis = basis;
    const amount = readMoney(raw.amount ?? '');
    if (amount === undefined) errors.push('Enter a valid rate amount.');
    else if (amount === null || amount === 0) errors.push('Rate is required.');
    values.amount = amount;
    const charge = readMoney(raw.charge_amount ?? '');
    if (charge === undefined) errors.push('Enter a valid charge amount.');
    values.charge_amount = charge ?? null;
    for (const key of ['max_units_per_day', 'max_units_per_month']) {
      const t = raw[key] ?? '';
      if (t && !/^\d+$/.test(t)) errors.push(`${key === 'max_units_per_day' ? 'Maximum units per day' : 'Maximum units per month'} must be a whole number.`);
      values[key] = t && /^\d+$/.test(t) ? Number(t) : null;
    }
    const from = readDate(raw.effective_from ?? '');
    if (!from) errors.push('Effective from must be a date, such as 2027-01-01 or 01/01/2027.');
    values.effective_from = from;
    const to = readDate(raw.effective_to ?? '');
    if (to === undefined) errors.push('Effective to must be a date.');
    else if (to && from && to < from) errors.push('Effective to is before Effective from.');
    values.effective_to = to ?? null;
    if (!raw.contract_clause) errors.push('Contract clause is required.');
    values.contract_clause = raw.contract_clause || null;
    return { row: index + 2, values, errors };
  });
  return { rows, problem: null };
}

export function SetupRatesImport({ open, onClose, contract }: { open: boolean; onClose: () => void; contract: Contract }) {
  const { picklist } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Record<number, 'ok' | string>>({});

  const contractId = contract.id;
  const parsed = useMemo(() => readRates(text, picklist, contractId), [text, picklist, contractId]);

  const bad = parsed.rows.filter((r) => r.errors.length).length;
  const loaded = Object.values(results).filter((r) => r === 'ok').length;
  const finished = parsed.rows.length > 0 && Object.keys(results).length === parsed.rows.length;
  const close = () => { setText(''); setFileName(null); setResults({}); onClose(); };
  const template = () => saveCsv('rates-template.csv', RATE_CSV_HEADER, [['G0000', 'U1', '', '', '', 'Example', 'Clinical', 'No', 'No', 'per_unit', '', '', '', '', contract.effective_from, '', 'Document and page']]);
  const run = async () => {
    setBusy(true);
    const next: Record<number, 'ok' | string> = { ...results };
    let pending = 0;
    for (const row of parsed.rows) {
      if (next[row.row] === 'ok') continue;
      try { if (pendingOf(await createRecord('rate', row.values))) pending += 1; next[row.row] = 'ok'; }
      catch (e) { next[row.row] = errorText(e); }
      setResults({ ...next });
    }
    setBusy(false);
    refresh();
    const failed = Object.values(next).filter((r) => r !== 'ok').length;
    if (failed) message.warning(`${count(failed, 'row')} not loaded`);
    else { if (pending) message.info(`${count(pending, 'rate')} pending approval in Billing setup, under Changes`, 8); else message.success(`${count(parsed.rows.length, 'rate')} loaded`); close(); }
  };

  return (
    <Modal
      open={open} width={920} title={`Import rates: ${contract.name}`} onCancel={close} destroyOnHidden
      footer={[
        <Button key="template" icon={<DownloadOutlined />} onClick={template}>Download template</Button>,
        <Button key="cancel" onClick={close}>{finished ? 'Close' : 'Cancel'}</Button>,
        <Button key="go" type="primary" loading={busy} disabled={!parsed.rows.length || bad > 0 || (finished && loaded === parsed.rows.length)} onClick={() => void run()}>{loaded ? 'Retry failed rows' : `Load ${count(parsed.rows.length, 'rate')}`}</Button>,
      ]}
    >
      <div className="bl-stack-tight">
        <Typography.Text type="secondary">Each row needs a rate and a contract clause. If any row has an error, nothing is loaded.</Typography.Text>
        <Upload.Dragger accept=".csv,text/csv" maxCount={1} showUploadList={false} beforeUpload={(file) => { void readFileText(file).then((t) => { setText(t); setFileName(file.name); setResults({}); }).catch((e) => message.error(errorText(e))); return false; }}>
          <p className="ant-upload-drag-icon"><InboxOutlined /></p>
          <p className="ant-upload-text">{fileName ? `${fileName} loaded` : 'Drop a CSV file here, or select a file'}</p>
        </Upload.Dragger>
        <Input.TextArea className="bl-paste" aria-label="Paste CSV rows" placeholder="Paste CSV rows with a header row" autoSize={{ minRows: 2, maxRows: 5 }} value={text} onChange={(e) => { setText(e.target.value); setFileName(null); setResults({}); }} />
        {parsed.problem && <Alert type="error" showIcon title="Can’t read file" description={parsed.problem} />}
        {parsed.rows.length > 0 && (bad
          ? <Alert type="error" showIcon title={`${count(bad, 'row')} of ${parsed.rows.length} ${bad === 1 ? 'has' : 'have'} errors. Nothing will be loaded.`} />
          : !finished && <Alert type="success" showIcon title={`${count(parsed.rows.length, 'rate')} ready to load`} description="Loading adds rates. It doesn’t change or end existing rates." />)}
        {parsed.rows.length > 0 && (
          <DataTable<Parsed> opens={null}
            size="small" rowKey="row" dataSource={parsed.rows} pagination={{ pageSize: 8, hideOnSinglePage: true, showSizeChanger: false }} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Row', dataIndex: 'row', width: 60 },
              { title: 'Code', render: (_, r) => <span className="bl-mono">{[r.values.service_code ?? r.values.revenue_code, r.values.modifier_1, r.values.modifier_2, r.values.modifier_3, r.values.modifier_4].filter(Boolean).join(' ')}</span> },
              { title: 'Rate', align: 'right', render: (_, r) => (typeof r.values.amount === 'number' && r.values.amount > 0 ? <span className="ss-num">${r.values.amount.toFixed(2)}</span> : '—') },
              { title: 'Effective from', render: (_, r) => String(r.values.effective_from ?? '—') },
              { title: 'Contract clause', render: (_, r) => String(r.values.contract_clause ?? '—') },
              {
                title: 'Result',
                render: (_, r) => (r.errors.length ? <div className="bl-set-wrap">{r.errors.map((e) => <div key={e}><Typography.Text type="danger">{e}</Typography.Text></div>)}</div>
                  : results[r.row] === 'ok' ? <Tag color="green" variant="filled">Loaded</Tag> : results[r.row] ? <Typography.Text type="danger">{results[r.row]}</Typography.Text> : <Tag variant="filled">Ready</Tag>),
              },
            ]}
          />
        )}
      </div>
    </Modal>
  );
}
