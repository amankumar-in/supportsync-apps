// Billing setup: who bills, the terms and rates agreed with each payer, the code library, the rules claims follow, and what is connected.
import { BookOutlined } from '@ant-design/icons';
import { Alert, Button, Tabs } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { BillingPage, NoAccess, usePhone } from './shared';
import { SetupChargeTemplates } from './chargeTemplates';
import { SetupChanges } from './SetupChanges';
import { SetupClaimSettings } from './SetupClaimSettings';
import { SetupCodes } from './SetupCodes';
import { SetupConnections } from './SetupConnections';
import { SetupContracts } from './SetupContracts';
import { SetupFeeSchedule } from './SetupFeeSchedule';
import { SetupProviders } from './SetupProviders';
import { SetupCodeTables } from './SetupCodeTables';
import { SetupMedicare } from './SetupMedicare';
import { SetupMemberBilling } from './SetupMemberBilling';
import { SetupRoutes } from './SetupRoutes';
import { SetupReferenceDrawer } from './SetupReference';

const TABS = ['providers', 'contracts', 'fees', 'codes', 'templates', 'tables', 'claims', 'routes', 'member', 'medicare', 'connections', 'changes'] as const;
type TabKey = typeof TABS[number];

export function BillingSetupPage() {
  const { can } = useMeta();
  const phone = usePhone();
  const [params, setParams] = useSearchParams();
  const [lookup, setLookup] = useState(false);
  const canContracts = can('payer_contract.view');
  const canSettings = can('claim.view') || can('setup.agency');
  if (!canContracts && !canSettings && !can('billing_provider.view') && !can('service_code.view') && !can('billing_change.view')) return <NoAccess what="see billing setup" />;

  const shown: TabKey[] = TABS.filter((key) => (key === 'templates' ? can('service_line.view') : key === 'providers' ? can('billing_provider.view') : key === 'contracts' || key === 'routes' || key === 'member' || key === 'medicare' ? canContracts : key === 'codes' || key === 'tables' ? can('service_code.view') : key === 'changes' ? can('billing_change.view') : key === 'fees' ? can('fee_schedule_item.view') : canSettings));
  const asked = params.get('tab') as TabKey | null;
  const tab = asked && shown.includes(asked) ? asked : params.get('contract') && shown.includes('contracts') ? 'contracts' : shown[0]!;
  const go = (key: string) => setParams({ tab: key });
  const labels: Record<TabKey, string> = { providers: 'Billing providers', contracts: 'Payer contracts and rates', fees: 'Fee schedule', codes: 'Service codes', templates: 'Charge templates', tables: 'Code tables', claims: 'Claim settings', routes: 'Routes', member: 'Member billing', medicare: 'Medicare', connections: 'Connections', changes: 'Changes' };
  const body: Record<TabKey, React.ReactNode> = {
    providers: <SetupProviders readOnly={phone} />,
    contracts: <SetupContracts readOnly={phone} contractId={params.get('contract')} onOpen={(id) => setParams(id ? { tab: 'contracts', contract: id } : { tab: 'contracts' })} />,
    fees: <SetupFeeSchedule readOnly={phone} />,
    codes: <SetupCodes readOnly={phone} />,
    templates: <SetupChargeTemplates readOnly={phone} />,
    tables: <SetupCodeTables readOnly={phone} />,
    claims: <SetupClaimSettings readOnly={phone} />,
    routes: <SetupRoutes readOnly={phone} />,
    member: <SetupMemberBilling readOnly={phone} />,
    medicare: <SetupMedicare readOnly={phone} />,
    connections: <SetupConnections readOnly={phone} />,
    changes: <SetupChanges />,
  };

  return (
    <BillingPage
      title="Billing setup"
      actions={<Button icon={<BookOutlined />} onClick={() => setLookup(true)}>Code lookup</Button>}
    >
      {phone && <Alert type="info" showIcon className="ss-gap-bottom" title="Setup is read-only on a phone" description="Open Billing setup on a larger screen to make changes." />}
      <Tabs activeKey={tab} onChange={go} destroyOnHidden items={shown.map((key) => ({ key, label: labels[key], children: body[key] }))} />
      <SetupReferenceDrawer open={lookup} onClose={() => setLookup(false)} />
    </BillingPage>
  );
}
