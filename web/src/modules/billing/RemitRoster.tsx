// A payer's roster payment: one amount for members by month. The list is compared with the caseload before it is saved: who is not on the caseload or has
// no charge, whose month the payer left out, and where the amount is another one than the contract's. Precedent: capitation rosters in athenaCollector.
import { App, Button, Form, Upload } from 'antd';
import { useEffect, useState } from 'react';
import { ApiError } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Facts, Notice, Section } from '../../ui/Page';
import { act } from '../cards/data';
import { useBillingRefresh } from './data';
import { PaymentFields, type PaymentHeader } from './RemitManual';
import { count, errorText, FormError, Money, money, paths, readFileText } from './shared';

export interface NotPaid { member_id: string; member: string; month: string; charge_id: string | null; charge: string | null; expected: number | null; why: string }
interface Checked { rows: number; total: number; months: string[]; problems: string[]; matched: number; matched_total: number; other_amount: Array<{ member_id: string; member: string; month: string; paid: number; expected: number }>; open: Array<{ row: number; id: string; name: string | null; member_id: string | null; month: string; paid: number; why: string; on_caseload: boolean }>; not_paid: NotPaid[] }
const NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthWords = (m: string) => `${NAMES[Number(m.slice(5, 7)) - 1] ?? ''} ${m.slice(0, 4)}`;
const PAGE = { pageSize: 25, hideOnSinglePage: true };

/** Caseload months the payer did not pay. Used before the roster is saved and on its remittance. */
export const NotPaidTable = ({ rows }: { rows: NotPaid[] }) => (
  <DataTable<NotPaid> opens={{ to: (r) => (r.charge_id ? `${paths.charges}?tab=all&charge=${r.charge_id}` : paths.record('member', r.member_id)) }} rowKey={(r) => `${r.member_id}|${r.month}`} dataSource={rows} pagination={PAGE} scroll={{ x: 'max-content' }} cards={['Month', 'Why', 'Expected']} columns={[
    { title: 'Member', key: 'm', render: (_, r) => <b className="ss-keep">{r.member}</b> }, { title: 'Month', key: 'o', render: (_, r) => monthWords(r.month) }, { title: 'Why', key: 'w', render: (_, r) => r.why }, { title: 'Charge', key: 'c', render: (_, r) => r.charge ?? 'None' }, { title: 'Expected', key: 'e', align: 'right', render: (_, r) => (r.expected === null ? 'Not known' : <Money value={r.expected} />) },
  ]} />
);

