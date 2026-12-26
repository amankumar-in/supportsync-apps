// Billing › Payments: one page for the money that came in. Follows the payment posting area of a billing system: remittances, batches, deposits,
// unapplied money, posted payments and overpayments are views of one page, under one head (`Views.tsx`).
import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useViews, viewPath, ViewsFrame, type ViewDef } from '../../platform/Views';

export { States } from '../../platform/Views';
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
export function PaymentsFrame(props: { about?: ReactNode; actions?: ReactNode; children: ReactNode }) { const { mine } = usePaymentsView(); return <ViewsFrame title={mine.length === 1 && mine[0]!.key === 'rules' ? 'Posting rules' : 'Payments'} views={PAYMENT_VIEWS} {...props} />; }

export type ClaimsView = 'claims' | 'batches' | 'files';
export const CLAIM_VIEWS: Array<ViewDef<ClaimsView>> = [{ key: 'claims', label: 'Claims', may: 'claim.view' }, { key: 'batches', label: 'Batches', may: 'claim.view' }, { key: 'files', label: 'Payer files', may: 'claim.view&feature.agency_pages', off: '/billing/files' }];
export const claimsView = (view: ClaimsView, query = '') => viewPath('/billing/claims', 'claims', view, query);
export function ClaimsFrame(props: { about?: ReactNode; actions?: ReactNode; children: ReactNode }) { return <ViewsFrame title="Claims" views={CLAIM_VIEWS} {...props} />; }

export type ChargesView = 'charges' | 'overlaps';
export const CHARGE_VIEWS: Array<ViewDef<ChargesView>> = [{ key: 'charges', label: 'Charges', may: 'service_line.view' }, { key: 'overlaps', label: 'Program overlaps', may: 'service_line.view' }];
export const chargesView = (view: ChargesView, query = '') => viewPath('/billing/charges', 'charges', view, query);
export function ChargesFrame(props: { about?: ReactNode; actions?: ReactNode; children: ReactNode }) { return <ViewsFrame title="Charges" views={CHARGE_VIEWS} {...props} />; }

export type HomeView = 'home' | 'balances' | 'close';
export const HOME_VIEWS: Array<ViewDef<HomeView>> = [{ key: 'home', label: 'Overview', may: ['claim.view', 'service_line.view', 'reports.view'] }, { key: 'balances', label: 'Open balances', may: ['service_line.view', 'billing.request_write_off', 'billing.write_off'] }, { key: 'close', label: 'Month close', may: 'reports.view' }];
export const homeView = (view: HomeView, query = '') => viewPath('/billing', 'home', view, query);
export function HomeFrame(props: { status?: ReactNode; about?: ReactNode; actions?: ReactNode; children: ReactNode }) { return <ViewsFrame title="Billing" views={HOME_VIEWS} {...props} />; }

/** The old address of a page that is a view now, with what it was asked for. */
export function ToPayments({ view }: { view: PaymentsView }) { const { search } = useLocation(); return <Navigate replace to={payments(view, search.slice(1))} />; }
export function ToClaims({ view }: { view: ClaimsView }) { const { search } = useLocation(); return <Navigate replace to={claimsView(view, search.slice(1))} />; }
export function ToCharges({ view }: { view: ChargesView }) { const { search } = useLocation(); return <Navigate replace to={chargesView(view, search.slice(1))} />; }
export function ToHome({ view }: { view: HomeView }) { const { search } = useLocation(); return <Navigate replace to={homeView(view, search.slice(1))} />; }
