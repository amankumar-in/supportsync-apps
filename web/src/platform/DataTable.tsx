// Every table in the product. Follows Stripe's lists: a click anywhere on a row opens that row's record, and anything
// with an action of its own inside the row (checkbox, button, menu, link) keeps it.
//
//   <DataTable opens={{ to: (r) => paths.claim(r.id) }} … />      the row's record has a page
//   <DataTable opens={{ run: (r) => setOpen(r) }} … />            it opens in a panel or dialog on this screen
//   <DataTable opens={{ run, to }} … />                           a panel here, and a page for a new tab
//   <DataTable opens={null} … />                                  nothing to open: no pointer, no hover, not focusable
//
// `opens` is required so that no table is left undecided. `to` or `run` may answer null for a row that has nothing
// to open. Cmd, Ctrl or middle click opens a page in a new tab, Enter opens the focused row, and selecting text
// opens nothing. A table without rows has no heads: it is only its `emptyText`. Ant's own Table is not to be imported anywhere else (eslint.config.js).
import { useFar } from './more';
import type { TablePaginationConfig } from 'antd';
import { formatNumber } from '../lib/format';
import { offerChoosing } from '../ui/choosing';
import { w } from '../lib/own-words';
import { Dropdown, Button, Skeleton, Table, type TableProps } from 'antd';
import { createPortal } from 'react-dom';
import type React from 'react';
import { isValidElement, useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import type { TableRef } from 'antd/es/table';
import { useNavigate, useLocation } from 'react-router';
import { Icon } from '../ui/Icon';
import { HeadCell, type Widths } from './list/widths';
import { useSize } from '../ui/size';

export interface RowOpens<T> {
  /** The page of the row's record. */
  to?: (record: T) => string | null | undefined;
  /** Opens the row's record on this screen. Used in place of `to` for a plain click. */
  run?: (record: T) => void;
  /** False for a row that opens nothing. */
  when?: (record: T) => boolean;
}
/** The page buttons of a table, and on a phone how the rest is loaded while the list scrolls (platform/more.ts). */
export type Pages = TablePaginationConfig & { more?: { next?: () => void; failed: boolean; retry: () => void } };
export type DataTableProps<T> = Omit<TableProps<T>, 'pagination'> & { pagination?: false | Pages; opens: RowOpens<T> | null; /** What the rows are, for the bar while choosing: "members". */ what?: string; /** On a phone every table shows its rows as short blocks: the first column on top, then these columns by their title, then the rest. */ cards?: string[]; /** Stands in a side column: drawn as on a phone at every size. */ aside?: boolean; /** On a phone, a date at the end of the line under the name, so that two rows of one person can be told apart. It is never cut. */ when?: (record: T) => ReactNode; /** The titles of the columns that do not fit now, for a list's own column panel. */ onAway?: (titles: string[]) => void; /** Lets the person set the width of each column with a key. Once one is set the table keeps to them and scrolls. */ widths?: Widths };

/** Things inside a row that act for themselves. A click on one of these is never a click on the row. */
const OWN_ACTION = 'a, button, input, textarea, select, label, summary, [role="button"], [role="checkbox"], [role="switch"], [role="combobox"], [role="menuitem"], [role="tab"], [contenteditable="true"], .ant-select, .ant-picker, .ant-dropdown-trigger, .ant-table-selection-column, .ant-table-row-expand-icon-cell, [data-own-action]';

function actsForItself(event: MouseEvent<HTMLElement>): boolean {
  const target = event.target as Element;
  // A menu or dialog opened from a cell is drawn elsewhere on the page, yet its clicks still arrive here.
  if (!event.currentTarget.contains(target)) return true;
  const own = target.closest(OWN_ACTION);
  return Boolean(own && own !== event.currentTarget && event.currentTarget.contains(own));
}
const selectingText = (row: HTMLElement): boolean => {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.toString().trim() && selection.anchorNode && row.contains(selection.anchorNode));
};

