// Words, tags and small building blocks shared by every billing screen.
import { ClockCircleOutlined, ExclamationCircleFilled, ExperimentOutlined, FilterOutlined, ReloadOutlined, WarningFilled } from '@ant-design/icons';
import type { UseQueryResult } from '@tanstack/react-query';
import { Alert, Button, Empty, Form, Grid, Input, Modal, Result, Select, Skeleton, Tag, Tooltip, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../lib/api';
import { agencyToday, formatDate, formatMoney, agencyDay } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import type { Adjustment, Charge, Finding } from './types';

// ----- Words -----
export const errorText = (error: unknown, fallback = 'Something went wrong. Please try again.') => (error instanceof Error && error.message ? error.message : fallback);
export const isForbidden = (error: unknown) => error instanceof ApiError && error.status === 403;
export const money = (value: unknown) => (value === null || value === undefined || value === '' ? '—' : formatMoney(value));
export const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`;
export const percent = (value: number | null | undefined) => (value === null || value === undefined ? 'Not enough data' : `${Number(value).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`);
export const today = () => agencyToday();
export const shortHash = (hash: string | null | undefined) => (hash ? `${hash.slice(0, 12)}…` : '');

export function Money({ value, strong, muted }: { value: unknown; strong?: boolean; muted?: boolean }) {
  return <span className={`ss-num bl-money${strong ? ' bl-strong' : ''}${muted ? ' bl-muted' : ''}`}>{money(value)}</span>;
}

/** Code and modifiers of a charge the way billers write them: "G9012 U2 GQ". */
export const codeText = (row: { service_code?: unknown; revenue_code?: unknown; modifier_1?: unknown; modifier_2?: unknown; modifier_3?: unknown; modifier_4?: unknown; modifiers?: unknown }) =>
  [row.service_code || (row.revenue_code ? `Rev ${String(row.revenue_code)}` : null), row.modifier_1, row.modifier_2, row.modifier_3, row.modifier_4, typeof row.modifiers === 'string' ? row.modifiers : null].filter(Boolean).join(' ');
export const label = (row: RecordRow | null | undefined, field: string, fallback = '—') => row?._labels?.[field] ?? fallback;

// ----- Paths -----
export const paths = {
  home: '/billing', charges: '/billing/charges', claims: '/billing/claims', claim: (id: string) => `/billing/claims/${id}`, batches: '/billing/batches', batch: (id: string) => `/billing/batches/${id}`,
  remittances: '/billing/remittances', remittance: (id: string) => `/billing/remittances/${id}`, followUp: '/billing/follow-up', followUpItem: (id: string) => `/billing/follow-up?item=${id}`,
  reports: '/billing/reports', setup: '/billing/setup', memberAccounts: '/billing/member-accounts', record: (object: string, id: string) => `/o/${object}/${id}`,
};

// ----- Tags -----
/** A dropdown value shown with the agency's own label and color. */
export function PickTag({ list, value, fallback }: { list: string; value: unknown; fallback?: string }) {
  const { option } = useMeta();
  if (value === null || value === undefined || value === '') return fallback ? <Tag variant="filled">{fallback}</Tag> : <span className="ss-empty">—</span>;
  const opt = option(list, value);
  return <Tag color={opt?.color && opt.color !== 'default' ? opt.color : undefined} variant="filled">{opt?.label ?? String(value)}</Tag>;
}
export function usePickLabel() {
  const { option } = useMeta();
  return (list: string, value: unknown) => (value === null || value === undefined || value === '' ? '' : option(list, value)?.label ?? String(value).replace(/_/g, ' '));
}

/** Shown wherever a filing rule, rate or unit rule is used before the signed contract has been checked. */
export function NotConfirmedTag({ what = 'These terms' }: { what?: string }) {
  return <Tooltip title={`${what} have not been checked against the signed contract. Confirm in Billing setup, under Payer contracts.`}><Tag color="orange" variant="filled" icon={<ExclamationCircleFilled />}>Not confirmed</Tag></Tooltip>;
}
/** Files are marked as tests until an administrator switches to production. */
export function TestModeTag({ mode }: { mode: string | null | undefined }) {
  if (!mode) return null;
  const test = mode === 'test' || mode === 'T' || mode === 'Test';
  return test
    ? <Tooltip title="Payers don’t pay claims in test files. An administrator changes the mode in Billing setup, under Connections."><Tag color="gold" variant="filled" icon={<ExperimentOutlined />}>Test files</Tag></Tooltip>
    : <Tag color="green" variant="filled">Production files</Tag>;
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
  if (info.tone === 'none') return <Tag variant="filled">{info.text}</Tag>;
  const color = info.tone === 'late' ? 'red' : info.tone === 'warn' ? 'orange' : undefined;
  return (
    <span className="bl-deadline">
      {showDate && <span>{formatDate(date)}</span>}
      <Tag color={color} variant="filled" icon={info.tone === 'late' ? <WarningFilled /> : info.tone === 'warn' ? <ClockCircleOutlined /> : undefined}>{info.text}</Tag>
    </span>
  );
}
/** Age of an open item, with the color bands billers use (0–30, 31–60, 61–90, over 90 days). */
export function AgeTag({ since }: { since: string | null | undefined }) {
  if (!since) return <span className="ss-empty">—</span>;
  const days = Math.max(0, agencyDay().startOf('day').diff(dayjs(String(since).slice(0, 10)).startOf('day'), 'day'));
  const color = days > 90 ? 'red' : days > 60 ? 'volcano' : days > 30 ? 'orange' : undefined;
  return <Tag color={color} variant="filled">{days === 0 ? 'Today' : count(days, 'day')}</Tag>;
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

// ----- Check results -----
const LEVELS: Record<string, { label: string; color: string }> = {
  refuse: { label: 'Blocked', color: 'red' }, hold: { label: 'Hold', color: 'orange' }, warning: { label: 'Warning', color: 'gold' }, info: { label: 'Overridden', color: 'blue' },
};
export const levelMeta = (level: string) => LEVELS[level] ?? { label: level, color: 'default' };
export const OVERRIDABLE = ['possible_duplicate', 'possible_overlap', 'past_timely_filing', 'daily_maximum', 'monthly_maximum', 'share_of_cost_unmet', 'trainee_review'];

/** Where a person goes to fix what a check found. Null when the fix is on the charge itself. */
export function fixFor(finding: Finding, charge: Pick<Charge, 'id' | 'member_id' | 'note_id' | 'authorization_id' | 'contract_id' | 'rendering_user_id'>): { label: string; to: string } | null {
  switch (finding.code) {
    case 'note_not_signed': return charge.note_id ? { label: 'Open note', to: paths.record('note', charge.note_id) } : null;
    case 'coverage_inactive': case 'coverage_not_verified': case 'no_payer': case 'other_coverage': case 'share_of_cost_unmet':
      return { label: finding.code === 'coverage_not_verified' ? 'Check coverage' : 'Open coverage', to: `/eligibility?member=${charge.member_id}` };
    case 'no_authorization': return { label: 'Open member authorizations', to: paths.record('member', charge.member_id) };
    case 'outside_authorization_dates': case 'authorization_units_used_up':
      return charge.authorization_id ? { label: 'Open authorization', to: paths.record('authorization', charge.authorization_id) } : { label: 'Open member authorizations', to: paths.record('member', charge.member_id) };
    case 'rate_not_set': case 'no_contract': case 'unit_rule_missing': case 'no_filing_rule': case 'terms_not_confirmed': case 'late_filing_reduction':
      return { label: finding.code === 'rate_not_set' ? 'Enter rate' : 'Open contract', to: charge.contract_id ? `${paths.setup}?tab=contracts&contract=${charge.contract_id}` : `${paths.setup}?tab=contracts` };
    case 'missing_staff_classification': return { label: 'Open Staff > Directory', to: '/workforce/staff' };
    case 'unknown_code': case 'unlisted_modifiers': case 'no_code': return { label: 'Open service codes', to: `${paths.setup}?tab=codes` };
    default: return null;
  }
}

// ----- States -----
export function NoAccess({ what }: { what: string }) {
  return <Result status="403" title={`Your role cannot ${what}`} subTitle="Ask an administrator for access." extra={<Link to="/"><Button type="primary">Home</Button></Link>} />;
}
export function LoadError({ error, onRetry, title = 'Could not load this' }: { error: unknown; onRetry?: () => void; title?: string }) {
  if (isForbidden(error)) return <Alert type="info" showIcon title="Your role cannot see this" description="Ask an administrator for access." />;
  return <Alert type="error" showIcon title={title} description={errorText(error)} action={onRetry ? <Button size="small" icon={<ReloadOutlined />} onClick={onRetry}>Retry</Button> : undefined} />;
}
/** Loading, error and loaded states of one query in one place. */
export function Loaded<T>({ query, children, rows = 4, title }: { query: UseQueryResult<T>; children: (data: T) => ReactNode; rows?: number; title?: string }) {
  if (query.isLoading) return <Skeleton active paragraph={{ rows }} />;
  if (query.error || query.data === undefined) return <LoadError error={query.error} onRetry={() => void query.refetch()} title={title} />;
  return <>{children(query.data)}</>;
}
export function NothingHere({ text, children }: { text: string; children?: ReactNode }) {
  return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={text}>{children}</Empty>;
}
/** True on a phone-sized screen. */
export function usePhone() {
  const screens = Grid.useBreakpoint();
  return screens.md === false;
}

/** On a phone the filters fold behind one button so the list is visible; on larger screens they show in a row. */
export function FilterFold({ active, children }: { active: number; children: ReactNode }) {
  const phone = usePhone();
  const [open, setOpen] = useState(false);
  if (!phone) return <>{children}</>;
  return (
    <>
      <Button icon={<FilterOutlined />} onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide filters' : active ? `Filters (${active})` : 'Filters'}</Button>
      {open && children}
    </>
  );
}

// ----- Page frame -----
/** The frame of every billing screen: title, subtitle and buttons. */
export function BillingPage({ title, about, actions, children, tag, wide }: { title: ReactNode; about?: ReactNode; actions?: ReactNode; children: ReactNode; tag?: ReactNode; wide?: boolean }) {
  return (
    <div className={`ss-page bl-page${wide ? ' bl-page-wide' : ''}`}>
      {/* The other billing screens are the Billing area tabs above the page. */}
      <header className="ss-page-head">
        <div className="bl-head-text">
          <Typography.Title level={3} className="ss-page-title">{title} {tag}</Typography.Title>
          {about && <Typography.Text type="secondary">{about}</Typography.Text>}
        </div>
        {actions && <div className="bl-head-actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

// ----- Asking for a reason -----
export interface ReasonRequest { title: string; about?: ReactNode; label?: string; okText: string; danger?: boolean; options?: Array<{ value: string; label: string }>; optionLabel?: string; placeholder?: string; onSubmit: (reason: string, option?: string) => Promise<unknown> }
/** One dialog for every action that must say why (hold, release, void, replace, write off, undo…). Pass null to close. */
export function ReasonModal({ request, onClose }: { request: ReasonRequest | null; onClose: () => void }) {
  const [form] = Form.useForm<{ reason: string; option?: string }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => { form.resetFields(); setError(null); onClose(); };
  const submit = async () => {
    if (!request) return;
    const values = await form.validateFields();
    setBusy(true); setError(null);
    try { await request.onSubmit(values.reason.trim(), values.option); close(); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(request)} title={request?.title} okText={request?.okText} okButtonProps={{ danger: request?.danger, loading: busy }} onOk={() => void submit()} onCancel={close} destroyOnHidden>
      {request?.about && <Typography.Paragraph type="secondary">{request.about}</Typography.Paragraph>}
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark="optional">
        {request?.options && (
          <Form.Item name="option" label={request.optionLabel ?? 'Reason'} rules={[{ required: true, message: `${request.optionLabel ?? 'Reason'} is required.` }]}>
            <Select options={request.options} showSearch={{ optionFilterProp: 'label' }} placeholder="Select" />
          </Form.Item>
        )}
        <Form.Item name="reason" label={request?.label ?? (request?.options ? 'Comments' : 'Reason')} rules={[{ required: true, whitespace: true, min: 3, message: `${request?.label ?? (request?.options ? 'Comments' : 'Reason')} is required.` }]}>
          <Input.TextArea autoFocus={!request?.options} rows={3} maxLength={500} showCount placeholder={request?.placeholder} />
        </Form.Item>
      </Form>
    </Modal>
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
