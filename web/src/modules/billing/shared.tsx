// Words, tags and small building blocks shared by every billing screen.
import { chargesView, claimsView, homeView, payments } from './PaymentsFrame';
import type { UseQueryResult } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Select, Skeleton, Tag, Tooltip, type FormInstance } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useId, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError, download } from '../../lib/api';
import { agencyToday, formatDate, formatMoney, agencyDay, formatNumber } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { Filter, RecordRow, Sort } from '../../lib/types';
import type { Adjustment } from './types';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Head, Nothing, Page, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import { toneOf } from '../../ui/tone';
import { AskAdmin } from '../../platform/denied';

// ----- Words -----
export const errorText = (error: unknown, fallback = 'Something went wrong. Try again.') => (error instanceof Error && error.message ? error.message : fallback);
export const isForbidden = (error: unknown) => error instanceof ApiError && error.status === 403;
export const money = (value: unknown) => (value === null || value === undefined || value === '' ? 'None' : formatMoney(value));
export const count = (n: number, one: string, many = `${one}s`) => `${formatNumber(n)} ${n === 1 ? one : many}`;
export const percent = (value: number | null | undefined) => (value === null || value === undefined ? 'Not enough data' : `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`);
export const today = () => agencyToday();
export const shortHash = (hash: string | null | undefined) => (hash ? `${hash.slice(0, 12)}…` : '');

export function Money({ value, strong, muted }: { value: unknown; strong?: boolean; muted?: boolean }) {
  return <span className={`ss-num l-nowrap${strong ? ' l-strong' : ''}${muted ? ' l-faint' : ''}`}>{money(value)}</span>;
}

