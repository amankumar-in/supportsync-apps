// Admin home: the steps of a new agency, every setting with a search that also finds a single field, what is shipped and what the agency changed, and requests to SupportSync.
// Precedents: Shopify and Stripe (a setup guide that ticks itself off), Google Workspace Admin and Salesforce Setup (one place, found by typing).
import { Stopped } from '../../platform/Stopped';
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import { Link, useSearchParams } from 'react-router';
import { PartTabs } from '../../platform/Views';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import { isAdmin, seesSetup } from '../../shell/nav';
import '../../styles/setup.css';
import { Head, Nothing, Page } from '../../ui/Page';
import { useOpenPlan } from '../onboarding/HomeCard';
import { AllSettings } from './home/AllSettings';
import { SetupItems } from './home/SetupItems';
import { SetupRequests } from './home/SetupRequests';
import { SetupSteps, type StepsAnswer } from './home/SetupSteps';

const TABS = ['steps', 'settings', 'items', 'requests'];
export function AdminHomePage() {
  const { can, meta } = useMeta(); const [params, setParams] = useSearchParams(); const allowed = isAdmin(can); const setsUp = seesSetup(can);
  const steps = useQuery({ queryKey: ['setup-steps'], queryFn: () => act<StepsAnswer>('show_setup_steps'), enabled: setsUp });
  const plan = useOpenPlan(setsUp);
  if (!allowed) return <Stopped kind="refused" title="Only administrators can open Admin" to={{ path: '/settings/profile', label: 'Your settings' }} />;
  if (!setsUp) return <Page cards parts><Head title={meta.agency.name} tab="Admin" /><AllSettings /></Page>;
  const open = plan ? plan.total - plan.done : steps.data ? steps.data.total - steps.data.done : 0; const asked = params.get('tab'); const tab = asked && TABS.includes(asked) ? asked : steps.data && !open ? 'settings' : 'steps';
  return <Page cards parts>
    <Head title={meta.agency.name} tab="Admin" />
    <PartTabs activeKey={tab} onChange={(t) => setParams({ tab: t }, { replace: true })} destroyOnHidden items={[
      { key: 'steps', label: open ? `Setup steps (${open})` : 'Setup steps', children: plan ? <Nothing title={`Your setup steps are in Getting started: ${plan.done} of ${plan.total} done`}><Link to="/getting-started"><Button type="primary">Open Getting started</Button></Link></Nothing> : <SetupSteps query={steps} /> },
      { key: 'settings', label: 'All settings', children: <AllSettings /> },
      { key: 'items', label: 'Shipped and changed', children: <SetupItems /> },
      { key: 'requests', label: 'Requests to SupportSync', children: <SetupRequests /> },
    ]} />
  </Page>;
}
