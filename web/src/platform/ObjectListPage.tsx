import { DataTable } from './DataTable';
import { EnteredInError, useEnteredInError } from './EnteredInError';
import { plainLook, STATE_VIEW, stateFieldOf, withStates } from './list/plain-look';
import '../styles/member-list.css';
import { formatNumber } from '../lib/format';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Dropdown, Grid, Input, Popover, Segmented, Select, Space, Switch } from 'antd';
import type { ColumnsType, TablePaginationConfig } from 'antd/es/table';
import type { SorterResult } from 'antd/es/table/interface';
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { initials, initialsOf, usePrivacy } from '../lib/privacy';
import { EyeInvisibleOutlined } from '../ui/icons';
import { listActionFor, listColumnFor, listFootFor, listLookFor, listSwitchFor, listViewsFor, type LookColumn } from '../modules/registry';
import { api, download, printFile } from '../lib/api';
import { SYSTEM_FIELDS, useMeta } from '../lib/meta';
import { useRecent } from '../lib/recent';
import { address } from '../lib/sales-home';
import { usePreference } from '../lib/preference';
import { listRecords, useAggregate, useInvalidateRecords, useRecords } from '../lib/records';
import type { FieldDef, Filter, FilterSet, ObjectDef, RecordRow, SavedView, Sort, ViewConfig } from '../lib/types';
import { itemsOf } from '../lib/types';
import { BoardView } from './BoardView';
import { ChangeOwner } from './ChangeOwner';
import { FieldValue, STANDS, recordPath } from './FieldValue';
import { Face } from '../ui/Face';
import { completeSets, countFilters, FilterBuilder, filterIsComplete } from './FilterBuilder';
import { Chosen, useMayChoose } from './list/Chosen';
import { sharesWithAll, ViewDialog } from './list/Views';
import { askedIn, GroupedRow, groupMarks, keepsWords, listWords, QuickFilters, summed, SumLine } from './list/parts';
import { besides, frontViews, LookChips, LookFilters, LookPicks, noFind, noOwn, noPicks, noViews, type AnyView } from './list/Look';
import { Preview } from './list/Preview';
import { Split } from '../ui/Split';
import { restore, useUndo } from '../lib/undo';
import { FieldEditor } from './RecordDetails';
import { MassUpdate } from '../modules/imports/MassUpdate';
import { StartImport } from '../modules/imports/StartImport';
import { editableFields, RecordForm } from './RecordForm';
import { searchBox } from '../ui/Choose';
import { useSize } from '../ui/size';
import { Drop } from '../ui/Drop';
import { ViewSwitch } from '../ui/ListBar';
import { originGroup, useOrigin } from './origin';
import { Icon, type IconName } from '../ui/Icon';
import { Head, MoreActions, Nothing, Page, Panel, TitleMark } from '../ui/Page';
import { ActsSlot, NameSlot } from '../ui/Frame';
import { createPortal } from 'react-dom';

const fieldOf = (def: ObjectDef, key: string): FieldDef | undefined => def.fields.find((f) => f.key === key) ?? SYSTEM_FIELDS[key];

/** The fields that make a person's name, last name first. */
const NAMES: Array<[string, string]> = [['last_name', 'first_name'], ['person_last_name', 'person_first_name']];
const noValues = () => null;
/** The views every list has: one of a look with the same id stands in its place. */
const USUAL = ['all', 'mine', 'team', 'recent', 'out'];
/** No record has this id: a list of chosen records that is still loading is empty, never everything. */
const NONE = '00000000-0000-4000-8000-000000000000';
/** The most records that can be chosen at once (api/src/platform/engine.ts). */
const MOST_CHOSEN = 5000;

/** Built-in views every list has, before any saved ones. */
function standardViews(def: ObjectDef, team: boolean): Array<{ id: string; name: string; config: ViewConfig }> {
  const views: Array<{ id: string; name: string; config: ViewConfig }> = [{ id: 'all', name: def.outOfUse ? `Current ${itemsOf(def)}` : `All ${itemsOf(def)}`, config: {} }];
  views.push({ id: 'mine', name: `My ${itemsOf(def)}`, config: { filters: [{ field: ['member', 'episode'].includes(def.key) ? 'cared_by' : 'owner_id', op: 'in', value: ['me'] }] } });
  if (team) views.push({ id: 'team', name: 'My team', config: { filters: [{ field: 'owner_id', op: 'in', value: ['my_team'] }] } });
  views.push({ id: 'recent', name: 'Added this week', config: { filters: [{ field: 'created_at', op: 'relative', value: 'last_7_days' }] } });
  views.push(...listViewsFor(def.key));
  const out = def.outOfUse;
  if (out) views.push({ id: 'out', name: out.values.map((v, i) => (i ? v : v[0]!.toUpperCase() + v.slice(1))).join(' and '), config: { filters: [{ field: out.field, op: 'in', value: out.values }] } });
  return views;
}

