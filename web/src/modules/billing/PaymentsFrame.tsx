// Billing › Payments: one page for the money that came in. Follows the payment posting area of a billing system: remittances, batches, deposits,
// unapplied money, posted payments and overpayments are views of one page, under one head (`Views.tsx`).
// Billing stands on the quiet ground of Home and Tasks: the views are the title, the states of a view stand on one tray with their count and their money, and the list lies on one white sheet.
// Layout after Stripe's invoices (a state is a tile with its count, and choosing it filters the list), Midday's (the money of each state in the same tile) and Airwallex's (filters inside the sheet of the list).
import { Dropdown } from 'antd';
import { type MouseEvent, type ReactNode, createContext, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router';
import { formatMoney, formatNumber } from '../../lib/format';
import { States as Pills, useLeave, useViews, viewPath, type ViewDef } from '../../platform/Views';
import { Icon } from '../../ui/Icon';
import { Head, Page, TitleMark } from '../../ui/Page';
import { useSize } from '../../ui/size';

/** Where the states of a view are drawn: between the title and the sheet, whichever part of the page names them. */
const TraySlot = createContext<HTMLElement | null>(null);
interface State<V extends string> { value: V; label: string; count?: number; late?: boolean; /** The money behind the count. Null for whoever may not see amounts. */ sum?: number | null }
/** The states of a view. With money they are tiles on one tray, without it the pills that every page has. */
export function States<V extends string>({ options, value, onChange, go }: { options: Array<State<V> | false>; value: V; onChange?: (value: V) => void; /** The view's own way to change the state. */ go?: (value: V) => void }) {
  const slot = useContext(TraySlot); const [, setParams] = useSearchParams(); const shown = options.filter((o): o is State<V> => Boolean(o));
  // On a phone the tray is wider than the screen: it opens with the chosen state in sight, also after the figures arrive.
  const tray = useRef<HTMLDivElement>(null); const sizes = shown.map((o) => o.count).join();
  useEffect(() => { const box = tray.current; const on = box?.querySelector<HTMLElement>('[aria-checked="true"], .is-on'); if (box && on && (on.offsetLeft + on.offsetWidth > box.clientWidth + box.scrollLeft || on.offsetLeft < box.scrollLeft)) box.scrollLeft = on.offsetLeft - (box.clientWidth - on.offsetWidth) / 2; }, [value, sizes, slot]);
  const leave = useLeave(); const pick = (v: V) => leave(() => { if (go) go(v); else setParams((now) => { const next = new URLSearchParams(now); if (v === shown[0]!.value) next.delete('tab'); else next.set('tab', v); return next; }); onChange?.(v); });
  // Every tile holds a figure. The states without one stand together behind the last tile, which names the chosen one.
  const tiles = shown.filter((o) => o.count !== undefined); const quiet = shown.filter((o) => o.count === undefined); const chosen = quiet.find((o) => o.value === value);
  const drawn = shown.some((o) => o.sum !== undefined)
    ? <div className="bl-tray" ref={tray}><div role="radiogroup" aria-label="Show">{tiles.map((o) => (
      <button key={o.value} type="button" role="radio" aria-checked={o.value === value} className={[!o.count && 'is-none', o.late && o.count && 'is-late'].filter(Boolean).join(' ') || undefined} onClick={() => pick(o.value)}>
        <span>{o.label}</span><b>{formatNumber(o.count!)}</b>{o.sum !== undefined && o.sum !== null && o.count !== 0 && <small>{formatMoney(o.sum)}</small>}
      </button>))}</div>
      {quiet.length > 0 && <Dropdown trigger={['click']} menu={{ selectedKeys: chosen ? [chosen.value] : [], items: quiet.map((o) => ({ key: o.value, label: o.label, onClick: () => pick(o.value) })) }}><button type="button" className={chosen ? 'bl-tray-more is-on' : 'bl-tray-more'}><span>{chosen?.label ?? 'More'}</span><Icon name="down" size={12} /></button></Dropdown>}</div>
    : <Pills<V> options={options} value={value} go={go} onChange={onChange} />;
  return slot ? createPortal(drawn, slot) : drawn;
}

/** The ground, the title row and the sheet. `views` with one name are a plain title. `bare`: the content brings its own sheets. */
export function BillFrame<K extends string>({ title, views, status, about, actions, bare, notice, children }: { title: string; views?: Array<ViewDef<K>>; status?: ReactNode; about?: ReactNode; actions?: ReactNode; bare?: boolean; /** What is in the way, over the sheet. */ notice?: ReactNode; children: ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null); const star = useContext(TitleMark); const phone = useSize() === 'phone'; const { pathname } = useLocation(); const navigate = useNavigate(); const leave = useLeave();
  const { mine, view } = useViews(views ?? []); const first = mine[0]?.key; const to = (key: K) => (key === first ? pathname : `${pathname}?view=${key}`); const now = mine.find((v) => v.key === view);
  // A view that holds changes asks before it is left.
  const go = (key: K) => (e: MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); leave(() => void navigate(to(key))); };
  // As many as fit in one line; the one that is open always stands in it.
  const entry = (v: ViewDef<K>) => ({ key: v.key, label: <Link to={to(v.key)} onClick={go(v.key)}>{v.label}</Link> }); const line = mine.length > 4 ? mine.slice(0, 3) : mine; const shown = now && !line.includes(now) ? [...line, now] : line; const rest = mine.filter((v) => !shown.includes(v));
  return (
    <Page cards parts className="bl-ground">
      <div className="bl-top">
        {mine.length < 2 ? <p className="bl-views"><b>{title}</b></p> : phone
          ? <Dropdown trigger={['click']} menu={{ selectedKeys: view ? [view] : [], items: mine.map(entry) }}><button type="button" className="bl-views"><b>{now?.label ?? title}</b><Icon name="down" size={16} /></button></Dropdown>
          : <nav className="bl-views" aria-label={title}>{shown.map((v) => <Link key={v.key} to={to(v.key)} onClick={go(v.key)} aria-current={v.key === view ? 'page' : undefined}>{v.label}</Link>)}
            {rest.length > 0 && <Dropdown trigger={['click']} menu={{ items: rest.map(entry) }}><button type="button">More<Icon name="down" size={16} /></button></Dropdown>}</nav>}
        {star?.(title)}{status}{about && <span className="bl-about">{about}</span>}
        <Head title={title} actions={actions} />
      </div>
      <div ref={setSlot} className="bl-slot" />
      {notice}
      <TraySlot.Provider value={slot}>{bare ? children : <section className="bl-sheet-of">{children}</section>}</TraySlot.Provider>
    </Page>
  );
}
export type PaymentsView = 'remittances' | 'batches' | 'deposits' | 'unapplied' | 'posted' | 'overpayments' | 'rules';
export const PAYMENT_VIEWS: Array<ViewDef<PaymentsView>> = [
  { key: 'remittances', label: 'Remittances', may: 'remittance.view' }, { key: 'batches', label: 'Batches', may: 'payment_batch.view' }, { key: 'deposits', label: 'Bank deposits', may: 'bank_deposit.view' },
  { key: 'unapplied', label: 'Unapplied money', may: 'remittance.view' }, { key: 'posted', label: 'Posted payments', may: 'billing_transaction.view' }, { key: 'overpayments', label: 'Overpayments', may: 'overpayment_case.view' },
  // How reason codes are posted, and whose remittances post by themselves: a page of its own until 2026-12-26, with the same two rights.
  { key: 'rules', label: 'Posting rules', may: ['claim.view', 'setup.agency'] },
];
export const payments = (view: PaymentsView, query = '') => viewPath('/billing/remittances', 'remittances', view, query);
export const usePaymentsView = () => useViews(PAYMENT_VIEWS);
/** Who may open only the posting rules sees the page under their name, as on its old page. */
export function PaymentsFrame(props: { about?: ReactNode; actions?: ReactNode; children: ReactNode }) { const { mine } = usePaymentsView(); return <BillFrame title={mine.length === 1 && mine[0]!.key === 'rules' ? 'Posting rules' : 'Payments'} views={PAYMENT_VIEWS} {...props} />; }

