// One page for one kind of work. What were pages of their own until 2026-12-26 (Claims, Batches, Payer files; the six lists of Payments) are views of one page:
// one head, the views as tabs under it (`?view=`), and the states of a view (Drafts, Rejected, To post) as a choice in the line above its list (`?tab=`).
import { Radio, Tabs } from 'antd';
import type { ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { Count, Head, Page } from '../../ui/Page';

export interface ViewDef<K extends string = string> { key: K; label: string; /** One right, or several of which one is enough. */ may: string | string[] }
/** The address of a view, with what it is asked for. The first view is the page's own address. */
export const viewPath = (base: string, first: string, view: string, query = '') => { const q = [view === first ? '' : `view=${view}`, query].filter(Boolean).join('&'); return `${base}${q ? `?${q}` : ''}`; };
/** The views this person may open, and the one that is shown. */
export function useViews<K extends string>(views: Array<ViewDef<K>>) {
  const { can } = useMeta(); const [params] = useSearchParams(); const mine = views.filter((v) => [v.may].flat().some((m) => can(m)));
  return { mine, view: mine.find((v) => v.key === params.get('view'))?.key ?? mine[0]?.key ?? null };
}

/** The frame every view stands in: the head of the page with the view's own line and actions, then the views. */
export function ViewsFrame<K extends string>({ title, views, status, about, actions, children }: { title: string; views: Array<ViewDef<K>>; status?: ReactNode; about?: ReactNode; actions?: ReactNode; children: ReactNode }) {
  const { mine, view } = useViews(views); const [, setParams] = useSearchParams();
  return (
    <Page className="ss-list">
      <Head title={title} status={status} about={about} actions={actions} />
      {mine.length > 1 && <Tabs className="ss-view-tabs" activeKey={view ?? undefined} onChange={(v) => setParams(v === views[0]!.key ? {} : { view: v })} items={mine.map((v) => ({ key: v.key, label: v.label }))} />}
      {children}
    </Page>
  );
}

/** The states of one view: a choice in the line above its list, kept in the address as `?tab=`. Without `go`, the first one is the address without it. */
export function States<V extends string>({ options, value, onChange, go }: { options: Array<{ value: V; label: string; count?: number; late?: boolean } | false>; value: V; onChange?: (value: V) => void; /** The view's own way to change the state. */ go?: (value: V) => void }) {
  const [, setParams] = useSearchParams(); const shown = options.filter((o): o is Exclude<typeof o, false> => Boolean(o));
  return <Radio.Group className="bl-states" aria-label="Show" optionType="button" value={value} options={shown.map((o) => ({ value: o.value, label: <>{o.label}{o.count ? <Count n={o.count} tone={o.late ? 'late' : undefined} /> : null}</> }))}
    onChange={(e) => { const v = e.target.value as V; if (go) go(v); else setParams((now) => { const next = new URLSearchParams(now); if (v === shown[0]!.value) next.delete('tab'); else next.set('tab', v); return next; }); onChange?.(v); }} />;
}
