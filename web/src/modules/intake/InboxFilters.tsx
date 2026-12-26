// The inbox's filters and the views saved of them (MEMB-079; precedent: Front's inbox filters and saved views). The
// filters stand in the address, so a filtered inbox can be linked and comes back after opening a referral.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Select } from 'antd';
import { useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import type { SavedView } from '../../lib/types';
import { ViewDialog } from '../../platform/list/Views';
import { searchBox } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import type { InboxRow } from './InboxPage';

const KEYS = ['program_id', 'status', 'urgency', 'origin', 'source_name', 'owner_id', 'age'] as const;
type Key = (typeof KEYS)[number];
export type Filters = Partial<Record<Key, string>>;
const AGES = [{ value: '24', label: 'Older than 1 day' }, { value: '72', label: 'Older than 3 days' }, { value: '168', label: 'Older than 7 days' }];

export function useInboxFilters(): { filters: Filters; set: (next: Filters) => void } {
  const [params, setParams] = useSearchParams();
  const filters: Filters = {};
  for (const k of KEYS) { const v = params.get(k); if (v) filters[k] = v; }
  return { filters, set: (next) => { const p = new URLSearchParams(params); for (const k of KEYS) { if (next[k]) p.set(k, next[k]); else p.delete(k); } setParams(p, { replace: true }); } };
}

export const filterRows = (rows: InboxRow[], f: Filters) => rows.filter((r) => (!f.program_id || r.program_id === f.program_id) && (!f.status || r.status === f.status)
  && (!f.urgency || r.urgency === f.urgency) && (!f.origin || r.origin === f.origin) && (!f.source_name || r.source_name === f.source_name) && (!f.owner_id || r.owner_id === f.owner_id) && (!f.age || r.age_hours >= Number(f.age)));

export function InboxFilters({ rows, programs, filters, set, bar, end }: { /** What stands before the word Filter on its line (the search) and after it. */ bar?: ReactNode; end?: ReactNode; rows: InboxRow[]; programs: Array<{ id: string; name: string }>; filters: Filters; set: (next: Filters) => void }) {
  const { option, picklist, personName } = useMeta(); const { message, modal } = App.useApp(); const client = useQueryClient();
  const [open, setOpen] = useState(() => Object.keys(filters).length > 0 && window.matchMedia('(min-width: 601px)').matches);
  const [naming, setNaming] = useState(false); const [chosen, setChosen] = useState<string>();
  const views = useQuery({ queryKey: ['views', 'referral'], queryFn: () => api<{ views: SavedView[] }>('/api/o/referral/views') });
  const view = views.data?.views.find((v) => v.id === chosen);
  const listed = (name: string) => (picklist(name)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const owners = [...new Set([...rows.map((r) => r.owner_id), filters.owner_id].filter(Boolean) as string[])].map((v) => ({ value: v, label: personName(v) }));
  const origins = [...new Set([...rows.map((r) => r.origin), filters.origin].filter(Boolean) as string[])].map((v) => ({ value: v, label: option('referral_origin', v)?.label ?? v }));
  const sources = [...new Set([...rows.map((r) => r.source_name), filters.source_name].filter(Boolean) as string[])].map((v) => ({ value: v, label: v }));
  const pick = (key: Key, placeholder: string, options: Array<{ value: string; label: string }>) => (
    <Select allowClear className="ri-filter" placeholder={placeholder} aria-label={placeholder} showSearch={searchBox(options.length)} popupMatchSelectWidth={false}
      value={filters[key]} options={options} onChange={(v) => { setChosen(undefined); set({ ...filters, [key]: v }); }} />
  );
  const apply = (id?: string) => {
    setChosen(id); const found = views.data?.views.find((v) => v.id === id); if (!found) return set({});
    set(Object.fromEntries((found.config.filters ?? []).filter((x) => (KEYS as readonly string[]).includes(x.field)).map((x) => [x.field, String(x.value)])));
  };
  const remove = (v: SavedView) => modal.confirm({ title: `Delete the view ${v.name}?`, content: 'Everybody it is shared with loses it. The referrals stay.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => {
    try { await api(`/api/views/${v.id}`, { method: 'DELETE' }); setChosen(undefined); await client.invalidateQueries({ queryKey: ['views', 'referral'] }); } catch (e) { void message.error((e as Error).message); }
  } });
  const some = Object.keys(filters).length > 0;
  const count = Object.keys(filters).length;
  return (
    <>
    <div className={open ? 'ri-toolbar' : 'ri-toolbar ri-filters-closed'}>
      {bar}
      <Button type="text" icon={<Icon name="filter" />} aria-expanded={open} onClick={() => setOpen(!open)}>Filter{count ? ` (${count})` : ''}</Button>
      {end}
    </div>
    {open && <div className="ri-filters">
      {programs.length > 0 && pick('program_id', 'Program', programs.map((p) => ({ value: p.id, label: p.name })))}
      {pick('status', 'Status', listed('referral_status'))}
      {pick('urgency', 'Urgency', listed('referral_urgency'))}
      {pick('origin', 'Origin', origins)}
      {pick('source_name', 'Referring organization', sources)}
      {pick('owner_id', 'Owner', owners)}
      {pick('age', 'Age', AGES)}
      {Boolean(views.data?.views.length) && <Select allowClear className="ri-filter" placeholder="Saved views" aria-label="Saved views" popupMatchSelectWidth={false} value={chosen} onChange={apply} options={(views.data?.views ?? []).map((v) => ({ value: v.id, label: v.name }))} />}
      {some && !chosen && <Button type="link" onClick={() => setNaming(true)}>Save view</Button>}
      {view?.mine && <Button type="link" onClick={() => remove(view)}>Delete view</Button>}
      {some && <Button type="link" onClick={() => apply(undefined)}>Clear filters</Button>}
    </div>}
      {naming && <ViewDialog object="referral" config={{ filters: Object.entries(filters).map(([field, value]) => ({ field, op: 'eq', value })) }} onClose={() => setNaming(false)} onSaved={(id) => { setChosen(id); void client.invalidateQueries({ queryKey: ['views', 'referral'] }); }} />}
    </>
  );
}
