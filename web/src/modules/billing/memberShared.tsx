// Small parts the member billing screens share: running a step, amounts, papers and the filters over their lists.
import { App, Form, Input, InputNumber, Select } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { API_URL } from '../../config';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyToday } from '../../lib/format';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { useBillingRefresh } from './data';
import { money, usePhone, MoreFilters } from './shared';

/** Runs a step, brings every open screen up to date and says it is done. What goes wrong is said by the dialog that asked. */
export function useDone() {
  const { message } = App.useApp(); const refresh = useBillingRefresh();
  return async <T,>(work: Promise<T>, said: string | ((out: T) => string)): Promise<T> => { const out = await work; refresh(); message.success(typeof said === 'string' ? said : said(out)); return out; };
}
/** Opens a receipt, statement or superbill as the PDF that is printed, saved and sent. */
export const openPaper = (path: string) => { window.open(`${API_URL}/api/billing${path}`, '_blank', 'noopener'); };
export const future = (d: { format: (f: string) => string }) => d.format('YYYY-MM-DD') > agencyToday();
export const Amount = ({ max, name = 'amount', label = 'Amount', extra }: { max?: number; name?: string; label?: string; extra?: ReactNode }) => (
  <Form.Item name={name} label={label} rules={[{ required: true, message: `${label} is required.` }]} extra={extra ?? (max !== undefined ? `Up to ${money(max)}` : undefined)}><InputNumber min={0.01} max={max} precision={2} prefix="$" className="ss-full" /></Form.Item>
);

/** The filters of one list, kept in the address beside the tab. */
export function useFilters() {
  const [params, setParams] = useSearchParams(); const get = (key: string) => params.get(key) || null;
  const set = (changes: Record<string, string | null | undefined>) => setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); } return next; }, { replace: true });
  return { get, set };
}
export type Filters = ReturnType<typeof useFilters>;
export function SearchBox({ filters, placeholder, label }: { filters: Filters; placeholder: string; label: string }) {
  const q = filters.get('q') ?? ''; const [text, setText] = useState(q);
  useEffect(() => { const t = setTimeout(() => { if (q !== text.trim()) filters.set({ q: text.trim() || null }); }, 300); return () => clearTimeout(t); }); // Written to the address a moment after the last key.
  return <Input allowClear className="bl-search" prefix={<Icon name="search" />} placeholder={placeholder} aria-label={label} value={text} onChange={(e) => setText(e.target.value)} />;
}
export function DateRange({ filters, words, label }: { filters: Filters; words: string; label: string }) {
  const from = filters.get('from'); const to = filters.get('to');
  return <DatePicker.RangePicker aria-label={label} format={DATE_FORMATS} placeholder={[`${words} from`, 'to']} value={from && to ? [dayjs(from), dayjs(to)] : null} onChange={(d) => filters.set({ from: d?.[0]?.format('YYYY-MM-DD') ?? null, to: d?.[1]?.format('YYYY-MM-DD') ?? null })} />;
}
/** Search first, then the filters. On a phone, and for more than three, they stand behind Filter. */
export function Toolbar({ search, children, rest, on, restOn = 0 }: { search: ReactNode; children?: ReactNode; rest?: ReactNode; on: number; restOn?: number }) {
  const phone = usePhone();
  return <div className="ss-list-toolbar">{search}{phone ? <MoreFilters active={on + restOn}>{children}{rest}</MoreFilters> : <>{children}{rest && <MoreFilters active={restOn}>{rest}</MoreFilters>}</>}</div>;
}
export function PickFilter({ filters, name, label, options }: { filters: Filters; name: string; label: string; options: Array<{ value: string; label: string }> }) {
  return <Select allowClear className="bl-filter" placeholder={label} aria-label={label} value={filters.get(name) ?? undefined} options={options} showSearch={searchBox(options.length)} onChange={(v?: string) => filters.set({ [name]: v ?? null })} />;
}
