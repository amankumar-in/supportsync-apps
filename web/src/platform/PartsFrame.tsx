// A page of cards whose views are its title: the views in one line at the top (on a phone one name that opens the others), then what stands between, then the
// list on one white sheet. Billing, Supervision and Transitions of care stand in it. Layout after Stripe's and Airwallex's lists.
import { Dropdown } from 'antd';
import { type MouseEvent, type ReactNode, useContext } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Icon } from '../ui/Icon';
import { Count, Head, Page, TitleMark } from '../ui/Page';
import { useSize } from '../ui/size';
import { useLeave, useViews, type ViewDef } from './Views';

/** The ground, the title row and the sheet. `views` with one name are a plain title. `bare`: the content brings its own sheets. */
export function PartsFrame<K extends string>({ title, views, by = 'view', count, className, status, about, actions, bare, between, notice, children }: { title: string; /** The word of the address that names the view. */ by?: string; /** How many wait in a view, beside its name. */ count?: Partial<Record<K, number>>; className?: string; /** What stands between the title and the sheet. */ between?: ReactNode; views?: Array<ViewDef<K>>; status?: ReactNode; about?: ReactNode; actions?: ReactNode; bare?: boolean; /** What is in the way, over the sheet. */ notice?: ReactNode; children: ReactNode }) {
  const star = useContext(TitleMark); const phone = useSize() === 'phone'; const { pathname } = useLocation(); const navigate = useNavigate(); const leave = useLeave();
  const { mine, view } = useViews(views ?? [], by); const first = mine[0]?.key; const to = (key: K) => (key === first ? pathname : `${pathname}?${by}=${key}`); const now = mine.find((v) => v.key === view);
  // A view that holds changes asks before it is left.
  const go = (key: K) => (e: MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); leave(() => void navigate(to(key))); };
  // As many as fit in one line; the one that is open always stands in it.
  const entry = (v: ViewDef<K>) => ({ key: v.key, label: <Link to={to(v.key)} onClick={go(v.key)}>{v.label}</Link> }); const line = mine.length > 4 ? mine.slice(0, 3) : mine; const shown = now && !line.includes(now) ? [...line, now] : line; const rest = mine.filter((v) => !shown.includes(v));
  return (
    <Page cards parts className={className}>
      <div className="pg-top">
        {mine.length < 2 ? <p className="pg-views"><b>{title}</b></p> : phone
          ? <Dropdown trigger={['click']} menu={{ selectedKeys: view ? [view] : [], items: mine.map(entry) }}><button type="button" className="pg-views"><b>{now?.label ?? title}</b><Icon name="down" size={16} /></button></Dropdown>
          : <nav className="pg-views" aria-label={title}>{shown.map((v) => <Link key={v.key} to={to(v.key)} onClick={go(v.key)} aria-current={v.key === view ? 'page' : undefined}>{v.label}{count?.[v.key] ? <Count n={count[v.key]!} /> : null}</Link>)}
            {rest.length > 0 && <Dropdown trigger={['click']} menu={{ items: rest.map(entry) }}><button type="button">More<Icon name="down" size={16} /></button></Dropdown>}</nav>}
        {star?.(title)}{status}{about && <span className="pg-views-about">{about}</span>}
        <Head title={title} actions={actions} />
      </div>
      {between}
      {notice}
      {bare ? children : <section className="pg-sheet">{children}</section>}
    </Page>
  );
}
