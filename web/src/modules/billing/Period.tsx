// The period of a billing view, kept in the address so that it can be bookmarked or sent to a colleague, and the places a charge can stand.
import { Select } from 'antd';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback } from 'react';
import { useSearchParams } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyDay } from '../../lib/format';
import { DatePicker } from '../../platform/pickers';

/** The same keys and words as the server's list (api, billing/positions.ts); a test compares them. */
export const STANDS: Array<{ value: string; label: string }> = [
  { value: 'non_billable', label: 'Not billable' }, { value: 'held', label: 'On hold' }, { value: 'ready', label: 'Ready to bill' }, { value: 'draft', label: 'On a draft claim' }, { value: 'approved', label: 'Approved' },
  { value: 'submitted', label: 'Submitted' }, { value: 'accepted', label: 'Accepted' }, { value: 'rejected', label: 'Rejected' }, { value: 'processed', label: 'Processed, not posted' }, { value: 'paid', label: 'Paid' },
  { value: 'partially_paid', label: 'Partly paid' }, { value: 'denied', label: 'Denied' }, { value: 'written_off', label: 'Written off' }, { value: 'member_bill', label: 'Billed to the member' }, { value: 'outstanding', label: 'Still open with payers' },
];

const DAY = 'YYYY-MM-DD'; const isDay = (v: string | null): v is string => Boolean(v && /^\d{4}-\d{2}-\d{2}$/.test(v));
const PRESETS: Array<{ value: string; label: string; range: (now: Dayjs) => [Dayjs, Dayjs] }> = [
  { value: 'this_month', label: 'This month', range: (n) => [n.startOf('month'), n] },
  { value: 'last_month', label: 'Last month', range: (n) => [n.subtract(1, 'month').startOf('month'), n.subtract(1, 'month').endOf('month')] },
  { value: 'quarter', label: 'This quarter', range: (n) => [n.month(Math.floor(n.month() / 3) * 3).startOf('month'), n] },
  { value: 'six_months', label: 'Last 6 months', range: (n) => [n.subtract(5, 'month').startOf('month'), n] },
  { value: 'year', label: 'This year', range: (n) => [n.startOf('year'), n] },
];
const rangeOf = (key: string): [string, string] => { const [a, b] = PRESETS.find((p) => p.value === key)!.range(agencyDay()); return [a.format(DAY), b.format(DAY)]; };

export function usePeriod(usual = 'six_months') {
  const [params, setParams] = useSearchParams(); const [first, last] = rangeOf(usual); const asked = [params.get('from'), params.get('to')]; const given = isDay(asked[0]!) && isDay(asked[1]!);
  const set = useCallback((changes: Record<string, string | null | undefined>) => setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); } return next; }, { replace: true }), [setParams]);
  return { params, set, from: given ? asked[0]! : first, to: given ? asked[1]! : last, given };
}

export function PeriodSelect({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const preset = PRESETS.find((p) => { const [a, b] = rangeOf(p.value); return a === from && b === to; })?.value;
  return <>
    <Select className="bl-filter" aria-label="Period" value={preset ?? 'custom'} options={[...PRESETS.map((p) => ({ value: p.value, label: p.label })), ...(preset ? [] : [{ value: 'custom', label: 'Chosen dates' }])]} onChange={(key) => { if (key !== 'custom') onChange(...rangeOf(key)); }} />
    <DatePicker.RangePicker aria-label="Dates of service" allowClear={false} format={DATE_FORMATS} value={[dayjs(from), dayjs(to)]} onChange={(d) => { if (d?.[0] && d[1]) onChange(d[0].format(DAY), d[1].format(DAY)); }} />
  </>;
}