/** The row behavior on its own, for the few lists that are not drawn as a table. */
export function useRowOpens<T>() {
  const navigate = useNavigate();
  return (record: T, opens: RowOpens<T> | null | undefined): HTMLAttributes<HTMLElement> => {
    if (!opens || opens.when?.(record) === false) return {};
    const page = opens.to?.(record) ?? null;
    if (!page && !opens.run) return {};
    const newTab = () => { if (page) window.open(page, '_blank', 'noopener'); };
    return {
      className: 'ss-opens',
      tabIndex: 0,
      onClick: (event) => {
        if (event.defaultPrevented || actsForItself(event as MouseEvent<HTMLElement>) || selectingText(event.currentTarget)) return;
        if (event.metaKey || event.ctrlKey) { if (page) newTab(); return; }
        if (event.shiftKey || event.altKey) return;
        if (opens.run) opens.run(record); else if (page) navigate(page);
      },
      // The middle button scrolls the page unless it is stopped as it goes down.
      onMouseDown: (event) => { if (event.button === 1 && page && !actsForItself(event as MouseEvent<HTMLElement>)) event.preventDefault(); },
      onAuxClick: (event) => { if (event.button === 1 && page && !actsForItself(event as MouseEvent<HTMLElement>)) { event.preventDefault(); newTab(); } },
      onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
        // Only the row itself: Enter on a button or link inside it is theirs.
        if (event.key !== 'Enter' || event.target !== event.currentTarget) return;
        event.preventDefault();
        if ((event.metaKey || event.ctrlKey) && page) newTab(); else if (opens.run) opens.run(record); else if (page) navigate(page);
      },
    };
  };
}

/** Dates, times, money, phone and record numbers, and short words stay on one line; a longer text gives way first. */
const KEEP = /^(?:-?\$?[\d,.]+%?|[A-Z][a-z]{2} \d{1,2}(?:, \d{4})?(?:,? \d{1,2}:\d{2} [AP]M(?: [A-Z]{2,4})?)?(?: (?:-|–|to) [A-Z][a-z]{2} \d{1,2}(?:, \d{4})?)?|.{1,12})$/;
/** The words of a cell that holds nothing but words, however they are wrapped. */
const wordsOf = (value: ReactNode, deep = 0): string | null => (typeof value === 'string' || typeof value === 'number' ? String(value) : Array.isArray(value) && value.every((v) => typeof v === 'string' || typeof v === 'number') ? value.join('') : deep < 4 && isValidElement<{ children?: ReactNode }>(value) ? wordsOf(value.props.children, deep + 1) : null);
const kept = (value: ReactNode): ReactNode => { const words = wordsOf(value); return words !== null && KEEP.test(words) ? <span className="ss-keep">{value}</span> : value; };
type Columns<T> = NonNullable<TableProps<T>['columns']>;
/** Columns drawn so that a table fits its page: only what may break does. */
function fitted<T>(columns: Columns<T>): Columns<T> {
  return columns.map((column) => {
    if ('children' in column && column.children) return { ...column, children: fitted(column.children) };
    const { render, dataIndex, align } = column as Exclude<Columns<T>[number], { children: unknown }>;
    // A plain cell without a render function is drawn by the library from its field.
    if (!render && dataIndex === undefined) return column;
    return {
      ...column, ellipsis: false, className: [column.className, align === 'right' && 'ss-keep'].filter(Boolean).join(' ') || undefined,
      render: (value, record, index) => { const drawn = render ? render(value, record, index) : (value as ReactNode); return drawn !== null && typeof drawn === 'object' && 'props' in drawn && 'children' in drawn && !('type' in drawn) ? drawn : kept(drawn as ReactNode); },
    };
  });
}

