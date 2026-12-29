// One page for one kind of work. What were pages of their own until 2026-12-26 (Claims, Batches, Payer files; the six lists of Payments) are views of one page:
// one head, the views as tabs under it (`?view=`), and the states of a view (Drafts, Rejected, To post) as a choice in the line above its list (`?tab=`).
import { App, Button, Popover, Radio, Select, Tabs } from 'antd';
import { Activity, useEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, useLocation, useSearchParams } from 'react-router';
import { useMeta } from '../lib/meta';
import { Count, Head, Page } from '../ui/Page';
import { Icon } from '../ui/Icon';
import { useSize } from '../ui/size';

export interface ViewDef<K extends string = string> { key: K; label: string; /** One right, or several of which one is enough. None: everybody. */ may?: string | string[]; /** The address the server names when this view's feature is off for the person (`meta.off`): the view is not there then. */ off?: string }
/** The address of a view, with what it is asked for. The first view is the page's own address. */
export const viewPath = (base: string, first: string, view: string, query = '') => { const q = [view === first ? '' : `view=${view}`, query].filter(Boolean).join('&'); return `${base}${q ? `?${q}` : ''}`; };
/** An address with something asked of it: `path` may hold a `?` already, as the address of a view does. */
export const withQuery = (path: string, query: string) => (query ? `${path}${path.includes('?') ? '&' : '?'}${query}` : path);
/** The views this person may open, and the one that is shown. A view asked for by name that this person may not open is `refused`: the page says so and shows no other view in its place. */
export function useViews<K extends string>(views: Array<ViewDef<K>>, by = 'view') {
  const { can, meta } = useMeta(); const [params] = useSearchParams(); const mine = views.filter((v) => (!v.may || [v.may].flat().some((m) => can(m))) && !(v.off && (meta.off ?? []).includes(v.off)));
  const asked = params.get(by); const refused = Boolean(asked && views.some((v) => v.key === asked) && !mine.some((v) => v.key === asked));
  return { mine, refused, /** The name of the view that was asked for and is closed to this person. */ closed: refused ? views.find((v) => v.key === asked)!.label.toLowerCase() : null, view: refused ? null : mine.find((v) => v.key === asked)?.key ?? mine[0]?.key ?? null };
}

/** A view with an editor of its own says while it holds changes that are not saved: the tabs and the states beside it then ask before they leave. */
let unsaved = false;
export function useUnsavedView(changed: boolean) { useEffect(() => { unsaved = changed; return () => { unsaved = false; }; }, [changed]); }
export function useLeave() { const { modal } = App.useApp(); return (go: () => void) => (unsaved ? void modal.confirm({ title: 'Discard changes?', content: 'What you typed is not saved.', okText: 'Discard', cancelText: 'Keep editing', onOk: go }) : go()); }

/** The views as tabs, for a page that draws its own head. */
export function ViewTabs<K extends string>({ views }: { views: Array<ViewDef<K>> }) {
  const { mine, view } = useViews(views); const [, setParams] = useSearchParams(); const leave = useLeave();
  return mine.length > 1 ? <Tabs className="ss-view-tabs" activeKey={view ?? undefined} onChange={(v) => leave(() => setParams(v === mine[0]!.key ? {} : { view: v }))} items={mine.map((v) => ({ key: v.key, label: v.label }))} /> : null;
}
/** The old address of a page that is a view now, with what it was asked for. */
export function ToView({ base, first, view }: { base: string; first: string; view: string }) { const { search } = useLocation(); return <Navigate replace to={viewPath(base, first, view, search.slice(1))} />; }

