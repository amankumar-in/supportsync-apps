// Billing › Payments, the page itself: it shows the view that is asked for (`?view=`), and the old addresses of the six pages lead here.
import { Navigate, useSearchParams } from 'react-router';
import { Page } from '../../ui/Page';
import { DepositsPage } from './Deposits';
import { OverpaymentsPage } from './OverpaymentsPage';
import { UnappliedPage } from './PayerCredits';
import { PaymentBatchesPage } from './PaymentBatches';
import { usePaymentsView, type PaymentsView } from './PaymentsFrame';
import { PostingRules } from './PostingRules';
import { PostingsPage } from './PostingsPage';
import { RemitAddPanel } from './RemitAdd';
import { RemittancesView } from './RemittancesPage';
import { NoAccess, paths } from './shared';

/** Older links to lists that were once tabs of Remittances. */
const MOVED: Record<string, string> = { credits: paths.unapplied, batches: paths.paymentBatches, deposits: paths.deposits, 'to-post': paths.remittances, unmatched: `${paths.remittances}?tab=unmatched`, unreconciled: `${paths.remittances}?tab=deposit`, all: `${paths.remittances}?tab=all` };
const SHOW: Record<PaymentsView, () => React.ReactNode> = { remittances: () => <RemittancesView />, batches: () => <PaymentBatchesPage />, deposits: () => <DepositsPage />, unapplied: () => <UnappliedPage />, posted: () => <PostingsPage />, overpayments: () => <OverpaymentsPage />, rules: () => <PostingRules /> };

export function PaymentsPage() {
  const [params] = useSearchParams(); const { view, closed } = usePaymentsView(); const batch = params.get('batch'); const moved = MOVED[params.get('show') ?? ''];
  if (batch) return <Navigate replace to={paths.paymentBatch(batch)} />;
  if (moved) return <Navigate replace to={moved} />;
  // Adding a remittance needs only the right to post, as before.
  return <><RemitAddPanel />{view ? SHOW[view]() : <Page><NoAccess what={`see ${closed ?? 'payments'}`} /></Page>}</>;
}

