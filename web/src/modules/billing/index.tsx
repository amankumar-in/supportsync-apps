// Billing workbench: charges, claims, batches and payer files, remittances, denials and follow-up, reports and setup.
import { later, lazy } from '../../lib/ahead';
import { Navigate, useParams } from 'react-router';
import { registerModule, registerRecordExtras, registerListAction, registerTabsLeftOut } from '../registry';
import { useMeta } from '../../lib/meta';
import '../../styles/billing.css';
import { AuthRequestButton, AuthRequestHistory } from './AuthRequest';
import { PriorClaimButton } from './PriorClaim';
import { NoteChargeBanner } from './RecordExtras';

const MemberBillingTab = later(() => import('./RecordExtras'), 'MemberBillingTab');
const PayerContractsTab = later(() => import('./RecordExtras'), 'PayerContractsTab');
const KnownPlans = later(() => import('./KnownPlans'), 'KnownPlans');

const page = <T extends string>(load: () => Promise<Record<T, React.ComponentType>>, name: T) => lazy(() => load().then((m) => ({ default: m[name] })));

registerListAction('payer', () => <KnownPlans />);
function useNoBilling() { const { can } = useMeta(); return !can('service_line.view') && !can('claim.view') && !can('billing.post'); }
registerRecordExtras('member', (record) => ({ tabs: [{ key: 'billing', label: 'Billing', children: <MemberBillingTab member={record} /> }] }));
// A role that sees nothing of billing gets no Billing tab: a tab never leads to a closed page.
registerTabsLeftOut('member', ['billing'], useNoBilling);
registerRecordExtras('note', (record) => ({ banner: <NoteChargeBanner note={record} /> }));
registerRecordExtras('authorization', (record) => ({ actions: <AuthRequestButton authorization={record} />, tabs: [{ key: 'billing-use', label: 'Requests to the plan', children: <AuthRequestHistory authorization={record} /> }] }));
registerRecordExtras('legacy_claim', (record) => ({ actions: <PriorClaimButton claim={record} /> }));
registerRecordExtras('payer', (record) => ({ tabs: [{ key: 'billing-contracts', label: 'Contracts and rates', children: <PayerContractsTab payer={record} /> }] }));

/** A billing record has one page: tasks, search and links that name the record lead there. */
const toPage = (at: string) => function ToPage() { return <Navigate replace to={`${at}${useParams().id ?? ''}`} />; };
const toSetup = (area: string) => toPage(`/billing/setup/${area}/`);