/** For a phone: every cell carries the name of its column (styles/app.css, `.ss-stack`). */
/** Column titles in the agency's own words, after the layout has found its columns by their standard titles. */
const named = <T,>(columns: Columns<T> | undefined) => columns?.map((c) => (typeof c.title === 'string' && w(c.title) !== c.title ? { ...c, title: w(c.title) } : c));
/** What a cell shows, asked the way the table asks it. */
const shown = <T,>(column: Columns<T>[number], record: T, index?: number): unknown => { const key = (column as { dataIndex?: string | string[] }).dataIndex; const value = key === undefined ? undefined : [key].flat().reduce<unknown>((v, k) => (v as Record<string, unknown> | null | undefined)?.[k], record); return column.render ? column.render(value, record, index ?? 0) : value; };
/** A fact that is not there. On a phone its line is left out: "Not set" ten times is no information. */
const NOTHING = /^(|not set|none|not recorded|-|–|—)$/i;
const blank = (node: unknown): boolean => node === null || node === undefined || node === false || (typeof node === 'string' ? NOTHING.test(node.trim()) : isValidElement(node) && typeof (node.props as { children?: unknown }).children === 'string' && NOTHING.test(((node.props as { children: string }).children).trim()));
const stacked = <T,>(columns: Columns<T>, order: string[], short = false, when?: (record: T) => ReactNode): Columns<T> => { const at = (c: Columns<T>[number]) => { const i = order.indexOf(String(c.title)); return i < 0 ? order.length - (/^(status|stage)$/i.test(String(c.title)) ? 0.5 : 0) : i; }; const [head, ...rest] = columns; const list = head ? [head, ...rest.sort((a, b) => at(a) - at(b))] : [];
  // A row that opens something is two lines on a phone (Gmail's and Linear's phone lists): the name with how it stands at the right, under it the one thing to know, and nothing else. The rest is on what opens.
  const word = (c: Columns<T>[number]) => (typeof c.title === 'string' ? c.title : ''); const right = short ? list.find((c, i) => i > 0 && /stage$/i.test(word(c))) ?? list.find((c, i) => i > 0 && /^status$/i.test(word(c))) ?? list.find((c, i) => i > 0 && /expected payment/i.test(word(c))) ?? list.find((c, i) => i > 0 && /amount|balance|total|paid|charged|at stake/i.test(word(c))) : undefined;
  const under = short ? list.find((c, i) => i > 0 && c !== right && word(c) && word(c) !== 'Actions' && !(right && /^status$|stage$/i.test(word(c)))) : undefined;
  return list.map((column, i) => {
  const name = typeof column.title === 'string' && column.title !== 'Actions' ? column.title : ''; const { onCell } = column;
  const dated = column === under && when && !/date/i.test(word(column)) ? { render: (_: unknown, record: T, index: number) => { const said = shown(column, record, index) as ReactNode; const at = when(record); return at ? <span className="ls-next"><span>{said}</span><small>{at}</small></span> : said; } } : {};
  return { ...column, ...dated, fixed: undefined, width: undefined, responsive: undefined, ellipsis: false, align: undefined, onCell: (record, index) => ({ ...onCell?.(record, index), 'data-label': i === 0 ? undefined : name, 'data-place': i === 0 ? 'first' : column === right ? 'right' : column === under ? 'under' : name ? (short ? 'more' : 'value') : 'act', 'data-empty': i > 0 && name && blank(shown(column, record, index)) ? true : undefined }) } as Columns<T>[number];
}); };

/** How long a column stays when the page is too narrow for all of them: the higher, the sooner it goes. 0 is never put away: the row's
 *  name, the wide column that says what to do, and the actions. Then money stays longest, then how the row stands and the day of the
 *  service, then what is due, then figures, then the rest. */
const ORDER: Array<[RegExp, number]> = [[/amount|balance|charge|paid|payment|total|at stake/i, 1], [/status|stage|next step|name|member$|service date|date of service/i, 2], [/approv|date of birth|due|deadline|file by|end date|^sent$|^created$/i, 3]];
const foldRank = <T,>(column: Columns<T>[number], index: number): number => {
  if (index === 0 || column.fixed || column.className?.includes('ls-wide') || column.className?.includes('ls-keep') || typeof column.title !== 'string' || column.title === '' || column.title === 'Actions') return 0;
  return ORDER.find(([words]) => words.test(column.title as string))?.[1] ?? (column.align === 'right' ? 4 : 5);
};