function ColumnChooser({ away, always, extra, def, columns, pinned, rows, group, onGroup, onChange, onReset }: { /** Columns that stay in sight beside the first one. */ /** Titles of the ticked columns that do not fit this width. */ away?: string[]; /** A column of the list's own, which is always shown. */ always?: string; /** Its other own columns, which can be put away. */ extra?: { all: LookColumn[]; off: string[]; set: (off: string[]) => void }; pinned?: { of: string[]; first: string; set: (keys: string[]) => void }; rows?: { size: 'small' | 'middle'; set: (size: 'small' | 'middle') => void }; def: ObjectDef; columns: string[]; group: string | null; /** Left out where the list is short. */ onGroup?: (field: string | null) => void; onChange: (columns: string[]) => void; onReset: () => void }) {
  const all = [...def.fields.filter((f) => f.type !== 'json'), SYSTEM_FIELDS.owner_id!, SYSTEM_FIELDS.created_at!, SYSTEM_FIELDS.updated_at!, SYSTEM_FIELDS.created_by!];
  const [search, setSearch] = useState('');
  // The shown ones stand first, in the order of the list. The rest follow by name.
  const place = (f: FieldDef) => { const i = columns.indexOf(f.key); return i < 0 ? columns.length : i; };
  const shown = all.filter((f) => f.label.toLowerCase().includes(search.toLowerCase())).sort((a, b) => place(a) - place(b) || a.label.localeCompare(b.label));
  const toggle = (key: string, on: boolean) => onChange(on ? [...columns, key] : columns.filter((k) => k !== key));
  const move = (key: string, delta: number) => {
    const index = columns.indexOf(key);
    const next = [...columns];
    const target = index + delta;
    if (index < 0 || target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target]!, next[index]!];
    onChange(next);
  };
  return (
    <div className="ss-column-chooser">
      <Input allowClear prefix={<Icon name="search" />} placeholder="Search columns" value={search} onChange={(e) => setSearch(e.target.value)} />
      <div className="ss-column-list">
        {always && !search && <div className="ss-column-item"><Checkbox checked disabled>{always}</Checkbox></div>}
        {!search && extra?.all.map((c) => <div className="ss-column-item" key={c.key}><Checkbox checked={!extra.off.includes(c.key)} onChange={(e) => extra.set(e.target.checked ? extra.off.filter((k) => k !== c.key) : [...extra.off, c.key])}>{c.title}{away?.includes(c.title) && <small className="ls-unfit">Not at this width</small>}</Checkbox></div>)}
        {shown.map((field) => {
          const on = columns.includes(field.key);
          return (
            <div className="ss-column-item" key={field.key}>
              <Checkbox checked={on} onChange={(e) => toggle(field.key, e.target.checked)} disabled={on && columns.length === 1}>{field.label}{on && away?.includes(field.label) && <small className="ls-unfit">Not at this width</small>}</Checkbox>
              {on && !search && (
                <span className="ss-column-move">
                  {pinned && field.key !== pinned.first && <Button size="small" type="text" icon={<Icon name="pin" on={pinned.of.includes(field.key)} />} aria-pressed={pinned.of.includes(field.key)} aria-label={`${pinned.of.includes(field.key) ? 'Unpin' : 'Pin'} ${field.label}`} title={pinned.of.includes(field.key) ? 'Unpin' : 'Pin'} onClick={() => pinned.set(pinned.of.includes(field.key) ? pinned.of.filter((k) => k !== field.key) : [...pinned.of, field.key])} />}
                  <Button size="small" type="text" aria-label={`Move ${field.label} left`} onClick={() => move(field.key, -1)}>↑</Button>
                  <Button size="small" type="text" aria-label={`Move ${field.label} right`} onClick={() => move(field.key, 1)}>↓</Button>
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div><Button type="text" onClick={onReset}>Reset columns</Button></div>
      {rows && <label className="ls-by">Row height<Segmented block value={rows.size} onChange={(v) => rows.set(v as 'small' | 'middle')} options={[{ value: 'middle', label: 'Comfortable' }, { value: 'small', label: 'Compact' }]} aria-label="Row height" /></label>}
      {onGroup && <label className="ls-by">Group by<Select allowClear showSearch={searchBox(parts(def).length)} value={group ?? undefined} placeholder="None" onChange={(v) => onGroup((v as string | undefined) ?? null)} options={parts(def).map((f) => ({ value: f.key, label: f.label }))} /></label>}
    </div>
  );
}

/** Fields whose values part a list into groups. */
const parts = (def: ObjectDef): FieldDef[] => [...def.fields.filter((f) => ['picklist', 'user', 'lookup', 'boolean'].includes(f.type) && !f.sensitive), SYSTEM_FIELDS.owner_id!];
/** What says who a member is, besides the name: hidden with it while privacy mode is on. */
const PRIVATE = /^(date_of_birth|cin|ssn|mbi|medicare|plan_member_id|phone|email|street|unit|city|zip|address|preferred_name|also_known|policy_numbers|family_names)/;

export function ObjectListPage({ object, keep, fixedFilters, fixedWithin, embedded, defaults, defaultLabels, title, openCreated, noCreate, onPhone, meetings, called: given, words = '', without, empty, untitled }: { /** Calendar entries of a contact or an organization are its meetings. */ meetings?: boolean; /** What this list calls its rows where the record type's own name would mislead. */ called?: { items: string; add: string }; /** Words of the address that belong to the page around the list and stay when the list writes its own. */ keep?: string[] } &  { /** What the list is searched for from the start. */ words?: string; /** Columns left out for now, because they would say the same in every row. */ without?: string[]; /** A row on a phone leads with its first column, never with the record's number. */ untitled?: boolean; /** An empty list here: what belongs in it, and the button that starts one when the list has none of its own. */ empty?: { says: string; action?: ReactNode; /** The list is the whole page: its empty words stand in the middle under a sign. */ sign?: IconName }; /** The only columns a card shows on a phone, while nobody chose others. */ onPhone?: string[]; /** The page has its own way to start one. */ noCreate?: boolean; /** Open a new record's page even inside another page. */ openCreated?: boolean; object: string; fixedFilters?: Filter[]; /** More that the list is bound to, as sets (the case chosen on a member's page, or no case). */ fixedWithin?: FilterSet[]; embedded?: boolean; defaults?: Record<string, unknown>; defaultLabels?: Record<string, string>; title?: string }) {
  const { object: getObject, can, meta, option } = useMeta();
  const def = meetings ? { ...getObject(object)!, label: 'Meeting', plural: 'Meetings', items: 'meetings' } : getObject(object)!;
  const navigate = useNavigate();
  const client = useQueryClient();
  const invalidate = useInvalidateRecords();
  const { message, modal } = App.useApp();
  const [urlParams, setUrlParams] = useSearchParams();
  const urlState = !embedded;
  // Every list of its own stands as a page of cards: with the look its module registered (registerListLook), else with the plain one. A list inside another page never has one.
  const look = useMemo(() => (embedded ? undefined : listLookFor(object) ?? plainLook(def)), [embedded, object]); // eslint-disable-line react-hooks/exhaustive-deps -- the type alone decides
  const startColumns = look?.columns(meta) ?? def.listColumns; const useViews = look?.useViews ?? noViews; const lookViews = useViews(); const names = embedded ? undefined : look?.names?.(meta); const called = given ?? look?.called ?? names; const usePicks = look?.usePicks ?? noPicks; const picks = usePicks(); const usual = look?.first?.(meta) ?? 'all';
  const wide = Boolean(Grid.useBreakpoint().md);

  const viewsQuery = useQuery({ queryKey: ['views', object], queryFn: () => api<{ views: SavedView[] }>(`/api/o/${object}/views`), enabled: urlState });
  const location = useLocation(); const [linked] = useState(() => (embedded ? null : (location.state as { list?: { name: string; ids: string[] } } | null)?.list ?? null));
  // The records of this kind that the person opened last, in that order.
  const seen = useRecent(object, urlState, 50).data; const [seenIds, setSeenIds] = useState<string[]>([]); useEffect(() => { if (seen) setSeenIds(seen.map((r) => r.id)); }, [seen]);
  const ownViews = lookViews.map((v) => ({ ...v, shared: true, position: 0, standard: true })); const allViews: AnyView[] = [...(linked ? [{ id: 'linked', name: linked.name, config: {} as ViewConfig, shared: true, position: 0, standard: true }] : []), ...standardViews(def, Boolean(meta.membership.team_id)).map((v) => ({ ...v, shared: true, position: 0, standard: true })).map((v) => ownViews.find((x) => x.id === v.id) ?? v), ...ownViews.filter((v) => !USUAL.includes(v.id)), ...(viewsQuery.data?.views ?? []).map((v) => ({ ...v, standard: false })), ...(seenIds.length ? [{ id: 'viewed', name: 'Recently viewed', config: { pageSize: 50 } as ViewConfig, shared: true, position: 0, standard: true }] : [])];
  // The view this person starts with, kept with their account. A link to part of the list, or to a view, comes first.
  const [firstViews = {}, setFirstViews] = usePreference<Record<string, string>>('default_views'); const agencyFirst = (viewsQuery.data?.views.find((v) => v.shared && v.config.forRoles?.includes(meta.role.key)) ?? viewsQuery.data?.views.find((v) => v.shared && v.config.forEveryone))?.id; const firstView = (urlState && (firstViews[object] || agencyFirst)) || usual;
  const [viewId, setViewId] = useState<string>((linked ? 'linked' : urlState && (urlParams.get('view') || (urlParams.has('f') || urlParams.has('q') ? 'all' : firstView))) || usual);
  const activeView = allViews.find((v) => v.id === viewId) ?? allViews[0]!;

  // A link from another page can ask for part of the list: ?f=owner_id:<id>. It stands in the filters, where it can be changed.
  const [asked, setAsked] = useState<Filter[]>(() => (embedded ? [] : urlParams.getAll('f').flatMap((x) => { const [field = '', ...rest] = x.split(':'); const type = fieldOf(def, field)?.type; return type && rest.length ? [type === 'picklist' ? { field, op: 'in' as const, value: rest.join(':').split(',') } : { field, op: 'eq' as const, value: rest.join(':') }] : []; })));
  // Which columns a related list shows is remembered per person and list.
  const kept = embedded ? `ss.related.${object}.${fixedFilters?.[0]?.field ?? ''}` : '';
  const ownColumns = () => { try { const c = kept ? JSON.parse(localStorage.getItem(kept) ?? 'null') as unknown : null; return Array.isArray(c) && c.length ? c.filter((k): k is string => typeof k === 'string' && Boolean(fieldOf(def, k))) : null; } catch { return null; } };
  const chooseColumns = (next: string[]) => { setColumns(next); if (kept) try { localStorage.setItem(kept, JSON.stringify(next)); } catch { /* Private browsing: kept for this visit only. */ } };
  const left = urlState ? (location.state as { left?: { q?: string; filters?: Filter[] } } | null)?.left : undefined; const [q, setQ] = useState((urlState && (urlParams.get('q') || left?.q)) || words);
  const [searchText, setSearchText] = useState(q);
  // The state of the list stands in the address, so that a link, Back and a reload show the same list. Names and words that were typed stay out of it: they come back from the browser's own history.
  const [first] = useState(() => (urlState ? askedIn(urlParams, def) : null));
  const [filters, setFilters] = useState<Filter[]>([...(first?.filters ?? activeView.config.filters ?? []), ...(left?.filters ?? []), ...asked]);
  const [match, setMatch] = useState<'and' | 'or'>(first?.match ?? activeView.config.match ?? 'and');
  const [within, setWithin] = useState<FilterSet[]>(activeView.config.within ?? []);
  const [sort, setSort] = useState<Sort[]>(first?.sort ?? activeView.config.sort ?? []);
  const [group, setGroup] = useState<string | null>(first?.group ?? activeView.config.group ?? null); const [shut, setShut] = useState<string[]>([]); useEffect(() => { setShut([]); }, [group, object]);
  const [pins = {}, setPins] = usePreference<Record<string, string[]>>('list_pins'); const [rowSizes = {}, setRowSizes] = usePreference<Record<string, 'small' | 'middle'>>('list_density');
  // How wide each column is, by person and list. Kept a moment after the last move.
  const place = `${object}${embedded ? `:${fixedFilters?.[0]?.field ?? ''}` : ''}`; const [allWidths = {}, setAllWidths] = usePreference<Record<string, Record<string, number>>>('list_widths'); const [widths, setWidths] = useState<Record<string, number>>(allWidths[place] ?? {});
  const saveWidths = useRef<ReturnType<typeof setTimeout>>(undefined); const changeWidths = (next: Record<string, number>) => { setWidths(next); clearTimeout(saveWidths.current); saveWidths.current = setTimeout(() => setAllWidths({ ...allWidths, [place]: next }), 600); };
  const [columns, setColumns] = useState<string[]>(() => ownColumns() ?? activeView.config.columns ?? startColumns);
  /** A view that says nothing about it opens as the page likes it best. */
  const layoutOf = (l?: ViewConfig['layout']) => (def.stageField && (l ? l === 'board' : names?.board && wide) ? 'board' : 'table');
  const [layout, setLayout] = useState<'table' | 'board'>(layoutOf(activeView.config.layout));
  const [boardField, setBoardField] = useState<string>(activeView.config.boardField ?? def.stageField ?? '');
  const phone = useSize() === 'phone';
  const [page, setPage] = useState(Number((urlState && urlParams.get('page')) || 1));
  const [pageSize, setPageSize] = useState(activeView.config.pageSize ?? (embedded ? 10 : 25));
  const [selected, setSelected] = useState<string[]>([]);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<RecordRow | null>(null);
  // An address can ask for the panel that adds one (?add=member), also while the list already stands open.
  const asksNew = Boolean(look?.create || look?.names) && urlParams.get('add') === object;
  useEffect(() => { if (!asksNew) return; setEditing(null); setFormOpen(can(`${object}.create`)); setUrlParams((was) => { const next = new URLSearchParams(was); next.delete('add'); return next; }, { replace: true }); }, [asksNew]); // eslint-disable-line react-hooks/exhaustive-deps -- once per ask
  /** Every record of the list is chosen: the first names, for the dialogs. */
  const [everyone, setEveryone] = useState<string[] | null>(null); const [choosing, setChoosing] = useState(false);
  const [cell, setCell] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [viewDialog, setViewDialog] = useState<'new' | 'copy' | 'edit' | null>(null);
  const [owned, setOwned] = useState<RecordRow | null>(null);
  const [filterOpen, setFilterOpen] = useState(false);

  // The agency's default arrives with the views, after the page has opened: taken once, unless a link asked for something.
  const tookAgencyFirst = useRef(false);
  useEffect(() => {
    if (tookAgencyFirst.current || !viewsQuery.data) return; tookAgencyFirst.current = true;
    if (urlState && agencyFirst && !linked && !firstViews[object] && !urlParams.get('view') && !urlParams.has('f') && !urlParams.has('q')) setViewId(agencyFirst);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewsQuery.data]);

  // Switching view (or record type) loads that view's settings. What the address asked for holds the first time.
  const arrived = useRef(Boolean(first?.any || left));
  useEffect(() => {
    if (arrived.current) { if (viewsQuery.data || !viewsQuery.isLoading) arrived.current = false; return; }
    const view = allViews.find((v) => v.id === viewId) ?? allViews[0]!;
    setFilters([...(view.config.filters ?? []), ...asked]);
    setMatch(view.config.match ?? 'and');
    setWithin(view.config.within ?? []); setGroup(view.config.group ?? null); setEveryone(null); setCell(null);
    setSort(view.config.sort ?? []);
    setColumns(ownColumns() ?? view.config.columns ?? startColumns);
    setLayout(layoutOf(view.config.layout));
    setBoardField(view.config.boardField ?? def.stageField ?? '');
    setPageSize(view.config.pageSize ?? (embedded ? 10 : 25));
    setSelected([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewId, object, viewsQuery.data]);

  useEffect(() => {
    if (!urlState) return;
    const next = new URLSearchParams(); for (const k of keep ?? []) { const v = urlParams.get(k); if (v) next.set(k, v); }
    if (viewId !== firstView && viewId !== 'linked') next.set('view', viewId);
    if (page > 1) next.set('page', String(page));
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b); const put = filters.filter((f) => filterIsComplete(f) && !asked.some((a) => same(a, f))); const words = put.filter((f) => keepsWords(def, f));
    if (viewId !== 'linked' && viewId !== 'viewed') { const typed = listWords({ filters: same(put, activeView.config.filters ?? []) ? null : put.filter((f) => !words.includes(f)), match: match === (activeView.config.match ?? 'and') ? null : match, sort: same(sort, activeView.config.sort ?? []) ? null : sort, group: group === (activeView.config.group ?? null) ? null : group }); if (typed) next.set('list', typed); }
    const state = { ...(location.state as object | null), left: q || words.length ? { q, filters: words } : undefined };
    if (asked.every((a) => filters.some((f) => JSON.stringify(f) === JSON.stringify(a)))) for (const a of asked) next.append('f', `${a.field}:${String(a.value)}`);
    if (next.toString() !== urlParams.toString() || !same((location.state as { left?: unknown } | null)?.left ?? null, state.left ?? null)) setUrlParams(next, { replace: true, state });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the address follows the list, not the other way round
  }, [viewId, firstView, q, page, urlState, asked, filters, match, sort, group]);

  useEffect(() => {
    const timer = setTimeout(() => { if (searchText !== q) { setQ(searchText); setPage(1); } }, 300);
    return () => clearTimeout(timer);
  }, [searchText, q]);

  const completeFilters = filters.filter(filterIsComplete); const completeWithin = completeSets(within); const filterCount = countFilters(completeFilters, completeWithin);
  // The page's own list starts with the records in use; a list inside a record shows all that belong to it.
  const current = !fixedFilters?.length && viewId !== 'linked' && viewId !== 'viewed';
  // A view of the look holds a condition of its own, and a type that cannot search by what people type gets one in place of the search. Until it is there the list waits.
  const useFind = look?.useFind ?? noFind; const found = useFind(q); const heard = look?.says?.(q) ?? q; const waits = activeView.always === null || found === null;
  // What the page itself limits the list to always holds. What the person asks for stands in brackets beside it, so that "any filter" never reaches past it.
  const bound: Filter[] = [...(fixedFilters ?? []), ...(viewId === 'linked' && linked ? [{ field: 'id', op: 'in' as const, value: linked.ids }] : []), ...(viewId === 'viewed' ? [{ field: 'id', op: 'in' as const, value: seenIds.length ? seenIds : [NONE] }] : [])];
  const byGroup = group && layout === 'table' && fieldOf(def, group) ? group : null;
  const sets = [...(fixedWithin ?? []), ...(activeView.always ?? []), ...(found ?? []), ...(filterCount ? [{ filters: completeFilters, match, ...(completeWithin.length ? { within: completeWithin } : {}) }] : [])];
  const scope = { q: (found === undefined && heard) || undefined, filters: bound, ...(sets.length ? { within: sets } : {}), current };
  const order = byGroup ? [sort.find((s) => s.field === byGroup) ?? { field: byGroup, dir: 'asc' as const }, ...sort.filter((s) => s.field !== byGroup)] : sort;
  // A group that is folded is left out of the question, so that the page fills with the rows of the open ones.
  const closedNow: Filter[] = byGroup && shut.length ? [...(shut.some(Boolean) ? [{ field: byGroup, op: 'not_in' as const, value: shut.filter(Boolean) }] : []), ...(shut.includes('') ? [{ field: byGroup, op: 'is_not_empty' as const }] : [])] : [];
  const params = { ...scope, filters: [...bound, ...closedNow], sort: order, page, pageSize };
  const { data, isFetching, isLoading, error, refetch } = useRecords(object, params, layout === 'table' && !waits);

  // How many each view holds, beside its name.
  const counts = useQueries({ queries: allViews.map((v) => ({ queryKey: ['records', object, 'count', v.id, v.id === 'viewed' ? seenIds.length : 0, v.config.filters ?? [], v.config.match ?? 'and', v.config.within ?? [], ...(v.always ? [v.always] : []), ...(fixedFilters?.length ? [fixedFilters] : [])], queryFn: () => listRecords(object, fixedFilters?.length ? { filters: [...fixedFilters, ...(v.id === 'viewed' ? [{ field: 'id', op: 'in' as const, value: seenIds.length ? seenIds : [NONE] }] : [])], match: 'and', within: [{ filters: v.config.filters ?? [], match: v.config.match ?? 'and', within: v.config.within }, ...(v.always ?? [])].filter((x) => x.filters?.length || x.within?.length), pageSize: 1, current: false } : { filters: v.id === 'linked' && linked ? [{ field: 'id', op: 'in' as const, value: linked.ids }] : v.id === 'viewed' ? [{ field: 'id', op: 'in' as const, value: seenIds }] : v.config.filters ?? [], match: v.config.match ?? 'and', within: v.always ? [...(v.config.within ?? []), ...v.always] : v.config.within, pageSize: 1, current: !fixedFilters?.length && v.id !== 'linked' && v.id !== 'viewed' }).then((r) => r.total), enabled: urlState && v.always !== null && !v.id.startsWith(STATE_VIEW), staleTime: 60_000 })) });
  // How many stand in each state is one question for all of them.
  const stateField = look?.plain ? stateFieldOf(def) : undefined; const inState = useAggregate(object, { filters: [], groupBy: stateField ? [stateField] : [], current: true }, Boolean(stateField)); const countOf = (v: AnyView | undefined, i: number) => (v?.id.startsWith(STATE_VIEW) ? inState.data && (inState.data.rows.find((r) => r.groups[0] === v.id.slice(STATE_VIEW.length))?.value ?? 0) : counts[i]?.data); const faced = look?.plain ? withStates(look, allViews, (id) => countOf(allViews.find((v) => v.id === id), -1) || undefined) : look;

  const dirty = JSON.stringify({ f: completeFilters, w: completeWithin, g: group, m: match, s: sort, c: columns, l: layout }) !== JSON.stringify({ f: activeView.config.filters ?? [], w: activeView.config.within ?? [], g: activeView.config.group ?? null, m: activeView.config.match ?? 'and', s: activeView.config.sort ?? [], c: activeView.config.columns ?? startColumns, l: layoutOf(activeView.config.layout) });
  const currentConfig = (): ViewConfig => ({ ...(saved && viewDialog === null ? { ...(saved.config.forEveryone ? { forEveryone: true } : {}), ...(saved.config.forRoles?.length ? { forRoles: saved.config.forRoles } : {}) } : {}), filters: completeFilters, match, ...(completeWithin.length ? { within: completeWithin } : {}), sort, columns, layout, pageSize, ...(group ? { group } : {}), ...(layout === 'board' ? { boardField } : {}) });

  // When the first column is not the record's name (a member number, say), phone cards add the name as their title.
  const cardTitled = Boolean(!untitled && !NAMES.some((p) => p.every((k) => columns.includes(k))) && columns[0] && def.nameField !== columns[0] && columns[0] !== 'member_id');
  // Records that belong to a member (notes, episodes, authorizations…) are titled with the member's name; others with their own name.
  // A record named by its number alone has no second title.
  const cardTitle = (record: RecordRow) => { const title = record._labels?.member_id || record._name; return title === String(record[columns[0]!] ?? '') ? null : title; };
  // A person is one column, the name in bold with the record's number under it, not three.
  const pair = NAMES.find((p) => p.every((k) => columns.includes(k)));
  // Inside a record, the column that would name that record on every row says nothing.
  // A list that is one tab of a page is a whole list; only one inside a record is short.
  const inRecord = Boolean(embedded && fixedFilters?.length);
  // A record that is known by its number alone is known by its member: the name leads, with the number under it.
  const byMember = Boolean(look?.plain && look.who);
  const same = embedded ? (fixedFilters ?? []).filter((f) => f.op === 'eq').map((f) => f.field) : [];
  const shown = (byMember ? ['member_id', ...columns.filter((k) => k !== 'member_id' && k !== 'number')] : pair ? [pair[0], ...columns.filter((k) => ![...pair, 'number'].includes(k))] : !wide && onPhone && columns.join() === (activeView.config.columns ?? startColumns).join() ? onPhone : columns).filter((k) => !same.includes(k) && !without?.includes(k));
  const [privacy, setPrivacy] = usePrivacy(); const hideNames = privacy && object === 'member'; const [shownRows, setShownRows] = useState<Set<string>>(new Set());
  const masked = (id: string) => hideNames && !shownRows.has(id);
  // Columns this person pinned follow the first one and stay in sight.
  const pinned = wide ? (pins[place] ?? []).filter((k) => shown.includes(k) && k !== shown[0]) : []; const inSight = pinned.length ? [shown[0]!, ...pinned, ...shown.slice(1).filter((k) => !pinned.includes(k))] : shown;
  // A list of people shows each person's initials before the name (ui/Face.tsx): given name first, so the letters are the same wherever the person appears.
  const faceOf = (record: RecordRow) => [...pair!].reverse().map((k) => record[k]).filter(Boolean).join(' ') || String(record._name ?? '');
  // One column of a list carries the mark of how a row stands: the stage when the list has one, else the status. The others say it in words.
  const marked = columns.find((k) => /stage/.test(k)) ?? columns.find((k) => STANDS.test(k));
  const nameOf = (record: RecordRow) => (masked(record.id) && initials(record.first_name, record.last_name)) || pair?.map((k) => record[k]).filter(Boolean).join(', ') || record._labels?.member_id || record._name || 'Open';
  const origin = useOrigin<RecordRow>(inRecord ? null : originGroup(object), (r) => r._name).map(({ filters: _f, onFilter: _o, ...c }) => ({ ...c, onCell: () => ({ 'data-label': c.title }) as unknown as React.TdHTMLAttributes<HTMLTableCellElement> }));
  const own = look && !look.plain ? undefined : listColumnFor(object); const useOwn = look?.useOwn ?? noOwn; const ownOf = useOwn(useMemo(() => data?.records ?? [], [data])) as Record<string, ((r: RecordRow) => ReactNode) | null | undefined>; const [offColumns = {}, setOffColumns] = usePreference<Record<string, string[]>>('list_own_off'); const useValues = own?.useValues ?? noValues; const values = useValues(useMemo(() => (data?.records ?? []).map((r) => r.id), [data]));
  const total = data?.total ?? 0; const [massOpen, setMassOpen] = useState(false); const [away, setAway] = useState<string[]>([]); const canEdit = can(`${object}.edit`) && !def.addOnly; const undo = useUndo(); const [aside, setAside] = usePreference<boolean>('list_preview'); const [picked, setPicked] = useState<string | null>(null); const roomy = wide && !embedded; const beside = Boolean(aside) && roomy && layout === 'table';
  const canDelete = can(`${object}.delete`) && !def.addOnly && !def.neverDeleted;
  const inCell = canEdit && wide ? editableFields(def, false) : new Map<string, FieldDef>();
  /** A value, changed in its cell. The stage is moved on the board or the record, which ask for what the stage needs. */
  const cellOf = (field: FieldDef, record: RecordRow) => {
    if (masked(record.id) && PRIVATE.test(field.key) && record[field.key]) return <span className="ss-quiet">Hidden</span>;
    const value = <FieldValue field={field} record={record} compact plain={STANDS.test(field.key) && field.key !== marked} />; if (!inCell.has(field.key) || field.key === def.stageField || record._masked?.includes(field.key) || ['textarea', 'richtext', 'json'].includes(field.type)) return value;
    const at = `${record.id}:${field.key}`;
    const shownValue = <span className="rd-value">{value}<button type="button" className="rd-pencil" aria-label={`Edit ${field.label} of ${record._name || def.label.toLowerCase()}`} onClick={() => (field.key === 'owner_id' ? setOwned(record) : setCell(at))}><Icon name="edit" /></button></span>;
    // The choice opens over its cell: the row and the columns stay where they are.
    return cell === at ? <Popover open trigger="click" placement="bottomLeft" onOpenChange={(open) => { if (!open) setCell(null); }} content={<div className="ls-cell-edit"><FieldEditor def={def} field={field} record={record} onClose={() => setCell(null)} /></div>}>{shownValue}</Popover> : shownValue;
  };
  const tableColumns: ColumnsType<RecordRow> = inSight.map((key, index) => {
    const field = fieldOf(def, key);
    if (!field) return null;
    const sorted = sort.find((s) => s.field === key);
    if (pair && index === 0) return {
      key, title: def.label, sorter: { multiple: 1 }, sortOrder: sorted ? (sorted.dir === 'asc' ? 'ascend' : 'descend') : null, width: wide ? 220 : undefined, fixed: wide ? 'left' : undefined,
      onCell: () => ({ 'data-label': def.label, className: 'ss-cell-primary' }) as unknown as React.TdHTMLAttributes<HTMLTableCellElement>,
      render: (_: unknown, record: RecordRow) => <span className="ls-who"><Face name={faceOf(record)} /><span className="ls-name"><Link to={recordPath(object, record.id)} className="ss-row-link">{nameOf(record)}</Link>{Boolean(record.safety_hold) && <Icon name="harm" on className="ls-harm" label="Safety hold" />}{columns.includes('number') && record.number ? <small>{String(record.number)}</small> : null}{masked(record.id) && <button type="button" className="ss-row-reveal" onClick={(e) => { e.stopPropagation(); setShownRows((all) => new Set(all).add(record.id)); }}>Show</button>}</span></span>,
    };
    return {
      key,
      dataIndex: key,
      // "Next follow-up" breaks between its words, not inside one.
      title: field.label.replace(/-/g, '\u2011'),
      sorter: !field.sealed && field.type !== 'json' && field.type !== 'multipicklist' && field.type !== 'tags' ? { multiple: index + 1 } : undefined,
      sortOrder: sorted ? (sorted.dir === 'asc' ? 'ascend' : 'descend') : null,
      align: ['number', 'currency', 'percent'].includes(field.type) ? 'right' : undefined,
      ellipsis: field.key !== 'directions' && ['text', 'textarea', 'richtext'].includes(field.type),
      width: index === 0 && wide ? 220 : undefined,
      fixed: (index === 0 || pinned.includes(key)) && wide ? 'left' : undefined,
      // The column name rides on each cell so phones can show every row as a labelled card.
      onCell: (record: RecordRow) => ({ 'data-label': field.label, className: index === 0 ? (cardTitled && cardTitle(record) ? 'ss-cell-primary ss-has-card-title' : 'ss-cell-primary') : cardTitled && key === 'member_id' && cardTitle(record) === record._labels?.member_id ? 'ss-keep ss-card-repeat' : field.type === 'lookup' || field.type === 'text' ? 'ls-text' : key === 'member_id' ? 'ss-keep' : undefined }) as unknown as React.TdHTMLAttributes<HTMLTableCellElement>,
      render: (_: unknown, record: RecordRow) =>
        index === 0 && field.type !== 'lookup'
          ? <>
              {/* On phones each row is a card titled with the record's name (a person's name, not their number). */}
              {cardTitled && cardTitle(record) ? <span className="ss-card-title" aria-hidden="true">{cardTitle(record)}</span> : null}
              <Link to={recordPath(object, record.id)} className="ss-row-link">{record[key] === null || record[key] === undefined || record[key] === '' ? (record._name || 'Open') : <FieldValue field={field} record={record} compact />}</Link>
            </>
          : cellOf(field, record),
    };
  }).filter(Boolean) as ColumnsType<RecordRow>;

  if (look) {
    // Who or what the row is about, then what to do next, then what the person chose, with the look's other columns after the stage.
    const about = (record: RecordRow) => { const w = look.who?.(record); const name = w ? w.name : nameOf(pair ? record : { ...record, _name: record._name }); return { name: w && privacy ? initialsOf(w.name) : name, plain: w?.name ?? (pair ? faceOf(record) : String(record._name ?? '')), note: w ? w.note : record.number ? String(record.number) : undefined, to: look.opens?.(record) ?? recordPath(object, record.id) }; };
    const drawn = (key: string, record: RecordRow) => ownOf[key]?.(record) ?? null; const first = tableColumns[0]; const person = Boolean(look.who || pair);
    // A phone row of a plain list: how the record stands at the right of its name, under it the first two things its columns say.
    const underPlain = (record: RecordRow) => { const rest = inSight.slice(1).filter((k) => k !== marked && !pair?.includes(k) && record[k] !== null && record[k] !== undefined && record[k] !== '').flatMap((k) => fieldOf(def, k) ?? []).filter((f) => !['json', 'textarea', 'richtext'].includes(f.type)).slice(0, 2); const at = marked ? fieldOf(def, marked) : undefined;
      return <>{at && <span className="lk-stage"><FieldValue field={at} record={record} compact /></span>}{rest.length > 0 && <span className="lk-facts">{rest.map((f) => <span key={f.key}>{['date', 'datetime', 'number', 'currency', 'percent', 'boolean'].includes(f.type) && <>{f.label} </>}<FieldValue field={f} record={record} compact plain /></span>)}</span>}</>; };
    if (first && (pair || look.who || !wide)) tableColumns[0] = { ...first, title: look.who || pair ? object === 'member' || look.who ? 'Member' : def.label : first.title, width: wide ? 240 : undefined, render: (_: unknown, record: RecordRow) => { const w = about(record); return (
      <span className={person ? 'lk-who' : 'lk-who is-bare'}>{person && <Face name={w.plain} />}<span className="lk-words"><span className="lk-name"><Link to={w.to} className="ss-row-link">{w.name}</Link>{Boolean(record.safety_hold) && <Icon name="harm" on className="ls-harm" label="Safety hold" />}{masked(record.id) && <button type="button" className="ss-row-reveal" onClick={(e) => { e.stopPropagation(); setShownRows((all) => new Set(all).add(record.id)); }}>Show</button>}</span>{w.note && <small>{w.note}</small>}{!wide && (look.plain ? underPlain(record) : look.under(record, (key) => drawn(key, record)))}</span></span>); } };
    const off = offColumns[object] ?? []; const col = (c: LookColumn) => ({ key: `__${c.key}`, title: c.title, className: c.wide ? 'ls-wide' : 'lk-own', onCell: () => ({ 'data-label': c.title, className: c.wide ? 'ls-wide' : 'lk-own' }) as unknown as React.TdHTMLAttributes<HTMLTableCellElement>, render: (_: unknown, record: RecordRow) => drawn(c.key, record) });
    const there = look.own.filter((c) => ownOf[c.key]); const stage = tableColumns.findIndex((c, i) => i > 0 && /stage/.test(String(c.key)));
    // On a phone the row says them under the name.
    if (wide) { tableColumns.splice(stage > 0 ? stage + 1 : 1, 0, ...there.filter((c) => !c.wide && !off.includes(c.key)).map(col)); tableColumns.splice(1, 0, ...there.filter((c) => c.wide).map(col)); }
  }
  if (own && values && !inRecord && (!own.optional || data?.records.some((r) => values(r.id)))) tableColumns.splice(own.last && wide ? tableColumns.length : 1, 0, { key: '__own', title: own.title, className: own.wide ? 'ls-wide' : 'ls-own', onCell: () => ({ 'data-label': own.title, className: own.wide ? 'ls-wide' : 'ls-own' }) as unknown as React.TdHTMLAttributes<HTMLTableCellElement>, render: (_: unknown, record: RecordRow) => values(record.id) ?? (own.optional && wide ? '—' : null) });

  if (!inRecord) tableColumns.push(...origin as ColumnsType<RecordRow>);
  tableColumns.push({
    key: '__actions', title: <span className="ss-sr-only">Actions</span>, width: look?.acts ? (wide ? 132 : undefined) : look?.plain && !wide ? undefined : 48, fixed: wide ? 'right' : undefined,
    onCell: () => ({ className: 'ss-cell-actions' }),
    render: (_: unknown, record: RecordRow) => { const dots = (
      <Dropdown
        trigger={['click']}
        menu={{
          items: [
            { key: 'open', label: look?.opens ? 'All fields and files' : 'Open', onClick: () => navigate(recordPath(object, record.id)) }, { key: 'tab', label: 'Open in new tab', onClick: () => { window.open(address(recordPath(object, record.id)), '_blank', 'noopener'); } },
            ...(look?.menu?.(record, can) ?? []).flatMap((x) => (x ? [{ key: x.key, label: x.label, icon: x.icon, onClick: () => navigate(x.to) }] : [])),
            ...(roomy ? [{ key: 'preview', label: 'Preview', icon: <Icon name="view" />, onClick: () => { setAside(true); setPicked(record.id); } }] : []),
            ...(canEdit ? [{ key: 'edit', label: 'Edit', icon: <Icon name="edit" />, onClick: () => { setEditing(record); setFormOpen(true); } }] : []),
            ...(canDelete ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete', danger: true, icon: <Icon name="trash" />, onClick: () => confirmDelete(record) }] : []),
          ],
        }}
      >
        <Button type="text" size="small" aria-label={`Actions for ${look?.who?.(record).name ?? record._name ?? 'record'}`} icon={<Icon name="more" />} onClick={(e) => e.stopPropagation()} />
      </Dropdown>
    ); return look?.acts ? <span className="lk-acts">{look.acts(record)}{dots}</span> : dots; },
  });

  const onTableChange = (pagination: TablePaginationConfig, _filters: unknown, sorter: SorterResult<RecordRow> | SorterResult<RecordRow>[]) => {
    const sorters = (Array.isArray(sorter) ? sorter : [sorter]).filter((s) => s.order && s.columnKey);
    setSort(sorters.map((s) => ({ field: String(s.columnKey), dir: s.order === 'ascend' ? 'asc' : 'desc' })));
    setPage(pagination.current ?? 1);
    if (pagination.pageSize && pagination.pageSize !== pageSize) { setPageSize(pagination.pageSize); setPage(1); }
  };
  const groupField = byGroup ? fieldOf(def, byGroup)! : null; const sums = layout === 'table' && !inRecord ? summed(shown.map((k) => fieldOf(def, k))) : [];
  const totals = useAggregate(object, { ...scope, groupBy: byGroup ? [byGroup] : [], sums: sums.map((f) => f.key), ...(byGroup ? { inOrder: order[0]!.dir } : {}) }, Boolean(byGroup || sums.length));
  const groupName = (v: string) => (v === '' ? (groupField!.type === 'user' || groupField!.type === 'lookup' ? `No ${groupField!.label.toLowerCase()}` : 'Not recorded') : groupField!.type === 'picklist' ? option(groupField!.picklist, v)?.label ?? v : groupField!.type === 'boolean' ? (v === 'true' ? 'Yes' : 'No') : totals.data?.labels[v] ?? 'Not available');
  const marks = byGroup && totals.data ? groupMarks(totals.data.rows.map((r) => ({ key: r.groups[0] ?? '', count: r.value, sums: r.sums })), shut, (page - 1) * pageSize, data?.records.length ?? 0) : null;
  const flip = (key: string) => { setShut(shut.includes(key) ? shut.filter((k) => k !== key) : [...shut, key]); setPage(1); };
  const heading = (keys: number[] | undefined) => keys?.map((i) => { const g = marks!.groups[i]!; return { key: g.key, name: groupName(g.key), count: g.count, shut: shut.includes(g.key), sums: sums.flatMap((f) => (g.sums?.[f.key] ? [{ field: f, value: g.sums[f.key]! }] : [])), flip: () => flip(g.key) }; });
  const all = totals.data?.rows ?? []; const whole = sums.map((f) => ({ field: f, value: all.reduce((n, r) => n + (r.sums?.[f.key] ?? 0), 0) }));

  function confirmDelete(record: RecordRow) {
    const name = record._name || `This ${def.label.toLowerCase()}`;
    modal.confirm({
      title: record._name ? `Delete ${def.label.toLowerCase()} ${record._name}?` : `Delete this ${def.label.toLowerCase()}?`, content: 'It leaves every list and report. An administrator can restore it.', okText: 'Delete', okButtonProps: { danger: true },
      onOk: async () => { try { await api(`/api/o/${object}/${record.id}`, { method: 'DELETE' }); undo(`${name} deleted.`, () => restore(object, record.id), `${name} restored`); setSelected((s) => s.filter((id) => id !== record.id)); if (picked === record.id) setPicked(null); invalidate(object); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not delete.'); } },
    });
  }

  const chooseAll = async () => {
    setChoosing(true); try { const r = await api<{ ids: string[]; names: string[] }>(`/api/o/${object}/ids`, { json: { ...scope, sort: order } }); setSelected(r.ids); setEveryone(r.names); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not select the records.'); } finally { setChoosing(false); }
  };

  const saveView = async () => {
    try { await api(`/api/views/${activeView.id}`, { method: 'PATCH', json: { config: currentConfig() } }); message.success('View saved'); await client.invalidateQueries({ queryKey: ['views', object] }); }
    catch (e) { message.error(e instanceof Error ? e.message : 'Could not save view.'); }
  };

  const setForEveryone = async (on: boolean) => {
    const { forEveryone: _was, ...config } = (activeView as SavedView).config;
    try { await api(`/api/views/${activeView.id}`, { method: 'PATCH', json: { config: on ? { ...config, forEveryone: true } : config } }); message.success(on ? 'Everyone now starts with this view' : 'No longer everyone’s default'); await client.invalidateQueries({ queryKey: ['views', object] }); }
    catch (e) { message.error(e instanceof Error ? e.message : 'Could not save view.'); }
  };
  const setFirst = (id: string) => { const { [object]: _was, ...others } = firstViews; setFirstViews(id === usual ? others : { ...others, [object]: id }); };
  const deleteView = () => modal.confirm({
    title: `Delete view "${activeView.name}"?`, okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => { await api(`/api/views/${activeView.id}`, { method: 'DELETE' }); setViewId('all'); if (firstViews[object] === activeView.id) setFirst(usual); await client.invalidateQueries({ queryKey: ['views', object] }); },
  });

  // The same rows and columns as the export, as a printed list with who printed it and when at the foot of each page.
  const printList = async () => { try { await printFile(`/api/o/${object}/export`, { ...scope, sort: order, columns, format: 'pdf', print: true }); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not print.'); } };
  const exportFile = async (format: 'csv' | 'xlsx' | 'pdf') => {
    try {
      await download(`/api/o/${object}/export`, { ...scope, sort: order, columns, format });
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not export.'); }
  };

  const isStandard = 'standard' in activeView && activeView.standard; const saved = isStandard ? null : (activeView as SavedView); const mayChange = Boolean(saved && (saved.mine || (saved.shared && sharesWithAll(can, def))));

  const inError = useEnteredInError(object);
  const items = [
    { key: 'reload', icon: <Icon name="refresh" />, label: 'Refresh', onClick: () => void refetch() },
    ...(look ? inError.items : []),
    ...(object === 'member' && !embedded ? [{ key: 'privacy', icon: <EyeInvisibleOutlined />, label: privacy ? 'Show names' : 'Show initials only', onClick: () => setPrivacy(!privacy) }] : []),
    ...(can(`data.export&${object}.export`) ? [{ key: 'export', icon: <Icon name="download" />, label: 'Export CSV', onClick: () => void exportFile('csv') }, { key: 'exportx', icon: <Icon name="download" />, label: 'Export Excel', onClick: () => void exportFile('xlsx') }, { key: 'exportp', icon: <Icon name="download" />, label: 'Export PDF', onClick: () => void exportFile('pdf') }, { key: 'print', icon: <Icon name="print" />, label: 'Print list', onClick: () => void printList() }] : []),
            ...(can('data.import') && can(`${object}.import`) && can(`${object}.create`) && def.imports !== 'no' && !def.kept && !embedded ? [{ key: 'import', icon: <Icon name="upload" />, label: 'Import', onClick: () => setImportOpen(true) }, { key: 'imports', icon: <Icon name="history" />, label: 'Import history', onClick: () => navigate(`/imports?type=${object}`) }, ...(def.imports === 'change' && can('data.bulk_edit') && canEdit && total > 0 ? [{ key: 'mass', icon: <Icon name="edit" />, label: `Update ${total.toLocaleString('en-US')} ${(total === 1 ? def.label : def.plural).toLowerCase()}`, onClick: () => setMassOpen(true) }] : [])] : []),
            ...(can('data.bulk_edit') && !embedded ? [{ key: 'bulk', icon: <Icon name="history" />, label: 'Bulk changes', onClick: () => navigate('/bulk-changes') }] : []),
            ...(urlState && viewId !== 'linked' ? [{ type: 'divider' as const }, activeView.id === firstView ? (firstView !== usual ? { key: 'unpin', icon: <Icon name="pin" />, label: 'Remove as default view', onClick: () => setFirst(usual) } : null) : { key: 'pin', icon: <Icon name="pin" />, label: 'Set as default view', onClick: () => setFirst(activeView.id) }, ...(saved?.shared && can('setup.customize') ? [{ key: 'everyone', icon: <Icon name="pin" />, label: saved.config.forEveryone ? 'Remove as everyone’s default' : 'Make everyone’s default', onClick: () => void setForEveryone(!saved.config.forEveryone) }] : []), ...(viewId !== 'viewed' && activeView.always === undefined ? [{ key: 'copyview', icon: <Icon name="copy" />, label: 'Copy view', onClick: () => setViewDialog('copy') }] : []), ...(mayChange ? [{ key: 'editview', icon: <Icon name="edit" />, label: 'Edit view', onClick: () => setViewDialog('edit') }, { key: 'delview', icon: <Icon name="trash" />, danger: true, label: 'Delete view', disabled: Boolean(saved?.config.locked), onClick: deleteView }] : [])] : []),
            ...(can('setup.customize') && !embedded ? [{ type: 'divider' as const }, { key: 'customize', icon: <Icon name="settings" />, label: `Customize ${itemsOf(def)}`, onClick: () => navigate(`/setup/objects/${object}`) }] : []),
  ];
  // A list that is a tab of its own page keeps its actions; a list inside one record does not.
  const [finding, setFinding] = useState(false); const inBar = Boolean(useContext(ActsSlot).el); const star = useContext(TitleMark); const nameSlot = useContext(NameSlot);
  const inName = Boolean(nameSlot) && !embedded;
  const mayKeep = mayChange && !saved?.config.locked; const canKeep = urlState && viewId !== 'viewed' && viewId !== 'linked' && activeView.always === undefined;
  // Without the row of views, a phone keeps the list as it stands from the dots.
  const keeps = inName && look && canKeep ? [...(dirty && mayKeep ? [{ key: 'save', icon: <Icon name="save" />, label: 'Save view', onClick: () => void saveView() }] : []), { key: 'keep', icon: <Icon name="save" />, label: 'Save this list as a view', onClick: () => setViewDialog('new') }, { type: 'divider' as const }] : [];
  const plain = Boolean(inRecord && !q && !searchText && !filterCount && !filterOpen);
  // A list inside a page has one short row on a phone: its search, Filter, the dots and the plus. Sorting and the way to the whole list stand under the dots; a sorting that was chosen shows its sign beside the search.
  const small = phone && embedded; const listTo = embedded && !def.route ? `/o/${object}?${(fixedFilters ?? []).filter((f) => f.op === 'eq').map((f) => `f=${f.field}:${String(f.value)}`).join('&')}` : null; const bar = useRef<HTMLDivElement>(null);
  const tucked = small && !(plain && total <= pageSize) ? [{ key: 'sort', icon: <Icon name="sort" />, label: 'Sort', onClick: () => bar.current?.querySelector<HTMLElement>('.ls-sort-slot button')?.click() }, ...(listTo ? [{ key: 'all', icon: <Icon name="list" />, label: 'View all', onClick: () => navigate(listTo) }] : []), { type: 'divider' as const }] : [];
  const more = <MoreActions items={[...tucked, ...keeps, ...items]} folded={<>{!noCreate && !def.kept && !(embedded && fixedFilters) ? listActionFor(object) : null}{!embedded && star ? <div className="ls-star">{star(title ?? def.plural)}<span>Favorite</span></div> : null}</>} />;
  const big = wide || Boolean(look && !inName);
  // Inside a record the solid button belongs to the record.
  // A type that only its own steps make (kept) offers the step that makes one, where the module registered it, in place of the form.
  const create = !noCreate && can(`${object}.create`) && (def.kept ? (embedded && fixedFilters ? null : listActionFor(object)) : <Button type={embedded ? 'default' : big ? 'primary' : 'text'} icon={<Icon name="plus" />} className={big ? undefined : embedded ? 'ls-new' : 'ls-plus'} aria-label={called?.add ?? (meetings ? 'Schedule meeting' : `New ${def.label.toLowerCase()}`)} onClick={() => { if (names?.goes) { navigate(names.goes); return; } setEditing(null); setFormOpen(true); }}>{(big || embedded) && (called?.add ?? (meetings ? 'Schedule meeting' : `New ${def.label.toLowerCase()}`))}</Button>);
  /** What an empty list offers. */
  const importItem = items.find((x) => x && 'key' in x && x.key === 'import') as { onClick: () => void } | undefined; const begin = create || (importItem && !inRecord) ? <span className="ls-first">{create}{importItem && !inRecord && !embedded && <Button icon={<Icon name="upload" />} onClick={importItem.onClick}>Import</Button>}</span> : undefined;
  const mayChoose = useMayChoose(def); const rowSize = rowSizes[place] ?? (embedded ? 'small' : 'middle');
  // A list that never had a record: no view holds one, and nothing is searched or filtered. Then there is nothing to search, sort or switch between.
  const never = urlState && Boolean(data) && !error && total === 0 && !q && !searchText && !filterCount && !filterOpen && viewId === firstView && allViews.every((v, i) => countOf(v, i) === 0);
  // A person who sees only their own, or their team's, is told so: an empty list is not an empty agency (R-274).
  const ownOnly = def.fields.some((f) => f.key === 'owner_id') ? (meta.role.record_access === 'own' ? 'of yours' : meta.role.record_access === 'team' ? 'of your team' : '') : '';
  // A look's list (people) says it too, though a person has a care manager and no owner.
  const scoped = meta.role.record_access !== 'all';
  const few = plain && total <= pageSize; const none = never || ((plain || (embedded && !q && !searchText && !filterCount && !filterOpen)) && Boolean(data) && total === 0 && !error);
  // The last record of the last page is gone: the page before it is shown.
  useEffect(() => { if (data && !isFetching && total > 0 && !data.records.length && page > 1) setPage(Math.max(1, Math.ceil(total / pageSize))); }, [data, isFetching, total, page, pageSize]);

  /* The views of a list (Attio's and Linear's view switcher): one control that names the view and its count. A page has one row of tabs, and that is its place's. */
  const view = urlState && !never ? (
    <Dropdown trigger={['click']} menu={{ selectable: true, selectedKeys: [activeView.id], onClick: ({ key }) => { setAsked([]); setViewId(key); setPage(1); }, items: allViews.map((v, i) => ({ key: v.id, label: <span className="ls-view-line"><span>{v.name}</span>{counts[i]?.data !== undefined && <small>{formatNumber(counts[i].data)}</small>}</span> })) }}>
          <button type="button" className={activeView.name.length > 18 ? 'ls-view is-long' : 'ls-view'} aria-label={`View: ${activeView.name}`}><b>{activeView.name}</b>{counts[allViews.findIndex((v) => v.id === activeView.id)]?.data !== undefined && <small>{formatNumber(counts[allViews.findIndex((v) => v.id === activeView.id)]!.data)}</small>}<Icon name="down" size={12} /></button>
        </Dropdown>
  ) : null;
  const clear = () => { setSearchText(''); setQ(''); setFilters(look ? activeView.config.filters ?? [] : []); setWithin(look ? activeView.config.within ?? [] : []); };
  const put = (f: Filter[]) => { setFilters(f); setPage(1); }; const added = look ? besides(filters, activeView) : filters;
  /** What the word Filter counts: in a look, what was set beside the chosen view. */
  const shownCount = look ? countFilters(besides(completeFilters, activeView), completeWithin) : filterCount; const [pickingColumns, setPickingColumns] = useState(false);
  const layoutPick = def.stageField && !embedded && (
        <Segmented value={layout} onChange={(value) => setLayout(value as 'table' | 'board')} options={[{ value: 'table', label: 'Table' }, { value: 'board', label: 'Board' }]} aria-label="Layout" />
      );
  /** The filters that have a line of their own in the panel are not said again under it. */
  const others = look && match === 'and' ? filters.filter((f) => !picks.some((p) => p.field === f.field && p.op === f.op)) : filters;
  const filterDrop = (
      <Drop
        end={Boolean(look)} done={total > 0 ? `Show ${formatNumber(total)} ${total === 1 ? def.label.toLowerCase() : called?.items ?? itemsOf(def)}` : undefined} open={filterOpen} onOpen={setFilterOpen}
        title={<span className="fl-title">Filter{shownCount > 0 && <Button type="link" size="small" onClick={clear}>Clear all</Button>}</span>}
        content={(
          <div className="fl-panel">
            {look && <LookPicks plain={!wide} picks={match === 'and' ? picks : []} filters={filters} onChange={put} first={listSwitchFor(object)} last={!wide && layoutPick ? layoutPick : undefined} />}
            <FilterBuilder inPanel lines={inName} start={!look} object={object} filters={others} match={match} within={within} onChange={(f, m, w) => { setFilters([...filters.filter((x) => !others.includes(x)), ...f]); setMatch(m); setWithin(w); setPage(1); }} />
            {look && wide && <Button type="text" className="fl-columns" icon={<Icon name="columns" />} onClick={() => { setFilterOpen(false); setPickingColumns(true); }}>Columns</Button>}
          </div>
        )}
      >
        <Button type={embedded ? 'default' : 'text'} icon={<Icon name="filter" />} className={shownCount ? 'ls-on' : undefined} aria-label="Filter"><span className="ls-word">Filter</span>{shownCount > 0 && <b>{shownCount}</b>}</Button>
      </Drop>
  );
  const columnsDrop = (wide || layout === 'board') && <Drop end {...(look && layout === 'table' ? { open: pickingColumns, onOpen: setPickingColumns } : {})} title={layout === 'board' ? 'Card fields' : 'Columns'} content={<>{roomy && layout === 'table' && <label className="ls-switch">Preview panel<Switch size="small" checked={beside} onChange={(on) => setAside(on)} /></label>}<ColumnChooser away={away} always={own && values && !inRecord ? own.title : look?.own.find((c) => c.wide && ownOf[c.key])?.title} def={def} columns={columns} extra={look ? { all: look.own.filter((c) => !c.wide && ownOf[c.key]), off: offColumns[object] ?? [], set: (off) => setOffColumns({ ...offColumns, [object]: off }) } : undefined} pinned={wide && layout === 'table' ? { of: pinned, first: shown[0]!, set: (next) => setPins({ ...pins, [place]: next }) } : undefined} rows={layout === 'table' && wide ? { size: rowSize, set: (size) => setRowSizes({ ...rowSizes, [place]: size }) } : undefined} group={group} onGroup={inRecord || layout === 'board' ? undefined : (g) => { setGroup(g); setPage(1); }} onReset={() => { if (look) setOffColumns({ ...offColumns, [object]: [] }); chooseColumns(startColumns); changeWidths({}); }} onChange={chooseColumns} /></>}>
        {/* In a look the filter panel leads here: the panel opens where the bar ends. */}
        {look && layout === 'table' ? <span className="lk-here" aria-hidden /> : <Button type="text" icon={<Icon name="columns" />} aria-label={layout === 'board' ? 'Card fields' : 'Choose columns'} title="Choose columns" />}
      </Drop>;
  const toolbar = none ? null : (
    <div ref={bar} className="ss-list-toolbar">
      {!inName && view}
      {/* A handful of rows needs no search. */}
      {!few && <>{!finding && !searchText && !embedded && !inName ? <Button type="text" className="ls-find" icon={<Icon name="search" />} aria-label={`Search ${def.plural}`} title={`Search ${itemsOf(def)}`} onClick={() => setFinding(true)} /> : <Input variant={inName ? 'borderless' : undefined} className={inName ? 'ss-list-search ls-quiet' : 'ss-list-search'} onFocus={() => { if (inName) setFinding(true); }} autoFocus={finding && !inName} onBlur={() => { if (!searchText) setFinding(false); }} allowClear prefix={<Icon name="search" />} placeholder={small && itemsOf(def).length > 18 ? 'Search' : `Search ${itemsOf(def)}`} value={searchText} onChange={(e) => setSearchText(e.target.value)} aria-label={`Search ${def.plural}`} />}
      {filterDrop}
      <span className="ls-sort-slot" />
</>}
      <span className="ss-toolbar-spacer" />
      {layoutPick}
      {columnsDrop}
      {listTo && !few && !small && <Link to={listTo}><Button type="link">View all</Button></Link>}
      {(embedded || !inBar) && more}
      {(embedded || !inBar) && !inName && create}
    </div>
  );
  const set = none || embedded ? null : <div className="ls-set">
      {/* On a phone the list's own search is the only magnifier; it leads on to the search over everything. */}
      {inName && (finding || searchText) && <Button type="link" className="ls-all" onMouseDown={(e) => e.preventDefault()} onClick={() => navigate('/search', { state: { q: searchText } })}>{searchText ? `Search everywhere for “${searchText}”` : 'Search everywhere'}</Button>}
      {!inRecord && wide && !few && filters.length > 0 && <QuickFilters def={def} filters={filters} match={match} onChange={(f) => { setFilters(f); setPage(1); }} />}
      {dirty && urlState && viewId !== 'viewed' && (
        <Space.Compact>
          {mayChange && !saved?.config.locked && <Button data-saves icon={<Icon name="save" />} onClick={() => void saveView()}>Save view</Button>}
          <Button icon={mayChange && !saved?.config.locked ? undefined : <Icon name="save" />} onClick={() => setViewDialog('new')}>{mayChange && !saved?.config.locked ? 'Save as new view' : 'Save as view'}</Button>
        </Space.Compact>
      )}
    </div>;

  /** The list as a page of cards: one row of views, then one card that begins with its search and one word for everything that narrows it (Attio's and Linear's lists, looked at on Mobbin). */
  const lookBars = look && !none && !inName && (
    <>
      <LookChips look={faced!} views={allViews} counts={allViews.map(countOf)} now={activeView.id} onPick={(key) => { setAsked([]); setViewId(key); setPage(1); }} onKeep={canKeep ? () => setViewDialog('new') : undefined} end={dirty && canKeep ? <>{mayKeep && <Button type="text" data-saves icon={<Icon name="save" />} onClick={() => void saveView()}>Save view</Button>}<Button type="text" icon={mayKeep ? undefined : <Icon name="save" />} onClick={() => setViewDialog('new')}>{mayKeep ? 'Save as new view' : 'Save view'}</Button></> : undefined} />
    </>
  );
  const lookSearch = look && !none && (
    <>
      <div className="ss-list-toolbar lk-bar">
        <Input className="lk-search" allowClear prefix={<Icon name="search" />} placeholder={wide ? look.search : (called?.items ?? itemsOf(def)).length > 14 ? 'Search' : `Search ${called?.items ?? itemsOf(def)}`} value={searchText} onChange={(e) => setSearchText(e.target.value)} aria-label={`Search ${called?.items ?? def.plural}`} />
        {wide && layoutPick}
        {filterDrop}
        <span className="ls-sort-slot" />
        {columnsDrop}{inName && more}
      </div>
      {added.some(filterIsComplete) && match === 'and' && <div className="ls-set"><LookFilters def={def} filters={added.filter(filterIsComplete)} onOff={(f) => put(filters.filter((x) => x !== f))} />{shownCount > 1 && <Button type="link" onClick={clear}>Clear filters</Button>}</div>}
    </>
  );
  const nothing = look?.chips.find((c) => c.view === viewId)?.none;

  const rows = data?.records ?? []; const pageChosen = rows.length > 0 && rows.every((r) => selected.includes(r.id));
  const unseen = selected.filter((id) => !rows.some((r) => r.id === id)).length;
  const bulkBar = selected.length > 0 && (
    <Chosen def={def} ids={selected} names={everyone ?? rows.filter((r) => selected.includes(r.id)).slice(0, 5).map((r) => r._name || 'Untitled')} columns={columns} sort={sort} canEdit={canEdit} canDelete={canDelete} onIds={(ids) => { setSelected(ids); setEveryone(null); }}
      away={unseen && !everyone ? `${unseen === selected.length ? '' : `${formatNumber(unseen)} `}not on this page` : undefined}
      all={pageChosen && total > selected.length && total <= MOST_CHOSEN ? { total, busy: choosing, run: () => void chooseAll() } : undefined} />
  );

  const onCard = (table: ReactNode) => (look ? <Panel className={layout === 'board' ? 'lk-card is-board' : 'lk-card'}>{lookSearch}{table}</Panel> : table);
  const aroundTable = (table: ReactNode) => (beside ? <Split place={`list:${object}`} label="Preview" beside={look ? <Panel><Preview def={def} id={picked} onClose={() => setAside(false)} /></Panel> : <Preview def={def} id={picked} onClose={() => setAside(false)} />}>{table}</Split> : table);
  const body = (
    <>
      {look ? <TitleMark.Provider value={(name) => <>{star?.(name)}{!inName && look.help}</>}><Head title={title ?? names?.title ?? def.plural} actions={!inName && <>{more}{create}</>} /></TitleMark.Provider>
        : !embedded && <Head title={title ?? names?.title ?? def.plural} about={listSwitchFor(object) ?? undefined} actions={<><EnteredInError object={object} />{inBar && <>{more}{create}</>}</>} />}
      {inName && nameSlot && createPortal(<>{look ? look.help : view}{create}</>, nameSlot)}
      {/* On a phone the bar names the view, and the list begins right under its search. */}
      {inName && look && !never && <ViewSwitch label="View" views={(({ front, rest }) => [...front, ...rest])(frontViews(faced!, allViews, activeView.id)).map((v) => ({ key: v.id, name: v.label, count: countOf(allViews[v.count], v.count), late: v.late }))} value={activeView.id} onChange={(key) => { setAsked([]); setViewId(key); setPage(1); }} />}
      {look ? lookBars : <>{toolbar}{set}</>}
      {bulkBar}
      {aroundTable(onCard(activeView.retry ? (
        <Nothing title="This view could not load" action={<Button onClick={activeView.retry}>Try again</Button>} />
      ) : error ? (
        <Nothing title={error instanceof Error ? error.message : 'Could not load the list.'} action={<Button onClick={() => void refetch()}>Retry</Button>} />
      ) : none ? (
        <Nothing sign={empty?.sign} title={`No ${called?.items ?? itemsOf(def)}${ownOnly ? ` ${ownOnly}` : look && !look.plain && scoped ? ' in your care yet' : look ? ' yet' : ''}`} action={empty?.action ? empty.action : embedded && !fixedFilters ? <>{!noCreate && !def.kept ? listActionFor(object) : null}{create}</> : never ? (importItem ? <Button icon={<Icon name="upload" />} onClick={importItem.onClick}>Import</Button> : undefined) : create || undefined}>{empty ? empty.says : look && !embedded ? scoped && !look.plain ? 'You see only people in your own care. If someone is missing, an administrator can give you access.' : `Add the first with ${called?.add ?? `New ${def.label.toLowerCase()}`}${importItem ? ', or import a list' : ''}.` : null}</Nothing>
      ) : layout === 'board' && def.stageField ? (
        <BoardView def={def} params={params} fixed={fixedFilters} boardField={boardField || def.stageField} onBoardField={setBoardField} fields={columns.join() === startColumns.join() ? undefined : columns} />
      ) : (
        <DataTable<RecordRow>
          rowKey="id"
          size={rowSize} className={look ? 'lk-list' : undefined}
          loading={isLoading || waits || (isFetching && !data)}
          dataSource={viewId === 'viewed' && !sort.length && !byGroup ? [...rows].sort((a, b) => seenIds.indexOf(a.id) - seenIds.indexOf(b.id)) : rows}
          onAway={setAway} columns={tableColumns}
          // A card shows only its first values, so the date the list is narrowed by (or, for a list opened from a count, the record's own date) comes first.
          cards={[...completeFilters.map((f) => f.field), ...(viewId === 'linked' && def.dateField ? [def.dateField] : [])].flatMap((key) => { const field = fieldOf(def, key); return field && (field.type === 'date' || field.type === 'datetime') ? [field.label] : []; })}
          onChange={onTableChange}
          scroll={{ x: 'max-content' }}
          showSorterTooltip={false}
          widths={{ of: widths, onChange: changeWidths }}
          {...(marks ? { components: { body: { row: GroupedRow } }, onRow: (_: RecordRow, index?: number) => ({ 'data-before': heading(marks.at.get(index ?? 0)), 'data-after': index === rows.length - 1 ? heading(marks.at.get(rows.length)) : undefined }) as unknown as React.HTMLAttributes<HTMLElement> } : {})}
          footer={whole.some((x) => x.value) && total > 1 ? () => <SumLine sums={whole} count={total} plural={def.plural} /> : undefined}
          rowClassName={(record) => (beside && picked === record.id ? 'is-picked' : '')}
          rowSelection={embedded || !mayChoose ? undefined : { selectedRowKeys: selected, onChange: (keys) => { setSelected(keys as string[]); setEveryone(null); }, preserveSelectedRowKeys: true, getCheckboxProps: (record) => ({ 'aria-label': `Select ${look?.who?.(record).name || record._name || 'this record'}` }) as unknown as Record<string, unknown> }}
          pagination={{ current: page, pageSize, total: data?.total ?? 0, showSizeChanger: true, pageSizeOptions: [10, 25, 50, 100], showTotal: (total, range) => `${range[0]}–${range[1]} of ${formatNumber(total)}`, hideOnSinglePage: embedded || phone || (data?.total ?? 0) <= 10 }}
          opens={{ to: (record) => look?.opens?.(record) ?? recordPath(object, record.id), ...(beside ? { run: (record: RecordRow) => setPicked(record.id) } : {}) }}
          locale={{
            emptyText: marks && shut.length ? <table className="ls-folded"><tbody><GroupedRow data-before={heading(marks.at.get(0))} /></tbody></table> : (
              <Nothing
                title={q || (look ? added.length : filterCount) ? `No ${called?.items ?? itemsOf(def)} found` : nothing ? nothing : ownOnly ? `No ${called?.items ?? itemsOf(def)} ${ownOnly}` : `No ${called?.items ?? itemsOf(def)} yet`}
                action={q || (look ? added.length : filterCount) ? <Button onClick={clear}>Clear filters</Button> : empty?.action ?? (nothing ? undefined : begin)}
              >{!q && !filterCount && viewId === 'all' && !fixedFilters?.length ? empty?.says ?? def.description : undefined}</Nothing>
            ),
          }}
        />
      )))}
      {!embedded && listFootFor(object)}

      {look && inError.modal}
      {look?.create && <look.create open={formOpen && !editing} onClose={() => setFormOpen(false)} />}
      <RecordForm object={object} open={formOpen && !(look?.create && !editing)} record={editing} defaults={defaults} defaultLabels={defaultLabels} onClose={() => setFormOpen(false)} onSaved={(saved) => { if (!editing && (openCreated || !embedded)) navigate(recordPath(object, saved.id)); }} />
      {importOpen && <StartImport object={object} types={[{ key: object, plural: def.plural }]} onClose={() => setImportOpen(false)} />}
      {massOpen && <MassUpdate def={def} list={scope} total={total} narrowed={Boolean(q || filterCount || bound.length || activeView.always?.length)} onClose={() => setMassOpen(false)} />}
      {owned && <ChangeOwner def={def} record={owned} open onClose={() => setOwned(null)} />}
      {viewDialog && <ViewDialog object={object} view={viewDialog === 'edit' ? saved ?? undefined : undefined} name={viewDialog === 'copy' ? `${activeView.name} copy` : ''} config={currentConfig()} onClose={() => setViewDialog(null)} onSaved={(id) => { void client.invalidateQueries({ queryKey: ['views', object] }).then(() => setViewId(id)); }} />}
    </>
  );
  return embedded ? <div className="ss-list ss-list-embedded">{body}</div> : <Page cards={Boolean(look)} className={look ? 'ss-list lk' : 'ss-list ls-led'}>{body}</Page>;
}
