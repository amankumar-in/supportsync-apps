// Billing setup: an index of what an agency sets up for billing, each on a page of its own. The old addresses with ?tab= still lead to the right page.
// Precedent: the setup index of the leading practice billing products, where every area says by itself whether something is open.
import { Button } from 'antd';
import { useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { Head, MoreActions, Nothing, Page, Section, Status } from '../../ui/Page';
import { ChangePage, SetupChanges } from './SetupChanges';
import { SetupChargeTemplates } from './chargeTemplates';
import { SetupClaimSettings } from './SetupClaimSettings';
import { SetupCodes } from './SetupCodes';
import { CodeTablePage, SetupCodeTables } from './SetupCodeTables';
import { SetupConnections } from './SetupConnections';
import { ContractPage, SetupContracts } from './SetupContracts';
import { SetupFeeSchedule } from './SetupFeeSchedule';
import { SetupMedicare } from './SetupMedicare';
import { SetupMemberBilling } from './SetupMemberBilling';
import { SetupClaimBoxes } from './SetupClaimBoxes';
import { SetupPlaces } from './SetupPlaces';
import { SetupProviders } from './SetupProviders';
import { SetupReferenceDrawer } from './SetupReference';
import { RoutePage, SetupRoutes } from './SetupRoutes';
import { SetupRules } from './SetupRules';
import { count, NoAccess, paths } from './shared';

type Can = (key: string) => boolean;
interface Area { key: string; label: string; what: string; page: () => React.ReactNode; one?: (id: string) => React.ReactNode; may: (can: Can) => boolean }
const settings = (can: Can) => can('claim.view') || can('setup.agency'); const contracts = (can: Can) => can('payer_contract.view');
const GROUPS: Array<{ title: string; areas: Area[] }> = [
  { title: 'Billing providers and payers', areas: [
    { key: 'providers', label: 'Billing providers', what: 'Legal name, NPI, tax ID and addresses on claims', page: () => <SetupProviders />, may: (can) => can('billing_provider.view') },
    { key: 'places', label: 'Sites, payers and staff', what: 'Which payers and staff each site can use', page: () => <SetupPlaces />, may: (can) => can('setup.agency') || contracts(can) || can('claim.view') },
    { key: 'contracts', label: 'Payer contracts and rates', what: 'Rates, units, deadlines and how claims are built', page: () => <SetupContracts />, one: (id) => <ContractPage key={id} id={id} />, may: contracts },
    { key: 'rules', label: 'Payer rules', what: 'How each payer wants services reported', page: () => <SetupRules />, may: (can) => can('payer_coding_rule.view') },
    { key: 'boxes', label: 'Claim box rules', what: 'What each payer requires in specific boxes of the claim form', page: () => <SetupClaimBoxes />, may: (can) => can('payer_coding_rule.view') || can('claim.view') },
    { key: 'fees', label: 'Fee schedule', what: 'The agency’s own charge for each code', page: () => <SetupFeeSchedule />, may: (can) => can('fee_schedule_item.view') },
    { key: 'changes', label: 'Setup changes', what: 'Setup changes that need a second person’s approval', page: () => <SetupChanges />, one: (id) => <ChangePage key={id} id={id} />, may: (can) => can('billing_change.view') },
  ] },
  { title: 'Codes', areas: [
    { key: 'codes', label: 'Service codes', what: 'Codes that charges use, with the names members see', page: () => <SetupCodes />, may: (can) => can('service_code.view') },
    { key: 'templates', label: 'Charge templates', what: 'Services that are often charged together', page: () => <SetupChargeTemplates />, may: (can) => can('service_line.view') },
    { key: 'tables', label: 'Code tables', what: 'National code lists and coding edits, by version', page: () => <SetupCodeTables />, one: (id) => <CodeTablePage key={id} id={id} />, may: (can) => can('service_code.view') },
  ] },
  { title: 'Claims and members', areas: [
    { key: 'claims', label: 'Claim settings', what: 'Approvals, charge checks, claims and payment posting', page: () => <SetupClaimSettings />, may: settings },
    { key: 'routes', label: 'Routes', what: 'Submission routes for claims, forms, and requests, by payer', page: () => <SetupRoutes />, one: (id) => <RoutePage key={id} id={id} />, may: contracts },
    { key: 'connections', label: 'Claim files and payer IDs', what: 'Test or production, sender ID and payer IDs', page: () => <SetupConnections />, may: settings },
    { key: 'medicare', label: 'Medicare', what: 'Enrollments and Medicare billing eligibility', page: () => <SetupMedicare />, may: contracts },
    { key: 'member', label: 'Member billing', what: 'Member billing and payment methods', page: () => <SetupMemberBilling />, may: contracts },
  ] },
];
const AREAS = GROUPS.flatMap((g) => g.areas);

export function BillingSetupPage() {
  const { can } = useMeta(); const phone = useSize() === 'phone'; const [params] = useSearchParams(); const [lookup, setLookup] = useState(false);
  const tab = params.get('tab'); const contract = params.get('contract');
  if (contract) return <Navigate replace to={paths.setupAt('contracts', contract)} />;
  if (tab && AREAS.some((a) => a.key === tab)) return <Navigate replace to={paths.setupAt(tab)} />;
  const groups = GROUPS.map((g) => ({ ...g, areas: g.areas.filter((a) => a.may(can)) })).filter((g) => g.areas.length);
  if (!groups.length) return <Page cards parts className="is-setup"><Head title="Billing setup" /><NoAccess what="see billing setup" /></Page>;
  return (
    <Page cards parts className="bl-setup is-setup">
      <Head title="Billing setup" actions={settings(can) && (phone ? <MoreActions items={[{ key: 'lookup', label: 'Code lookup', onClick: () => setLookup(true) }]} /> : <Button type="text" icon={<Icon name="search" />} onClick={() => setLookup(true)}>Code lookup</Button>)} />
      {groups.map((g) => (
        <Section key={g.title} title={g.title}>
          <ul className="bl-index l-list">{g.areas.map((a) => <li key={a.key}><Link to={paths.setupAt(a.key)}><b>{a.label}</b><span>{a.what}</span><em><Open area={a.key} /></em><Icon name="right" /></Link></li>)}</ul>
        </Section>
      ))}
      <SetupReferenceDrawer open={lookup} onClose={() => setLookup(false)} />
    </Page>
  );
}

/** What is open in an area, only where somebody has to act. */
function Open({ area }: { area: string }) {
  return area === 'contracts' ? <Unconfirmed /> : area === 'changes' ? <Waiting /> : area === 'providers' ? <NoProvider /> : null;
}
function Unconfirmed() {
  const q = useRecords('payer_contract', { filters: [{ field: 'terms_confirmed', op: 'ne', value: true }, { field: 'status', op: 'eq', value: 'active' }], pageSize: 1 }); const n = q.data?.total ?? 0;
  return n ? <Status tone="warn">{n} not confirmed</Status> : null;
}
function Waiting() {
  const q = useRecords('billing_change', { filters: [{ field: 'status', op: 'eq', value: 'pending' }], pageSize: 1 }); const n = q.data?.total ?? 0;
  return n ? <Status tone="warn">{count(n, 'change')} to approve</Status> : null;
}
function NoProvider() { const q = useRecords('billing_provider', { pageSize: 1 }); return q.data?.total === 0 ? <Status tone="bad">None yet</Status> : null; }

export function BillingSetupAreaPage() {
  const { can } = useMeta(); const { area: key, id } = useParams(); const area = AREAS.find((a) => a.key === key);
  const back = { to: paths.setup, label: 'Billing setup' };
  if (!area || (id && !area.one)) return <Page cards parts className="is-setup"><Head title="Page not found" back={back} /><Nothing title="Page not found in Billing setup" action={<Link to={paths.setup}>Billing setup</Link>} /></Page>;
  if (!area.may(can)) return <Page cards parts className="is-setup"><Head title={area.label} back={back} /><NoAccess what={`see ${area.label.toLowerCase()}`} /></Page>;
  return <>{id ? area.one!(id) : area.page()}</>;
}
