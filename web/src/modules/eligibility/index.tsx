import { later, lazy } from '../../lib/ahead';
import { registerBulkAction, registerModule, registerRecordExtras } from '../registry';
import { CheckChosen } from './CheckChosen';
import '../../styles/eligibility.css';
import { SendTestCheckButton } from './PayerEligibility';

const MemberCoverageTab = later(() => import('./MemberCoverage'), 'MemberCoverageTab');
const PayerEligibilityTab = later(() => import('./PayerEligibility'), 'PayerEligibilityTab');

// Members: a warning when coverage is not verified this month or was not active, and a tab to check and review it.
registerRecordExtras('member', (record) => ({
  tabs: [{ key: 'eligibility', label: 'Coverage', children: <MemberCoverageTab member={record} /> }],
}));

// Payers: how eligibility questions reach this payer, and a way to test it.
registerRecordExtras('payer', (record) => ({
  actions: <SendTestCheckButton payer={record} />,
  tabs: [{ key: 'eligibility', label: 'Eligibility connection', ownWork: true, children: <PayerEligibilityTab payer={record} /> }],
}));

registerBulkAction('member', (chosen) => <CheckChosen {...chosen} />);
registerModule({
  // The leading slash matches the route named on the eligibility record types, so the menu shows one entry.
  routes: [{ path: '/o/eligibility_check/:id', element: lazy(() => import('./CheckLink')) }, { path: '/eligibility', element: lazy(() => import('./EligibilityPage').then((m) => ({ default: m.EligibilityPage }))) }, { path: '/eligibility/changes/:id', element: lazy(() => import('./Changes').then((m) => ({ default: m.CoverageChangePage }))) }],
  nav: [{ key: 'eligibility', label: 'Eligibility', path: '/eligibility', group: 'billing', permission: 'eligibility_check.view', order: 20 }],
});
