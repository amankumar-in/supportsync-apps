// The filters over a report or a dashboard. Only the ones that the records behind it have are offered.
import { Select, type SelectProps } from 'antd';
import dayjs from 'dayjs';
import { DATE_FORMATS } from '../../lib/dates-input';
import { agencyDay, agencyToday } from '../../lib/format';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import { MoreFilters } from '../../platform/Views';
import type { ReactNode } from 'react';
import { PERIODS, useFilterOptions, type DashboardFilters, type FilterDimension, type Scope } from './api';

const CATEGORY = 'category:';
type Dimension = FilterDimension;
const SCOPES: Array<{ value: Scope; label: string }> = [{ value: 'all', label: 'All records' }, { value: 'team', label: 'My team’s records' }, { value: 'mine', label: 'My records' }];
/** `only`: the field each filter works on; one without a field is left out. `usual`: what stands instead of "All time" when the report has a period of its own. */
export function DashboardFilterBar({ value, onChange, only, usual = 'All time', scope, people, fold, extra, extraSet }: { /** The period stays in the row and every other filter stands behind the one word Filter. */ fold?: boolean; /** One more choice that goes behind that word, and whether it is set. */ extra?: ReactNode; extraSet?: boolean; /** What the filter for people is called here. */ people?: 'provider'; /** Whose records the report starts with. Left out where nobody chooses it. */ scope?: Scope; value: DashboardFilters; onChange: (next: DashboardFilters) => void; only?: Partial<Record<Dimension, string | null>>; usual?: string }) {
  const options = useFilterOptions(); const custom = Array.isArray(value.date); const range = custom ? (value.date as [string | null, string | null]) : [null, null]; const has = (d: Dimension) => !only || Boolean(only[d]);
  const set = (patch: DashboardFilters) => onChange({ ...value, ...patch });
  const pick = (list: Array<{ id: string; name: string }> | undefined) => (list ?? []).map((item) => ({ value: item.id, label: item.name }));
  // One payer, or every payer of a category (Medi-Cal plans, county contracts, grants), in one list.
  const payers = pick(options.data?.payers); const categories = pick(options.data?.payerCategories).map((c) => ({ ...c, value: CATEGORY + c.value }));
  const payerOptions: SelectProps<string[]>['options'] = categories.length ? [{ label: 'Categories', options: categories }, { label: 'Payers', options: payers }] : payers;
  const several = (key: 'program' | 'careManager' | 'site', label: string, list: Array<{ value: string; label: string }>) => has(key) && list.length > 0 && <Select className="ss-dash-filter" mode="multiple" allowClear maxTagCount="responsive" placeholder={label} aria-label={label} value={value[key] ?? []} onChange={(v) => set({ [key]: v })} options={list} showSearch={{ optionFilterProp: 'label' }} />;
  if (only && !Object.values(only).some(Boolean) && !scope && !extra) return null;
  const active = [value.program?.length, value.payer?.length || value.payerCategory?.length, value.careManager?.length, value.team, value.site?.length, value.scope, extraSet].filter(Boolean).length;
  const behind = (parts: ReactNode) => (fold ? <MoreFilters active={active}>{parts}</MoreFilters> : parts);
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
      {behind(<>
      {several('program', 'Program', pick(options.data?.programs))}
      {has('payer') && payers.length > 0 && <Select className="ss-dash-filter" mode="multiple" allowClear maxTagCount="responsive" placeholder="Payer" aria-label="Payer" value={[...(value.payerCategory ?? []).map((c) => CATEGORY + c), ...(value.payer ?? [])]}
        onChange={(v: string[]) => { const chosen = v.filter((x) => x.startsWith(CATEGORY)).map((x) => x.slice(CATEGORY.length)); set({ payer: v.filter((x) => !x.startsWith(CATEGORY)), payerCategory: chosen.length ? chosen : undefined }); }}
        options={payerOptions} showSearch={{ optionFilterProp: 'label' }} />}
      {several('careManager', people === 'provider' ? 'Provider' : 'Care manager', [{ value: 'me', label: 'Me' }, ...pick(options.data?.people)])}
      {has('careManager') && (options.data?.teams.length ?? 0) > 0 && <Select className="ss-dash-filter" allowClear placeholder="Team" aria-label="Team" value={value.team ?? undefined} onChange={(team) => set({ team: team ?? null })} showSearch={searchBox(options.data!.teams.length)} options={pick(options.data?.teams)} />}
      {(options.data?.sites?.length ?? 0) > 1 && several('site', 'Site', pick(options.data?.sites))}
      {scope && <Select className="ss-dash-filter" aria-label="Whose records" value={value.scope ?? scope} options={SCOPES.filter((s) => s.value !== 'team' || options.data?.team)} onChange={(next: Scope) => set({ scope: next === scope ? undefined : next })} />}
      {extra}
      </>)}
    </div>
  );
}
