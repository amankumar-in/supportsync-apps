// Search over the calendar. Precedent: Google Calendar's search with its row of options (what, who, where, dates).
// Nothing chosen here goes into the address: a member's name must not end up in a copied link or a server log.
import { DeleteOutlined } from '@ant-design/icons';
import { Alert, Button, Checkbox, Empty, Select, Skeleton, Tooltip, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import type { ReactNode } from 'react';
import { useMeta } from '../../lib/meta';
import { FilterFold } from '../../platform/Views';
import { act } from '../cards/data';
import { isLocked, useCalActions } from './actions';
import { errorText, useCalContext } from './api';
import { cx } from './dyncss';
import { entryProps, eventClasses, eventLabel, eventTitle, type LookContext } from './grid/appearance';
import { RecordSelect, StatusTag } from './shared';
import { dayOf, longDate, timeRange, today as todayIn } from './time';
import type { CalEvent } from './types';

export interface SearchFilters { appointment_type_id?: string; statuses?: string[]; calendar_ids?: string[]; program_id?: string; from?: string; to?: string; upcoming_only?: boolean }
export const hasFilters = (f: SearchFilters) => Object.values(f).some((v) => (Array.isArray(v) ? v.length > 0 : Boolean(v)));
export const runCalendarSearch = (q: string, f: SearchFilters) => act<{ total: number; events: CalEvent[] }>('search_calendar', { ...Object.fromEntries(Object.entries(f).filter(([, v]) => (Array.isArray(v) ? v.length : v))), ...(q ? { q } : {}), limit: 200 });

export function SearchFilterBar({ value, onChange, children }: { children?: ReactNode; value: SearchFilters; onChange: (next: SearchFilters) => void }) {
  const { boot } = useCalContext();
  const { picklist, can } = useMeta();
  const set = (patch: Partial<SearchFilters>) => onChange({ ...value, ...patch });
  return (
    <div className="cal-search-filters" role="group" aria-label="Search filters">
      {children}
      <FilterFold active={[value.appointment_type_id, value.statuses?.length, value.calendar_ids?.length, value.program_id, value.from || value.to, value.upcoming_only].filter(Boolean).length}>
      <Select allowClear placeholder="Type" aria-label="Type" className="cal-search-filter" showSearch={{ optionFilterProp: 'label' }} value={value.appointment_type_id} onChange={(v) => set({ appointment_type_id: v })} options={(boot?.appointment_types ?? []).map((t) => ({ value: t.id, label: t.name }))} />
      <Select mode="multiple" maxTagCount="responsive" allowClear placeholder="Status" aria-label="Status" className="cal-search-filter" value={value.statuses ?? []} onChange={(v) => set({ statuses: v })} options={(picklist('appointment_status')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />
      <Select mode="multiple" maxTagCount="responsive" allowClear placeholder="Calendar" aria-label="Calendar" className="cal-search-filter" showSearch={{ optionFilterProp: 'label' }} value={value.calendar_ids ?? []} onChange={(v) => set({ calendar_ids: v })} options={(boot?.calendars ?? []).map((c) => ({ value: c.id, label: c.name }))} />
      {can('program.view') && <div className="cal-search-filter"><RecordSelect object="program" placeholder="Program" ariaLabel="Program" value={value.program_id ?? null} onChange={((v: string | null) => set({ program_id: v ?? undefined })) as never} /></div>}
      <DatePicker.RangePicker allowEmpty={[true, true]} format="M/D/YYYY" className="cal-search-dates" aria-label="Dates" value={[value.from ? dayjs(value.from) : null, value.to ? dayjs(value.to) : null]} onChange={(d) => set({ from: d?.[0]?.format('YYYY-MM-DD'), to: d?.[1]?.format('YYYY-MM-DD') })} />
      <Checkbox checked={value.upcoming_only ?? false} onChange={(e) => set({ upcoming_only: e.target.checked || undefined })}>Upcoming only</Checkbox>
      {hasFilters(value) && <Button type="link" size="small" onClick={() => onChange({})}>Clear filters</Button>}
      </FilterFold>
    </div>
  );
}

export function SearchResults({ results, total, loading, error, look, term, onOpen }: { results: CalEvent[]; total: number; loading: boolean; error: unknown; look: LookContext; term: string; onOpen: (event: CalEvent) => void }) {
  const { boot } = useCalContext();
  const actions = useCalActions();
  if (error) return <Alert type="error" showIcon className="cal-search-results" title="Could not search" description={errorText(error)} />;
  if (loading && !results.length) return <div className="cal-search-results"><Skeleton active /></div>;
  if (!results.length) return <Empty className="cal-empty" description={term ? `No entries match “${term}”` : 'No entries match these filters'} />;
  const dayFor = (e: CalEvent) => (e.all_day ? e.start_date ?? dayOf(e.start_at, look.tz) : dayOf(e.start_at, look.tz));
  const mayDelete = (e: CalEvent) => Boolean(e.can_edit && boot?.permissions.calendar_event.delete && !e.external_source && !isLocked(e));
  return (
    <div className="cal-search-results" role="list" aria-label={term ? `Search results for ${term}` : 'Search results'}>
      <Typography.Text type="secondary" className="cal-search-count">{total === results.length ? `${total} ${total === 1 ? 'entry' : 'entries'}` : `Showing ${results.length} of ${total}`} · {results.some((e) => dayFor(e) >= todayIn(look.tz)) ? 'Upcoming first' : 'Newest first'}</Typography.Text>
      {results.map((e, i) => {
        const day = dayFor(e);
        const head = i === 0 || dayFor(results[i - 1]!) !== day ? <div className="cal-search-day">{longDate(day)}</div> : null;
        return (
          <div key={e.instance_id} role="listitem">
            {head}
            <div className="cal-search-row">
              <button type="button" className={cx('cal-sv-row', eventClasses(e, look))} onClick={() => onOpen(e)} aria-label={eventLabel(e, look)} {...entryProps(e, look)}>
                <span className="cal-mv-dot" aria-hidden />
                <span className="cal-sv-time">{e.all_day ? 'All day' : timeRange(e.start_at, e.end_at, look.tz, look.format)}</span>
                <span className="cal-sv-title">{eventTitle(e)}{e._labels?.staff_id && <Typography.Text type="secondary"> · {e._labels.staff_id}</Typography.Text>}</span>
                {e.kind === 'appointment' && <StatusTag status={e.status} own={e.agency_status} />}
              </button>
              {mayDelete(e) && <Tooltip title="Delete"><Button type="text" icon={<DeleteOutlined />} aria-label={`Delete ${eventLabel(e, look)}`} onClick={() => void actions.deleteEvent(e)} /></Tooltip>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