registerModule({
  // Leading slashes match the routes named on the billing record types, so the menu shows one entry for each.
  routes: [
    { path: '/billing', element: page(() => import('./BillingHome'), 'BillingHome') },
    { path: '/billing/charges', element: page(() => import('./ChargesPage'), 'ChargesPage') },
    { path: '/billing/fixes', element: page(() => import('./MyFixesPage'), 'MyFixesPage') },
    { path: '/billing/claims', element: page(() => import('./ClaimsPage'), 'ClaimsPage') },
    { path: '/billing/claims/print', element: page(() => import('./ClaimPrint'), 'ClaimPrintPage') },
    { path: '/billing/claims/:id', element: page(() => import('./ClaimPage'), 'ClaimPage') },
    { path: '/billing/batches', element: page(() => import('./BatchesPage'), 'BatchesPage') },
    { path: '/billing/files', element: page(() => import('./PayerFilesPage'), 'PayerFilesPage') },
    { path: '/billing/batches/:id', element: page(() => import('./BatchPage'), 'BatchPage') },
    { path: '/billing/remittances', element: page(() => import('./RemittancesPage'), 'RemittancesPage') },
    { path: '/billing/remittances/new', element: page(() => import('./RemitAdd'), 'RemitAddPage') },
    { path: '/billing/remittances/:id', element: page(() => import('./RemittancePage'), 'RemittancePage') },
    { path: '/billing/unapplied', element: page(() => import('./PayerCredits'), 'UnappliedPage') },
    { path: '/billing/unapplied/:id', element: page(() => import('./PayerCredits'), 'UnappliedItemPage') },
    { path: '/billing/payment-batches', element: page(() => import('./PaymentBatches'), 'PaymentBatchesPage') },
    { path: '/billing/payment-batches/:id', element: page(() => import('./PaymentBatches'), 'PaymentBatchPage') },
    { path: '/billing/deposits', element: page(() => import('./Deposits'), 'DepositsPage') },
    { path: '/billing/posted', element: page(() => import('./PostingsPage'), 'PostingsPage') },
    { path: '/billing/posted/print', element: page(() => import('./PostingsPage'), 'PostingsPrintPage') },
    { path: '/billing/posting-rules', element: page(() => import('./PostingRules'), 'PostingRulesPage') },
    { path: '/billing/follow-up', element: page(() => import('./FollowUpPage'), 'FollowUpPage') },
    { path: '/billing/follow-up/:id', element: page(() => import('./FollowUpItem'), 'FollowUpItemPage') },
    { path: '/billing/follow-up/:id/letter', element: page(() => import('./LetterPage'), 'LetterPage') },
    { path: '/billing/playbook', element: page(() => import('./PlaybookPage'), 'PlaybookPage') },
    { path: '/billing/balances', element: page(() => import('./BalancesPage'), 'BalancesPage') },
    { path: '/billing/program-overlaps', element: page(() => import('./ProgramOverlapsPage'), 'ProgramOverlapsPage') },
    { path: '/billing/overpayments', element: page(() => import('./OverpaymentsPage'), 'OverpaymentsPage') },
    { path: '/billing/overpayments/:id', element: page(() => import('./OverpaymentsPage'), 'OverpaymentPage') },
    { path: '/billing/month-close', element: page(() => import('./MonthClose'), 'MonthClosePage') },
    { path: '/billing/reports', element: page(() => import('./ToReport'), 'BillingReportsPage') },
    { path: '/billing/expected-charges', element: page(() => import('./ExpectedCharges'), 'ExpectedChargesPage') },
    { path: '/billing/member-accounts/:id', element: page(() => import('./MemberAccountPage'), 'MemberAccountPage') },
    { path: '/billing/member-accounts', element: page(() => import('./MemberAccountsPage'), 'MemberAccountsPage') },
    { path: '/o/service_line/:id', element: toPage('/billing/charges?tab=all&charge=') },
    { path: '/o/claim/:id', element: toPage('/billing/claims/') },
    { path: '/o/remittance/:id', element: toPage('/billing/remittances/') },
    { path: '/o/work_item/:id', element: toPage('/billing/follow-up/') },
    { path: '/o/overpayment_case/:id', element: toPage('/billing/overpayments/') },
    { path: '/o/billing_batch/:id', element: toPage('/billing/batches/') },
    { path: '/o/payer_contract/:id', element: toSetup('contracts') },
    { path: '/o/billing_route/:id', element: toSetup('routes') },
    { path: '/o/billing_change/:id', element: toSetup('changes') },
    { path: '/billing/setup', element: page(() => import('./BillingSetupPage'), 'BillingSetupPage') },
    { path: '/billing/setup/:area', element: page(() => import('./BillingSetupPage'), 'BillingSetupAreaPage') },
    { path: '/billing/setup/:area/:id', element: page(() => import('./BillingSetupPage'), 'BillingSetupAreaPage') },
  ],
  nav: [
    { key: 'billing-home', label: 'Billing home', path: '/billing', group: 'billing', permission: 'claim.view', order: 1 },
    { key: 'billing-charges', label: 'Charges', path: '/billing/charges', group: 'billing', permission: 'service_line.view', order: 2 },
    { key: 'billing-claims', label: 'Claims', path: '/billing/claims', group: 'billing', permission: 'claim.view', order: 3 },
    { key: 'billing-month-close', label: 'Month close', path: '/billing/month-close', group: 'billing', permission: 'reports.view', order: 8.5 },
    { key: 'billing-batches', label: 'Batches', path: '/billing/batches', group: 'billing', permission: 'claim.view', order: 4 },
    { key: 'billing-files', label: 'Payer files', path: '/billing/files', group: 'billing', permission: 'claim.view', order: 4.5 },
    { key: 'billing-remittances', label: 'Remittances', path: '/billing/remittances', group: 'billing', permission: 'remittance.view', order: 5 },
    { key: 'billing-posted', label: 'Posted payments', path: '/billing/posted', group: 'billing', permission: 'billing_transaction.view', order: 5.1 },
    { key: 'billing-unapplied', label: 'Unapplied money', path: '/billing/unapplied', group: 'billing', permission: 'remittance.view', order: 5.2 },
    { key: 'billing-payment-batches', label: 'Payment batches', path: '/billing/payment-batches', group: 'billing', permission: 'payment_batch.view', order: 5.3 },
    { key: 'billing-deposits', label: 'Bank deposits', path: '/billing/deposits', group: 'billing', permission: 'bank_deposit.view', order: 5.4 },
    { key: 'billing-posting-rules', label: 'Posting rules', path: '/billing/posting-rules', group: 'billing', permission: 'claim.view', order: 5.5 },
    { key: 'billing-follow-up', label: 'Denials and follow-up', path: '/billing/follow-up', group: 'billing', permission: 'work_item.view', order: 6 },
    { key: 'billing-balances', label: 'Open balances', path: '/billing/balances', group: 'billing', permission: 'service_line.view', order: 6.2 },
    { key: 'billing-program-overlaps', label: 'Program overlaps', path: '/billing/program-overlaps', group: 'billing', permission: 'service_line.view', order: 6.3 },
    { key: 'billing-overpayments', label: 'Overpayments', path: '/billing/overpayments', group: 'billing', permission: 'overpayment_case.view', order: 6.4 },
    { key: 'billing-reports', label: 'Billing reports', path: '/billing/reports', group: 'billing', permission: 'reports.view', order: 7 },
    { key: 'billing-setup', label: 'Billing setup', path: '/billing/setup', group: 'billing', permission: 'payer_contract.view', order: 8 },
  ],
});