export type ClaimsView = 'claims' | 'batches' | 'files';
export const CLAIM_VIEWS: Array<ViewDef<ClaimsView>> = [{ key: 'claims', label: 'Claims', may: 'claim.view' }, { key: 'batches', label: 'Batches', may: 'claim.view' }, { key: 'files', label: 'Payer files', may: 'claim.view&feature.agency_pages', off: '/billing/files' }];
export const claimsView = (view: ClaimsView, query = '') => viewPath('/billing/claims', 'claims', view, query);
export function ClaimsFrame(props: { notice?: ReactNode; about?: ReactNode; actions?: ReactNode; children: ReactNode }) { return <BillFrame title="Claims" views={CLAIM_VIEWS} {...props} />; }

export type ChargesView = 'charges' | 'overlaps';
export const CHARGE_VIEWS: Array<ViewDef<ChargesView>> = [{ key: 'charges', label: 'Charges', may: 'service_line.view' }, { key: 'overlaps', label: 'Program overlaps', may: 'service_line.view' }];
export const chargesView = (view: ChargesView, query = '') => viewPath('/billing/charges', 'charges', view, query);
export function ChargesFrame(props: { about?: ReactNode; actions?: ReactNode; children: ReactNode }) { return <BillFrame title="Charges" views={CHARGE_VIEWS} {...props} />; }

export type HomeView = 'home' | 'balances' | 'close';
export const HOME_VIEWS: Array<ViewDef<HomeView>> = [{ key: 'home', label: 'Overview', may: ['claim.view', 'service_line.view', 'reports.view'] }, { key: 'balances', label: 'Open balances', may: ['service_line.view', 'billing.request_write_off', 'billing.write_off'] }, { key: 'close', label: 'Month close', may: 'reports.view' }];
export const homeView = (view: HomeView, query = '') => viewPath('/billing', 'home', view, query);
export function HomeFrame(props: { bare?: boolean; status?: ReactNode; about?: ReactNode; actions?: ReactNode; children: ReactNode }) { return <BillFrame title="Billing" views={HOME_VIEWS} {...props} />; }

/** The old address of a page that is a view now, with what it was asked for. */
export function ToPayments({ view }: { view: PaymentsView }) { const { search } = useLocation(); return <Navigate replace to={payments(view, search.slice(1))} />; }
export function ToClaims({ view }: { view: ClaimsView }) { const { search } = useLocation(); return <Navigate replace to={claimsView(view, search.slice(1))} />; }
export function ToCharges({ view }: { view: ChargesView }) { const { search } = useLocation(); return <Navigate replace to={chargesView(view, search.slice(1))} />; }
export function ToHome({ view }: { view: HomeView }) { const { search } = useLocation(); return <Navigate replace to={homeView(view, search.slice(1))} />; }