/** What the page is about in money, above everything else: large figures in a row, with the stages of the record under them. */
export const Sums = ({ of, children }: { of: Array<[ReactNode, ReactNode, ('bad' | 'main')?] | false | null | undefined | 0 | ''>; children?: ReactNode }) => (
  <section className="bl-sums"><dl>{of.filter((x): x is [ReactNode, ReactNode, ('bad' | 'main')?] => Boolean(x)).map(([name, value, tone], i) => <div key={i} className={tone ? `is-${tone}` : undefined}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>{children}</section>
);

/** The first column of a list of claims, charges and denials: whose it is, and under it the number that people read to a payer. */
export const Who = ({ name, under }: { name: ReactNode; under?: ReactNode }) => <span className="bl-who"><b>{name}</b>{under && <small>{under}</small>}</span>;

/** Code and modifiers of a charge the way billers write them: "G9012 U2 GQ". */
export interface Coded { service_code?: unknown; revenue_code?: unknown; modifier_1?: unknown; modifier_2?: unknown; modifier_3?: unknown; modifier_4?: unknown; modifiers?: unknown }
export const codeText = (row: Coded) =>
  [row.service_code || (row.revenue_code ? `Rev ${String(row.revenue_code)}` : null), row.modifier_1, row.modifier_2, row.modifier_3, row.modifier_4, Array.isArray(row.modifiers) ? row.modifiers.join(' ') : typeof row.modifiers === 'string' ? row.modifiers : null].filter(Boolean).join(' ');
export const label = (row: RecordRow | null | undefined, field: string, fallback = 'None') => row?._labels?.[field] ?? fallback;

// ----- Paths -----
export const paths = {
  home: '/billing', charges: '/billing/charges', claims: '/billing/claims', claim: (id: string) => `/billing/claims/${id}`, batches: claimsView('batches'), files: claimsView('files'), batch: (id: string) => `/billing/batches/${id}`,
  remittances: '/billing/remittances', addRemittance: '/billing/remittances?add=file', unapplied: payments('unapplied'), unappliedItem: (id: string) => `/billing/unapplied/${id}`, paymentBatches: payments('batches'), paymentBatch: (id: string) => `/billing/payment-batches/${id}`, deposits: payments('deposits'), posted: payments('posted'), postedPrint: '/billing/posted/print', postingRules: payments('rules'), remittance: (id: string) => `/billing/remittances/${id}`, followUp: '/billing/follow-up', followUpItem: (id: string) => `/billing/follow-up/${id}`, letter: (id: string) => `/billing/follow-up/${id}/letter`, balances: homeView('balances'), monthClose: homeView('close'), programOverlaps: chargesView('overlaps'), overpayments: payments('overpayments'), overpayment: (id: string) => `/billing/overpayments/${id}`, playbook: '/billing/follow-up?tab=playbook',
  reports: '/billing/reports', expectedCharges: '/billing/expected-charges', setup: '/billing/setup', setupAt: (area: string, id?: string) => `/billing/setup/${area}${id ? `/${id}` : ''}`, memberAccounts: '/billing/member-accounts', memberAccount: (id: string) => `/billing/member-accounts/${id}`, record: (object: string, id: string) => `/o/${object}/${id}`,
};

// ----- Tags -----
/** A dropdown value shown with the agency's own label and color. */
export function PickTag({ list, value, fallback }: { list: string; value: unknown; fallback?: string }) {
  const { option } = useMeta();
  if (value === null || value === undefined || value === '') return fallback ? <Status tone="none">{fallback}</Status> : null;
  const opt = option(list, value);
  return <Status tone={toneOf(opt?.color)}>{opt?.label ?? String(value).replace(/_/g, ' ')}</Status>;
}
export function usePickLabel() {
  const { option } = useMeta();
  return (list: string, value: unknown) => (value === null || value === undefined || value === '' ? '' : option(list, value)?.label ?? String(value).replace(/_/g, ' '));
}

/** Shown wherever a filing rule, rate or unit rule is used before the signed contract has been checked. */
export function NotConfirmedTag({ what = 'These terms' }: { what?: string }) {
  return <Tooltip title={`${what} have not been checked against the signed contract. Confirm in Billing setup, under Payer contracts.`}><span><Status tone="warn">Not confirmed</Status></span></Tooltip>;
}
/** Files are marked as tests until an administrator switches to production. */
export function TestModeTag({ mode }: { mode: string | null | undefined }) {
  if (!mode) return null;
  const test = mode === 'test' || mode === 'T' || mode === 'Test';
  return test
    ? <Tooltip title="Payers don’t pay claims in test files. An administrator changes the mode in Billing setup, under Connections."><span><Status tone="warn">Test files</Status></span></Tooltip>
    : <Status tone="good">Production files</Status>;
}

/** Days left to a date, in words and color (never color alone). */
export function deadlineInfo(date: string | null | undefined, warnDays = 30): { text: string; tone: 'none' | 'ok' | 'warn' | 'late'; days: number | null } {
  if (!date) return { text: 'No deadline', tone: 'none', days: null };
  const days = dayjs(String(date).slice(0, 10)).startOf('day').diff(dayjs(agencyToday()).startOf('day'), 'day');
  if (days < 0) return { text: `${count(-days, 'day')} overdue`, tone: 'late', days };
  if (days === 0) return { text: 'Due today', tone: 'late', days };
  return { text: `${count(days, 'day')} left`, tone: days <= warnDays ? 'warn' : 'ok', days };
}
export function DeadlineTag({ date, warnDays, showDate = true }: { date: string | null | undefined; warnDays?: number; showDate?: boolean }) {
  const info = deadlineInfo(date, warnDays);
  if (info.tone === 'none') return <span className="ss-quiet">{info.text}</span>;
  const words = <span className={info.tone === 'late' ? 'bl-tone is-bad' : info.tone === 'warn' ? 'bl-tone is-warn' : 'ss-quiet'}>{info.text}</span>;
  // The day, and under it how long that is once it comes near: one look down the column finds what is urgent.
  return showDate ? <span className="bl-day"><span className="ss-keep">{formatDate(date)}</span>{info.tone !== 'ok' && words}</span> : words;
}
/** Beside the title: only when the day is near or past. The day itself stands among the facts. */
export function DueSoon({ date }: { date: string | null | undefined }) { const info = deadlineInfo(date, 14); return info.tone === 'late' || info.tone === 'warn' ? <Status tone={info.tone === 'late' ? 'bad' : 'warn'}>{info.text}</Status> : null; }
/** Age of an open item, with the color bands billers use (0–30, 31–60, 61–90, over 90 days). */
export function AgeTag({ since }: { since: string | null | undefined }) {
  if (!since) return null;
  const days = Math.max(0, agencyDay().startOf('day').diff(dayjs(String(since).slice(0, 10)).startOf('day'), 'day'));
  const words = days === 0 ? 'Today' : count(days, 'day');
  return days > 30 ? <span className={`ss-keep bl-tone ${days > 60 ? 'is-bad' : 'is-warn'}`}>{words}</span> : <span className="ss-keep">{words}</span>;
}

// ----- Payer reason codes in plain words -----
const GROUPS: Record<string, string> = {
  CO: 'Contractual adjustment', PR: 'Member responsibility', OA: 'Other adjustment', PI: 'Payer-initiated reduction', CR: 'Correction',
};
/** Reason codes that mean "paid as the contract allows" (fee schedule, case rate, bundling). Other CO reasons are denials or reductions. */
const CONTRACTUAL = new Set(['45', '253', '59', '97', '24', '131', '144']);
export const groupWords = (group: string | null | undefined, reason?: string | null) => {
  if (!group) return '';
  if (group === 'CO' && reason && !CONTRACTUAL.has(reason)) return 'Provider liability (can’t be billed to member)';
  return GROUPS[group] ?? group;
};
/** "Written down under the contract: $20.00 (CO-45)"; "Not paid by the payer: $75.00 (CO-197)". The official wording is given as a tooltip. */
export function AdjustmentLine({ adjustment }: { adjustment: Adjustment }) {
  return (
    <div className="bl-adjustment">
      <span>{groupWords(adjustment.group, adjustment.reason)}: <Money value={adjustment.amount} strong /></span>
      <Tooltip title={adjustment.groupMeaning ?? undefined}><Tag className="bl-code">{adjustment.group}-{adjustment.reason}</Tag></Tooltip>
      {adjustment.meaning && <span className="bl-adjustment-meaning">{adjustment.meaning}</span>}
    </div>
  );
}

// ----- States -----
export function NoAccess({ what }: { what: string }) {
  return <Nothing title={`Your role cannot ${what}`} action={<Link to="/"><Button>Home</Button></Link>}><AskAdmin /></Nothing>;
}
export function LoadError({ error, onRetry, title = 'Could not load this' }: { error: unknown; onRetry?: () => void; title?: string }) {
  if (isForbidden(error)) return <Nothing title="Your role cannot see this"><AskAdmin /></Nothing>;
  return <Nothing title={title} action={onRetry ? <Button onClick={onRetry}>Try again</Button> : undefined}>{errorText(error)}</Nothing>;
}
/** Loading, error and loaded states of one query in one place. */
export function Loaded<T>({ query, children, rows = 4, title }: { query: UseQueryResult<T>; children: (data: T) => ReactNode; rows?: number; title?: string }) {
  if (query.isLoading) return <Skeleton active paragraph={{ rows }} />;
  if (query.error || query.data === undefined) return <LoadError error={query.error} onRetry={() => void query.refetch()} title={title} />;
  return <>{children(query.data)}</>;
}
export function NothingHere({ text, children }: { text: string; children?: ReactNode }) {
  return <Nothing title={text} action={children} />;
}
/** True on a phone-sized screen. */
export const usePhone = () => useSize() === 'phone';

export { FilterFold, MoreFilters } from '../../platform/Views';

// ----- Page frame -----
/** The frame of every billing screen: title, subtitle and buttons. */
export function BillingPage({ title, about, actions, children, tag, wide }: { title: ReactNode; about?: ReactNode; actions?: ReactNode; children: ReactNode; tag?: ReactNode; wide?: boolean }) {
  return <Page className={`bl-page${wide ? ' bl-page-wide' : ''}`}><Head title={title} status={tag} about={about} actions={actions} />{children}</Page>;
}

// ----- Dialogs -----
/** The server's sentence at its field when the field is on this form, else over the buttons. */
export function placeError(form: FormInstance, e: unknown): string | null {
  const fields = e instanceof ApiError ? e.fields : []; const here = fields.filter((f) => form.getFieldInstance(f.path.split('.')) || form.getFieldInstance(f.path) || Object.keys(form.getFieldsValue(true) as object).includes(f.path));
  if (!here.length) return errorText(e);
  form.setFields(here.map((f) => ({ name: f.path, errors: [f.message] }))); form.scrollToField(here[0]!.path, { behavior: 'smooth', block: 'center' }); return null;
}
export const FormError = ({ children }: { children: ReactNode }) => (children ? <p className="bl-form-error" role="alert"><Icon name="warning" />{children}</p> : null);
/** A dialog with one question or a few fields. It stays open with the words in it when the server refuses, and asks before typed words are lost. */
/** Puts the cursor in one field once its dialog stands open. */
export function useFieldFocus(form: FormInstance, field: string | null | undefined) {
  useEffect(() => {
    if (!field) return undefined; const name = field === 'principal_procedure' ? [field, 'code'] : field;
    const t = setTimeout(() => { form.scrollToField(name, { block: 'center' }); (form.getFieldInstance(name) as { focus?: () => void } | undefined)?.focus?.(); }, 250); return () => clearTimeout(t);
  }, [form, field]);
}
export function FormDialog<T extends object>({ open = true, title, ok, danger, wide, initial, about, disabled, extra, focus, onSave, onClose, children }: {
  open?: boolean; /** The input that a finding leads to. */ focus?: string; title: ReactNode; ok: string; danger?: boolean; /** 640 instead of 480. */ wide?: boolean; initial?: Partial<T>; about?: ReactNode; disabled?: boolean; /** A third button, at the left. */ extra?: ReactNode;
  /** `stay` keeps the dialog open, for one that checks first. */ onSave: (values: T) => Promise<unknown>; onClose: () => void; children?: ReactNode | ((form: FormInstance<T>) => ReactNode);
}) {
  // Its own name keeps the labels apart from the fields of a form behind the dialog.
  const own = useId(); const [form] = Form.useForm<T>(); const { modal } = App.useApp(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  useFieldFocus(form as FormInstance, focus);
  const close = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const save = async () => {
    const values = await form.validateFields().catch(() => null); if (!values) return; setBusy(true); setError(null);
    try { const out = await onSave(values); setBusy(false); if (out !== 'stay') onClose(); } catch (e) { setError(placeError(form as FormInstance, e)); setBusy(false); }
  };
  return (
    <Modal open={open} title={title} width={wide ? 640 : 480} onCancel={close} destroyOnHidden
      footer={<div className="bl-dialog-foot"><span>{extra}</span><Button onClick={close}>Cancel</Button><Button type="primary" danger={danger} loading={busy} disabled={disabled} onClick={() => void save()}>{ok}</Button></div>}>
      {about && <p className="bl-dialog-about">{about}</p>}
      <Form name={own} form={form} layout="vertical" requiredMark="optional" initialValues={initial as Record<string, unknown>} onFinish={() => void save()}>{typeof children === 'function' ? children(form) : children}</Form>
      <FormError>{error}</FormError>
    </Modal>
  );
}
const isEmpty = (v: unknown) => v === null || v === undefined || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);
/** A needed answer of any kind. (Ant's own `whitespace` takes every value for text and refuses a number or a list that is filled in.) */
export const required = (what: string) => ({ required: true, validator: (_: unknown, v: unknown) => (isEmpty(v) ? Promise.reject(new Error(`${what} is required.`)) : Promise.resolve()) });
export const ReasonField = ({ name = 'reason', label: text = 'Reason', optional, placeholder }: { name?: string; label?: string; optional?: boolean; placeholder?: string }) => (
  <Form.Item name={name} label={text} rules={optional ? undefined : [required(text), { min: 3, message: `${text} is too short.` }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={300} placeholder={placeholder} /></Form.Item>
);

export interface ReasonRequest { title: string; about?: ReactNode; label?: string; okText: string; danger?: boolean; options?: Array<{ value: string; label: string }>; optionLabel?: string; placeholder?: string; onSubmit: (reason: string, option?: string) => Promise<unknown> }
/** One dialog for every action that must say why (hold, release, void, replace, write off, undo…). Pass null to close. */
export function ReasonModal({ request, onClose }: { request: ReasonRequest | null; onClose: () => void }) {
  if (!request) return null;
  return (
    <FormDialog<{ reason: string; option?: string }> title={request.title} ok={request.okText} danger={request.danger} about={request.about} onClose={onClose} onSave={(v) => request.onSubmit(v.reason.trim(), v.option)}>
      {request.options && <Form.Item name="option" label={request.optionLabel ?? 'Reason'} rules={[{ required: true, message: `${request.optionLabel ?? 'Reason'} is required.` }]}><Select options={request.options} showSearch={searchBox(request.options.length)} placeholder="Select" /></Form.Item>}
      <ReasonField label={request.label ?? (request.options ? 'Comments' : 'Reason')} placeholder={request.placeholder} />
    </FormDialog>
  );
}

// ----- Files and clipboard -----
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
function saveBlob(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url; link.download = name; link.click();
  URL.revokeObjectURL(url);
}
export const saveText = (name: string, text: string) => saveBlob(name, new Blob([text], { type: 'text/plain;charset=utf-8' }));
/** Saves rows as a spreadsheet file (CSV) from data already on the screen. */
export function saveCsv(name: string, header: string[], rows: Array<Array<string | number | boolean | null | undefined>>) {
  // A leading =, +, - or @ would be run as a formula by spreadsheet programs.
  const cell = (value: string | number | boolean | null | undefined) => {
    let text = value === null || value === undefined ? '' : String(value);
    if (typeof value === 'string' && /^[=+\-@]/.test(text)) text = `'${text}`;
    return `"${text.replace(/"/g, '""')}"`;
  };
  saveBlob(name, new Blob([`\uFEFF${[header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')}`], { type: 'text/csv;charset=utf-8' }));
}
/** Reads a file the person picked as text (payer files are plain text). */
export const readFileText = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result ?? ''));
  reader.onerror = () => reject(new Error('Could not read file.'));
  reader.readAsText(file);
});