export function RemitRoster({ onSaved, onCancel }: { onSaved: (r: { id: string; number: string; matched: number; open: number }) => void; onCancel: () => void }) {
  const { message } = App.useApp(); const refresh = useBillingRefresh(); const [form] = Form.useForm<PaymentHeader>(); const payer = Form.useWatch('payerId', form); const [file, setFile] = useState<{ name: string; content: string } | null>(null); const [read, setRead] = useState<Checked | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!payer || !file) return; let live = true; setBusy(true); setError(null); setRead(null);
    act<Checked>('check_payment_roster', { payer_id: payer, content: file.content }).then((r) => { if (!live) return; setRead(r); if (form.getFieldValue('total') === undefined || form.getFieldValue('total') === null) form.setFieldValue('total', r.total); }).catch((e: unknown) => { if (live) setError(errorText(e, 'Could not read the file.')); }).finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, [payer, file, form]);
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v || !file) return; setBusy(true); setError(null);
    try { const r = await act<{ id: string; number: string; matched: number; open: number }>('add_payment_roster', { payer_id: v.payerId, content: file.content, payment_date: v.paymentDate, reference: v.reference?.trim() || null, method: v.method ?? null, total: Number(v.total), notes: v.notes?.trim() || null }); refresh(); message.success(r.matched ? `Roster added, ${count(r.matched, 'month')} matched to charges` : 'Roster added'); onSaved(r); }
    catch (e) { const NAME: Record<string, keyof PaymentHeader> = { payer_id: 'payerId', payment_date: 'paymentDate', reference: 'reference', total: 'total' }; const here = e instanceof ApiError ? e.fields.filter((f) => NAME[f.path]) : []; if (here.length) form.setFields(here.map((f) => ({ name: NAME[f.path]!, errors: [f.message] }))); else setError(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <div data-unsaved={file ? true : undefined}>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ paymentDate: agencyToday(), method: 'electronic_funds_transfer' }}><PaymentFields /></Form>
      <Upload.Dragger accept=".csv,text/csv" multiple={false} showUploadList={false} beforeUpload={(f) => { void readFileText(f).then((content) => setFile({ name: f.name, content })).catch((e: unknown) => setError(errorText(e))); return false; }}>
        <p><Icon name="upload" size={24} /></p><p><b>{file ? file.name : 'Drop the roster here, or select a file'}</b></p><p className="bl-under">A CSV file with a member ID, a month and an amount in each row.</p>
      </Upload.Dragger>
      <FormError>{error}</FormError>
      {file && !payer && <p className="bl-under">Choose the payer to compare the roster with the caseload.</p>}
      {read && <div className="bl-rem-read">
        <Notice of={[read.problems.length > 0 && { tone: 'bad', title: `${count(read.problems.length, 'row')} can’t be read`, why: 'Correct the file, and then select it again.', details: <ul className="bl-plain">{read.problems.map((p) => <li key={p}>{p}</li>)}</ul> }, read.other_amount.length > 0 && { tone: 'warn', title: `${count(read.other_amount.length, 'month')} paid at an amount different from the contract`, why: 'An underpaid month goes to follow-up.' }]} />
        <Facts items={[['Rows', count(read.rows, 'row')], ['Months', read.months.map(monthWords).join(', ')], ['Total', money(read.total)], ['Matched to charges', `${count(read.matched, 'row')}, ${money(read.matched_total)}`]]} />
        {read.open.length > 0 && <Section title="Paid, without a charge" count={read.open.length}>
          <DataTable opens={{ to: (r) => (r.member_id ? paths.record('member', r.member_id) : null) }} rowKey="row" dataSource={read.open} pagination={PAGE} scroll={{ x: 'max-content' }} cards={['Month', 'Why', 'Paid']} columns={[{ title: 'Member', key: 'm', render: (_, r) => <><b className="ss-keep">{r.name ?? r.id}</b>{r.name && <span className="bl-under">{r.id}</span>}</> }, { title: 'Month', key: 'o', render: (_, r) => monthWords(r.month) }, { title: 'Why', key: 'w', render: (_, r) => <span className="bl-needs">{r.why}</span> }, { title: 'Row', key: 'r', render: (_, r) => r.row }, { title: 'Paid', key: 'p', align: 'right', render: (_, r) => <Money value={r.paid} strong /> }]} />
        </Section>}
        {read.not_paid.length > 0 && <Section title="On the caseload, not paid" count={read.not_paid.length}><NotPaidTable rows={read.not_paid} /></Section>}
        {read.other_amount.length > 0 && <Section title="Paid at another amount" count={read.other_amount.length}>
          <DataTable opens={{ to: (r) => paths.record('member', r.member_id) }} rowKey={(r) => `${r.member_id}|${r.month}`} dataSource={read.other_amount} pagination={PAGE} scroll={{ x: 'max-content' }} cards={['Month', 'Paid', 'Contract']} columns={[{ title: 'Member', key: 'm', render: (_, r) => <b className="ss-keep">{r.member}</b> }, { title: 'Month', key: 'o', render: (_, r) => monthWords(r.month) }, { title: 'Contract', key: 'e', align: 'right', render: (_, r) => <Money value={r.expected} /> }, { title: 'Paid', key: 'p', align: 'right', render: (_, r) => <Money value={r.paid} strong /> }]} />
        </Section>}
      </div>}
      <footer className="bl-rem-foot"><span>{read && read.open.length > 0 && `${count(read.open.length, 'row')} without a charge will stay on the remittance.`}</span><Button onClick={onCancel}>Cancel</Button><Button type="primary" loading={busy} disabled={!read || read.problems.length > 0} onClick={() => void save()}>Add roster</Button></footer>
    </div>
  );
}