/** The frame every view stands in: the head of the page with the view's own line and actions, then the views. */
export function ViewsFrame<K extends string>({ title, views, status, about, actions, children }: { title: string; views: Array<ViewDef<K>>; status?: ReactNode; about?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  return (
    <Page className="ss-list">
      <Head title={title} status={status} about={about} actions={actions} />
      <ViewTabs views={views} />
      {children}
    </Page>
  );
}

/** The states of one view: a choice in the line above its list, kept in the address as `?tab=`. Without `go`, the first one is the address without it. */
/** A second choice about the same list, under its states: a quiet word that opens, never a second row of pills (Linear's and Attio's filters beside the views). */
export function Narrow<V extends string>({ label, value, onChange, options }: { label: string; value: V; onChange: (value: V) => void; options: Array<{ value: V; label: string }> }) {
  return <Select<V> className="ss-narrow" variant="borderless" popupMatchSelectWidth={false} aria-label={label} value={value} onChange={onChange} options={options} />;
}

export function States<V extends string>({ options, value, onChange, go, keeps }: { options: Array<{ value: V; label: ReactNode; count?: number; late?: boolean } | false>; value: V; onChange?: (value: V) => void; /** The view's own way to change the state. */ go?: (value: V) => void; /** What was typed stays when the state changes, so nothing is asked. */ keeps?: boolean }) {
  const [, setParams] = useSearchParams(); const ask = useLeave(); const leave = keeps ? (run: () => void) => run() : ask; const shown = options.filter((o): o is Exclude<typeof o, false> => Boolean(o));
  // A row that is wider than the phone opens with the chosen one in sight.
  const row = useRef<HTMLDivElement>(null); const sizes = shown.map((o) => o.count).join();
  useEffect(() => { const box = row.current; const on = box?.querySelector<HTMLElement>('.ant-radio-button-wrapper-checked'); if (box && on && on.offsetLeft + on.offsetWidth > box.clientWidth) box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2; }, [value, sizes]);
  return <Radio.Group ref={row} className="ss-states" aria-label="Show" optionType="button" value={value} options={shown.map((o) => ({ value: o.value, label: <>{o.label}{o.count ? <Count n={o.count} tone={o.late ? 'late' : undefined} /> : null}</> }))}
    onChange={(e) => leave(() => { const v = e.target.value as V; if (go) go(v); else setParams((now) => { const next = new URLSearchParams(now); if (v === shown[0]!.value) next.delete('tab'); else next.set('tab', v); return next; }); onChange?.(v); })} />;
}

/** The parts of one page (the tabs of a setup page), asked for like Ant's Tabs: their names are the states over the cards, and a part that was opened keeps what was typed in it, unless `destroyOnHidden`. */
export function PartTabs({ activeKey, onChange, items, destroyOnHidden }: { activeKey: string; onChange: (key: string) => void; items: Array<{ key: string; label: ReactNode; children?: ReactNode }>; destroyOnHidden?: boolean }) {
  const [seen, setSeen] = useState<string[]>([activeKey]); useEffect(() => { setSeen((all) => (all.includes(activeKey) ? all : [...all, activeKey])); }, [activeKey]);
  const now = items.find((i) => i.key === activeKey); const kept = destroyOnHidden ? [] : items.filter((i) => i.key !== activeKey && seen.includes(i.key));
  return <>{items.length > 1 && <States value={activeKey} go={onChange} keeps={!destroyOnHidden} options={items.map((i) => ({ value: i.key, label: i.label }))} />}{[...(now ? [now] : []), ...kept].map((i) => <Activity key={i.key} mode={i === now ? 'visible' : 'hidden'}>{i.children}</Activity>)}</>;
}

/** The filters that do not stand in the row, behind one word that says how many are set. */
export function MoreFilters({ active, children }: { active: number; children: ReactNode }) {
  return <Popover trigger="click" placement="bottomLeft" content={<div className="ss-more-filters">{children}</div>}><Button type="text" icon={<Icon name="filter" />} className={active ? 'ls-on' : undefined}>Filter{active > 0 && <b>{active}</b>}</Button></Popover>;
}
/** The filters of a list: in its bar on a desk, and on a phone behind the one word Filter, so that the first record is seen. */
export function FilterFold({ active, children }: { active: number; children: ReactNode }) {
  return useSize() === 'phone' ? <MoreFilters active={active}>{children}</MoreFilters> : <>{children}</>;
}