// ----- Lists as files -----
type FileFormat = 'csv' | 'xlsx' | 'pdf';
interface ExportMenu { key: string; label: string; children: Array<{ key: string; label: string; onClick: () => void }> }
/** "Export" with its three kinds of file. The server makes the file, marks health information in its name and writes it to the audit trail. */
export function useExportMenu() {
  const { can } = useMeta(); const { message } = App.useApp();
  return (path: string, body: (format: FileFormat) => object): ExportMenu[] => {
    const save = (format: FileFormat) => { const off = message.loading('Making the file', 0); void download(path, { ...body(format), format }).catch((e: unknown) => message.error(errorText(e, 'Could not export.'))).finally(off); };
    return can('data.export') ? [{ key: 'export', label: 'Export', children: [{ key: 'csv', label: 'CSV', onClick: () => save('csv') }, { key: 'xlsx', label: 'Excel', onClick: () => save('xlsx') }, { key: 'pdf', label: 'PDF', onClick: () => save('pdf') }] }] : [];
  };
}
/** Export of a record list as it is filtered. A PDF holds the columns that fit on a page. */
export function useListExport() {
  const menu = useExportMenu();
  return (object: string, list: { q?: string; filters?: Filter[]; sort?: Sort[] }, columns: string[], onPaper: string[] = columns.slice(0, 12)) => menu(`/api/o/${object}/export`, (format) => ({ ...list, columns: format === 'pdf' ? onPaper : columns }));
}

/** A claim's state in one word. Once the payer answered, its decision (denied, partly paid) says more than "Processed by payer" and takes its place; the stored status stays. */
export const ClaimStatus = ({ claim }: { claim: { status?: string | null; payer_decision?: string | null } }) => (claim.payer_decision && ['adjudicated', 'closed'].includes(String(claim.status)) ? <PickTag list="claim_decision" value={claim.payer_decision} /> : <PickTag list="claim_status" value={claim.status} />);