/** A line of the sort sheet: what is sorted by, and which way. */
function SortWay({ title, props }: { title: string; props?: ReadonlyArray<object> }) {
  const column = props?.find((c) => (c as { title?: unknown }).title === title) as { sortOrder?: 'ascend' | 'descend' | null } | undefined;
  return <span className="ss-sort-line">{title}{column?.sortOrder && <small>{column.sortOrder === 'descend' ? 'Descending' : 'Ascending'}</small>}</span>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- the same bound Ant's own Table uses
export function DataTable<T = any>({ opens, onRow, scroll, cards, widths, aside, when, onAway, what, ...props }: DataTableProps<T>) {
  const rowOpens = useRowOpens<T>(); const phone = useSize() === 'phone' || Boolean(aside);
  // Except on a phone, a table takes the width of its page: long texts wrap, then the least needed columns at the end are put away
  // and named under the table with a way to bring them back. Only then does a table scroll, its first column in view.
  // A table that did not ask to scroll and stands in a narrow column does the same: nothing is cut off at the edge.
  const [spills, setSpills] = useState(false); const sideways = Boolean(scroll?.x) || spills; const set = !phone && widths && Object.keys(widths.of).length > 0 ? widths.of : null; const fits = sideways && !phone && !set;
  // On a phone no table scrolls sideways: a row is a short block, its name first and its values with their column names under it.
  const stack = phone && (props.columns?.length ?? 0) > 2 && !props.virtual && !props.columns?.some((c) => 'children' in c);
  const short = stack && opens !== null && !aside;
  // A phone list has no page buttons: the rest comes while it scrolls, from the server or from the rows already here.
  const pages = typeof props.pagination === 'object' ? props.pagination : undefined; const { more: served, ...buttons } = pages ?? {};
  const local = stack && !aside && props.pagination !== false && !served && pages?.total === undefined && !pages?.onChange; const step = Math.max(pages?.pageSize ?? 25, 25);
  const own = useFar(`rows ${String(props.columns?.[0]?.title ?? '')}`, step, '');
  const came = props.dataSource?.length ?? 0; const all_ = served ? pages?.total ?? 0 : came; const rows = local ? props.dataSource?.slice(0, own.n) : props.dataSource; const there = rows?.length ?? 0;
  const scrolls = stack && !aside && (Boolean(served) || (local && came > step)); const next = local ? own.next : served?.next; const ready = local || there >= (pages?.pageSize ?? 0);
  const [end, setEnd] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!end || !next || !ready || there >= all_ || props.loading) return undefined;
    const watch = new IntersectionObserver(([e]) => { if (e?.isIntersecting) { watch.disconnect(); next(); } }, { rootMargin: '0px 0px 600px 0px' });
    watch.observe(end); return () => watch.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each number of rows, not for each new function
  }, [end, there, all_, ready, Boolean(props.loading)]);
  // Choosing several rows on a phone starts with a long press on one (Gmail). Until then no row gives its left edge to a checkbox.
  const chosen = props.rowSelection?.selectedRowKeys?.length ?? 0; const [choosing, setChoosing] = useState(false); const press = useRef<number | undefined>(undefined);
  useEffect(() => { if (!chosen) setChoosing(false); }, [chosen]);
  const keyOf = (record: T) => (typeof props.rowKey === 'function' ? props.rowKey(record) : (record as Record<string, unknown>)[String(props.rowKey ?? 'key')]) as React.Key;
  // Choosing by finger, as in Gmail: hold a row (or "Select" in the list's menu), then a tap marks or unmarks a row and opens nothing.
  const pick = props.rowSelection; const selecting = Boolean(short && pick?.onChange && (choosing || chosen > 0));
  const known = useRef(new Map<React.Key, T>()); for (const r of props.dataSource ?? []) known.current.set(keyOf(r as T), r as T);
  const mayPick = (record: T) => !pick?.getCheckboxProps?.(record)?.disabled;
  const toggle = (record: T) => { const keys = pick!.selectedRowKeys ?? []; const key = keyOf(record); const next = keys.includes(key) ? keys.filter((k) => k !== key) : [...keys, key]; pick!.onChange!(next, next.map((k) => known.current.get(k) as T), { type: 'single' }); };
  // The tap that ends the hold is not a second tap.
  const justHeld = useRef(false);
  const held = (record: T) => { if (!short || !pick?.onChange) return {}; const end = () => window.clearTimeout(press.current);
    return { onTouchStart: () => { end(); justHeld.current = false; if (selecting || !mayPick(record)) return; press.current = window.setTimeout(() => { justHeld.current = true; setChoosing(true); toggle(record); }, 550); }, onTouchEnd: end, onTouchMove: end, onTouchCancel: end,
      onClickCapture: (e: MouseEvent<HTMLElement>) => { const box = (e.target as Element).closest('.ant-table-selection-column'); if (justHeld.current) { justHeld.current = false; e.preventDefault(); e.stopPropagation(); return; }
        if (!selecting || box) return; e.preventDefault(); e.stopPropagation(); if (mayPick(record)) toggle(record); } }; };
  const table = useRef<TableRef>(null);
  const me = useRef({}).current; const offers = Boolean(short && pick?.onChange && props.dataSource?.length);
  const clear = useRef(() => {}); clear.current = () => { setChoosing(false); if (chosen) pick?.onChange?.([], [], { type: 'all' }); };
  // Going to another tab or view ends the choosing.
  const spot = useLocation(); const asked = new URLSearchParams(spot.search); const where = `${spot.pathname} ${asked.get('tab') ?? ''} ${asked.get('view') ?? ''}`; const stood = useRef(where);
  useEffect(() => { if (stood.current === where) return; stood.current = where; if (selecting) clear.current(); }, [where, selecting]);
  const chooseAll = () => { const rows = (props.dataSource ?? []).filter((r) => mayPick(r as T)) as T[]; const keys = [...new Set([...(pick!.selectedRowKeys ?? []), ...rows.map(keyOf)])]; pick!.onChange!(keys, keys.map((k) => known.current.get(k) as T), { type: 'all' }); };
  useEffect(() => (offers ? offerChoosing(me, { on: selecting, start: () => setChoosing(true), stop: () => clear.current() }) : undefined), [offers, selecting, me]);
  // Two rows of one name (two authorizations of one member) are told apart by their number, which a phone row otherwise leaves out.
  useLayoutEffect(() => {
    if (!short) return; const names = [...table.current?.nativeElement.querySelectorAll('td[data-place="first"] .ls-name') ?? []]; const said = (el: Element) => el.firstElementChild?.textContent ?? '';
    const many = new Map<string, number>(); for (const el of names) many.set(said(el), (many.get(said(el)) ?? 0) + 1);
    for (const el of names) el.classList.toggle('is-twin', many.get(said(el))! > 1);
  });
  const [slot, setSlot] = useState<Element | null>(null);
  useEffect(() => { const found = stack ? table.current?.nativeElement.closest('.ss-page, .pg')?.querySelector('.ls-sort-slot') ?? null : null; if (found !== slot) setSlot(found); });
  const sized = (list: Columns<T> | undefined) => (phone || !widths ? list : list?.map((c) => (c.key === undefined || 'children' in c ? c : { ...c, ...(set ? { width: set[String(c.key)] ?? c.width ?? 160, ellipsis: false } : {}), onHeaderCell: () => ({ 'data-col': String(c.key), 'data-name': typeof c.title === 'string' ? c.title : undefined, widths: typeof c.title === 'string' ? widths : undefined }) }) as Columns<T>[number]));
  const across = set ? (props.columns ?? []).reduce((n, c) => n + (set[String(c.key)] ?? (typeof c.width === 'number' ? c.width : 160)), 0) : 0;
  const [slides, setSlides] = useState(false); const [away, setAway] = useState<number[]>([]); const [all, setAll] = useState(false); const width = useRef(0); const drawnAs = useRef('');
  const drawn = named(fits && props.columns ? fitted(props.columns) : stack ? stacked(props.columns ?? [], cards ?? [], short, when) : props.columns);
  const foldable = fits && !props.summary && !drawn?.some((c) => 'children' in c) ? (drawn ?? []).map((c, i) => [i, foldRank(c, i)] as const).filter(([, r]) => r > 0).sort((a, b) => b[1] - a[1] || b[0] - a[0]).map(([i]) => i) : [];
  const put = new Set(all ? [] : away.filter((i) => foldable.includes(i)));
  // The day of the service is not lost with its column: it then stands at the end of the wide column (the one after the name, else).
  const dayAway = !phone && when && [...put].some((i) => /service date|date of service|^service$/i.test(String(drawn![i]!.title)));
  const host = dayAway ? Math.max(drawn!.findIndex((c) => c.className?.includes('ls-wide')), 1) : -1;
  const columns = put.size ? drawn!.map((c, i) => (i === host ? { ...c, render: (_: unknown, record: T, index: number) => <span className="ls-next"><span>{shown(c, record, index) as ReactNode}</span><small>{when!(record)}</small></span> } as Columns<T>[number] : c)).filter((_, i) => !put.has(i)) : drawn;
  const gone = [...put].map((i) => String(drawn![i]!.title)).join('|');
  useEffect(() => { onAway?.(gone ? gone.split('|') : []); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  const titles = (drawn ?? []).map((c) => (typeof c.title === 'string' ? c.title : '')).join('|');
  useLayoutEffect(() => {
    const box = table.current?.nativeElement.querySelector<HTMLElement>('.ant-table-content'); if (!box || all) return;
    // A cell being changed is wider for a moment: no column goes away under the hand.
    if (box.querySelector('.rd-edit')) return;
    const changed = Math.abs(box.clientWidth - width.current) > 24 || titles !== drawnAs.current;
    if (changed) { width.current = box.clientWidth; drawnAs.current = titles; if (away.length) { setAway([]); return; } }
    const over = box.scrollWidth - box.clientWidth; const left = foldable.filter((i) => !put.has(i));
    if (over <= 2 || !left.length) return;
    // The least needed first, from the right, until it fits, then back in whatever still fits: one long text goes before three short columns do.
    const heads = [...box.querySelectorAll<HTMLElement>('thead th')]; const lead = heads.length - (columns?.length ?? 0);
    const wide = new Map(left.map((i) => [i, heads[lead + i - [...put].filter((p) => p < i).length]?.offsetWidth ?? 0]));
    let saved = 0; const go: number[] = [];
    for (const i of left) { if (saved >= over) break; go.push(i); saved += wide.get(i)!; }
    // Those worth most are brought back first, and none comes back while one worth more is still away.
    let stuck = Infinity;
    for (const i of [...go].reverse()) { const w = wide.get(i)!; const rank = foldRank(drawn![i]!, i); if (rank > stuck) continue; if (go.length > 1 && saved - w >= over) { go.splice(go.indexOf(i), 1); saved -= w; } else stuck = rank; }
    setAway([...away, ...go]);
  });
  // The head stays in sight. A table that fits its page scrolls with the page, its head under the top bar; one that is wider scrolls inside a box as high as the window, and the box takes the arrow keys.
  useLayoutEffect(() => {
    const box = table.current?.nativeElement.querySelector<HTMLElement>('.ant-table-content'); if (!box || phone) return undefined;
    const look = () => { const wide = box.scrollWidth - box.clientWidth > 2; setSlides(wide); if (wide) { box.tabIndex = 0; box.setAttribute('role', 'group'); box.setAttribute('aria-label', 'Table, scrolls sideways'); } else if (box.tabIndex === 0) { box.removeAttribute('tabindex'); box.removeAttribute('role'); box.removeAttribute('aria-label'); } };
    look(); const watch = new ResizeObserver(look); watch.observe(box); const inner = box.firstElementChild; if (inner) watch.observe(inner); return () => watch.disconnect();
    // Widths set by hand draw another table, which is watched anew.
  }, [phone, titles, Boolean(set), !props.dataSource?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    const box = table.current?.nativeElement.querySelector<HTMLElement>('.ant-table-content'); if (!box || phone || sideways || set) return undefined;
    const look = () => { if (box.scrollWidth - box.clientWidth > 2) setSpills(true); }; look(); const watch = new ResizeObserver(look); watch.observe(box); return () => watch.disconnect();
  }, [phone, sideways, Boolean(set), titles, !props.dataSource?.length]); // eslint-disable-line react-hooks/exhaustive-deps
  // A right click opens the row's own menu. On a link, on a field and on chosen text the browser keeps its menu.
  const menuOf = (event: MouseEvent<HTMLElement>) => { const at = event.target as Element; if (!event.currentTarget.contains(at) || at.closest('a, input, textarea, [contenteditable="true"]') || selectingText(event.currentTarget)) return; const own = [...event.currentTarget.querySelectorAll<HTMLElement>('.ss-cell-actions button, td:last-child .ant-dropdown-trigger, button[aria-label^="Actions"], button[aria-label^="More"]')].at(-1); if (!own) return; event.preventDefault(); own.click(); own.focus(); };
  const [first, ...rest] = columns ?? []; const pin = fits && first && rest.length > 3 && !columns!.some((c) => c.fixed);
  // A total stands under its column. On a phone it says which one, counted from the cells before it.
  useLayoutEffect(() => {
    if (!stack || !props.summary) return; const names = [...(props.rowSelection ? [''] : []), ...(props.expandable && props.expandable.showExpandColumn !== false ? [''] : []), ...(props.columns ?? []).map((c) => (typeof c.title === 'string' ? c.title : ''))];
    for (const row of table.current?.nativeElement.querySelectorAll('tfoot tr') ?? []) { let at = 0; for (const cell of row.querySelectorAll<HTMLTableCellElement>('td')) { const name = names[at] ?? ''; if (at > 0 && name) cell.dataset.label = name; at += cell.colSpan || 1; } }
  });
  // The heads are not on a phone, so sorting has its own button. It presses the head, and the table does the rest.
  const [sorted, setSorted] = useState<string | null>(null); const sorts = stack ? (props.columns ?? []).flatMap((c) => ('sorter' in c && c.sorter && typeof c.title === 'string' ? [c.title] : [])) : [];
  // What the list is sorted by now, also when nobody chose it: the sheet marks it.
  const now = sorted ?? sorts.find((t) => (props.columns ?? []).some((c) => c.title === t && 'sortOrder' in c && c.sortOrder));
  const picked = useRef<string | null>(null);
  // A tap in the sheet sorts by that one field. A head adds it to what is already sorted by, which on a phone would change nothing
  // behind a list sorted by name.
  const changed: TableProps<T>['onChange'] = (pagination, filters, sorter, extra) => { const only = picked.current; picked.current = null; props.onChange?.(pagination, filters, only && Array.isArray(sorter) ? sorter.filter((x) => x.column?.title === only) : sorter, extra); };
  const sortBy = (title: string) => { picked.current = title; const head = [...(table.current?.nativeElement.querySelectorAll<HTMLElement>('thead th.ant-table-column-has-sorters') ?? [])].find((th) => th.textContent?.trim() === title); head?.click(); setSorted(title); };
  // A list still on its way is not an empty list: "No claims" appears only once the answer is there.
  const waiting = Boolean(typeof props.loading === 'object' ? props.loading.spinning !== false : props.loading) && !props.dataSource?.length;
  // Without rows there is nothing the column names could name: no heads, only the words of the empty list. While a list is on its way it shows gray lines, also without heads, so that none appear and vanish.
  const bare = !props.dataSource?.length; const paged = typeof props.pagination === 'object' ? props.pagination : undefined; const busy = Boolean(props.loading);
  // The last row of the last page is gone: the page before it is shown.
  const behind = bare && !busy && (paged?.total ?? 0) > 0 && (paged?.current ?? 1) > 1; const last = Math.max(1, Math.ceil((paged?.total ?? 0) / (paged?.pageSize ?? 10))); const turn = paged?.onChange;
  // eslint-disable-next-line react-hooks/exhaustive-deps -- once per empty page, not per new function
  useEffect(() => { if (behind) turn?.(last, paged?.pageSize ?? 10); }, [behind, last]);
  if (bare) {
    const words = typeof props.locale?.emptyText === 'function' ? props.locale.emptyText() : props.locale?.emptyText ?? 'None';
    return (
      <div className={[waiting ? 'dt-wait' : 'dt-empty', props.className].filter(Boolean).join(' ')}>
        {waiting ? <Skeleton active title={false} paragraph={{ rows: 4, width: '100%' }} aria-label="Loading" /> : typeof words === 'string' ? <p>{words}</p> : words}
        {!waiting && props.footer?.([])}
      </div>
    );
  }
  const hidden = [...put].sort((a, b) => a - b).map((i) => String(drawn![i]!.title));
  // The one chosen row keeps its own menu within reach: it stands beside the count.
  const ownActions = () => { const column = (props.columns ?? []).find((c) => /^(__actions|actions|act|menu|more)$/.test(String(c.key))) as { render?: (v: unknown, r: T, i: number) => unknown } | undefined; const record = known.current.get(pick!.selectedRowKeys![0]!); return column?.render && record ? <span className="ss-choose-own">{column.render(undefined, record, 0) as ReactNode}</span> : null; };
  return (
    <>
      {sorts.length > 0 && (slot
        ? createPortal(<Dropdown classNames={{ root: 'ss-sheet' }} trigger={['click']} menu={{ items: sorts.map((t) => ({ key: t, label: <SortWay title={t} props={props.columns} />, onClick: () => sortBy(t) })), selectedKeys: now ? [now] : [] }}><Button type="text" icon={<Icon name="sort" />} aria-label={sorted ? `Sorted by ${sorted.toLowerCase()}` : 'Sort'} className={sorted ? 'ls-on' : undefined}>{sorted ? <b>1</b> : null}</Button></Dropdown>, slot)
        : <div className="ss-sort"><Dropdown classNames={{ root: 'ss-sheet' }} trigger={['click']} menu={{ items: sorts.map((t) => ({ key: t, label: <SortWay title={t} props={props.columns} />, onClick: () => sortBy(t) })), selectedKeys: now ? [now] : [] }}><Button type="text" size="small" icon={<Icon name="sort" />}>{sorted ? `Sorted by ${sorted.toLowerCase()}` : 'Sort'}</Button></Dropdown></div>)}
      {selecting && createPortal(<div className="ss-choose-line" role="status">
        <b>{chosen ? '' : `Select ${what ?? 'rows'}`}</b>
        <Button type="link" className="ss-choose-all" onClick={chooseAll}>Select all</Button>
        {chosen === 1 && ownActions()}
        <Button type="link" onClick={() => clear.current()}>Done</Button>
      </div>, document.body)}
      <Table<T>
        showSorterTooltip={false} {...props} onChange={changed} dataSource={rows} pagination={scrolls ? false : pages ? buttons : props.pagination === false ? false : undefined} ref={table} className={[props.className, stack && 'ss-stack', short && 'ss-short', short && (choosing || chosen > 0) && 'ss-choosing', set && 'ss-set', !phone && (slides ? 'ss-slides' : 'ss-holds')].filter(Boolean).join(' ') || undefined}
        scroll={fits ? { ...scroll, x: true } : set ? { ...scroll, x: across } : stack ? undefined : scroll} tableLayout={set ? 'fixed' : props.tableLayout}
        components={widths && !phone ? { ...props.components, header: { cell: HeadCell } } : props.components}
        columns={sized(pin ? [{ ...first, fixed: 'left' }, ...rest] : columns)}
        onRow={(record, index) => {
          const own = onRow?.(record, index) ?? {};
          const open = rowOpens(record, opens);
          return { onContextMenu: short && pick?.onChange ? (e: MouseEvent<HTMLElement>) => e.preventDefault() : menuOf, ...held(record), ...own, ...open, className: [own.className, open.className].filter(Boolean).join(' ') || undefined };
        }}
      />
      {scrolls && there > 0 && (served?.failed
        ? <p className="ss-more" role="status">The rest could not be loaded. <Button type="link" onClick={served.retry}>Try again</Button></p>
        : there < all_ ? <p className="ss-more" ref={setEnd}>{formatNumber(there)} of {formatNumber(all_)}{next ? ', loading more' : '. Search or filter to find the rest.'}</p>
          : all_ > 10 && <p className="ss-more">All {formatNumber(all_)} shown</p>)}
      {(hidden.length > 0 || (all && away.length > 0)) && <p className="ss-table-away">{all ? 'All columns shown.' : `Not shown at this width: ${hidden.join(', ')}.`} <Button type="link" size="small" onClick={() => setAll(!all)}>{all ? 'Fit to the page' : 'Show all columns'}</Button></p>}
    </>
  );
}

DataTable.Summary = Table.Summary;
DataTable.SELECTION_ALL = Table.SELECTION_ALL;
DataTable.SELECTION_NONE = Table.SELECTION_NONE;
DataTable.EXPAND_COLUMN = Table.EXPAND_COLUMN;
DataTable.SELECTION_COLUMN = Table.SELECTION_COLUMN;
