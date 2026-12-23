// The filters over a report or a dashboard. Only the ones that the records behind it have are offered.
import { Select } from 'antd';
import dayjs from 'dayjs';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyDay, agencyToday } from '../../lib/format';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import { PERIODS, useFilterOptions, type DashboardFilters } from './api';

type Dimension = 'date' | 'program' | 'payer' | 'careManager';
/** `only`: the field each filter works on; one without a field is left out. `usual`: what stands instead of "All time" when the report has a period of its own. */
export function DashboardFilterBar({ value, onChange, only, usual = 'All time' }: { value: DashboardFilters; onChange: (next: DashboardFilters) => void; only?: Partial<Record<Dimension, string | null>>; usual?: string }) {
  const options = useFilterOptions(); const custom = Array.isArray(value.date); const range = custom ? (value.date as [string | null, string | null]) : [null, null]; const has = (d: Dimension) => !only || Boolean(only[d]);
  const set = (patch: DashboardFilters) => onChange({ ...value, ...patch });
  const pick = (list: Array<{ id: string; name: string }> | undefined) => (list ?? []).map((item) => ({ value: item.id, label: item.name }));
  const several = (key: 'program' | 'payer' | 'careManager', label: string, list: Array<{ value: string; label: string }>) => has(key) && list.length > 0 && <Select className="ss-dash-filter" mode="multiple" allowClear maxTagCount="responsive" placeholder={label} aria-label={label} value={value[key] ?? []} onChange={(v) => set({ [key]: v })} options={list} showSearch={{ optionFilterProp: 'label' }} />;
  if (only && !Object.values(only).some(Boolean)) return null;
  return (
    <div className="ss-dash-filters" role="group" aria-label="Filters">
      {has('date') && (
        <Select className="ss-dash-filter" aria-label="Period" value={custom ? 'custom' : value.date ?? 'all_time'}
          onChange={(next) => set({ date: next === 'custom' ? [agencyDay().startOf('month').format('YYYY-MM-DD'), agencyToday()] : next === 'all_time' ? null : next })}
          options={[{ value: 'all_time', label: usual }, ...PERIODS.filter((p) => p.value !== 'all_time'), { value: 'custom', label: 'Choose dates' }]} showSearch={searchBox(PERIODS.length)} />
      )}
      {has('date') && custom && (
        <DatePicker.RangePicker className="ss-dash-filter-wide" allowEmpty={[true, true]} format={DATE_FORMATS} aria-label="Dates" value={[range[0] ? dayjs(range[0]) : null, range[1] ? dayjs(range[1]) : null]}
          onChange={(next) => set({ date: [next?.[0]?.format('YYYY-MM-DD') ?? null, next?.[1]?.format('YYYY-MM-DD') ?? null] })} />
      )}
      {several('program', 'Program', pick(options.data?.programs))}
      {several('payer', 'Payer', pick(options.data?.payers))}
      {several('careManager', 'Care manager', [{ value: 'me', label: 'Me' }, ...pick(options.data?.people)])}
      {has('careManager') && (options.data?.teams.length ?? 0) > 0 && <Select className="ss-dash-filter" allowClear placeholder="Team" aria-label="Team" value={value.team ?? undefined} onChange={(team) => set({ team: team ?? null })} showSearch={searchBox(options.data!.teams.length)} options={pick(options.data?.teams)} />}
    </div>
  );
}
