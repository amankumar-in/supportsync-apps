// The period of a page that counts between two days: a named one, or two dates.
import { Select } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyDay } from '../../lib/format';
import { DatePicker } from '../../platform/pickers';

export type Range = [string, string];
const LABELS: Record<string, string> = { this_week: 'This week', next_week: 'Next week', last_month: 'Last month', this_month: 'This month', next_month: 'Next month', last_quarter: 'Last quarter', this_quarter: 'This quarter', this_year: 'This year' };
/** First and last day of a period, counted from the agency's today. */
export function daysOf(period: string): Range {
  const now = agencyDay(); const quarter = now.month(Math.floor(now.month() / 3) * 3).startOf('month'); const span = (at: dayjs.Dayjs, unit: 'week' | 'month' | 'year', more = 0): Range => [at.startOf(unit).format('YYYY-MM-DD'), at.add(more, unit).endOf(unit).format('YYYY-MM-DD')];
  switch (period) {
    case 'this_week': return span(now, 'week'); case 'next_week': return span(now.add(1, 'week'), 'week'); case 'this_month': return span(now, 'month'); case 'next_month': return span(now.add(1, 'month'), 'month');
    case 'last_quarter': return span(quarter.subtract(3, 'month'), 'month', 2); case 'this_quarter': return span(quarter, 'month', 2); case 'this_year': return span(now, 'year'); default: return span(now.subtract(1, 'month'), 'month');
  }
}
const USUAL = ['last_month', 'this_month', 'last_quarter', 'this_quarter', 'this_year'];
export function PeriodPicker({ value, usual, periods = USUAL, onChange }: { value: Range; usual: string; periods?: string[]; onChange: (next: Range) => void }) {
  const [period, setPeriod] = useState(usual);
  return (
    <>
      <Select className="ss-dash-filter" aria-label="Period" value={period} onChange={(v) => { setPeriod(v); if (v !== 'custom') onChange(daysOf(v)); }} options={[...periods.map((p) => ({ value: p, label: LABELS[p]! })), { value: 'custom', label: 'Choose dates' }]} showSearch={false} />
      {period === 'custom' && <DatePicker.RangePicker className="ss-dash-filter-wide" allowClear={false} format={DATE_FORMATS} aria-label="Dates" value={[dayjs(value[0]), dayjs(value[1])]} onChange={(next) => next?.[0] && next[1] && onChange([next[0].format('YYYY-MM-DD'), next[1].format('YYYY-MM-DD')])} />}
    </>
  );
}
