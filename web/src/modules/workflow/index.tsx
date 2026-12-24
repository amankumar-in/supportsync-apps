// Workflows on a case, the work they create, the builders in Setup, automation rules and approvals.
import { later, lazy } from '../../lib/ahead';
import '../../styles/workflow.css';
import { registerModule, registerRecordExtras } from '../registry';
import { RecordApprovalBanner, SubmitForApprovalButton } from './approvals/RecordApproval';
import { RuleButtons } from './automation/RuleButtons';

const WorkflowTab = later(() => import('./WorkflowTab'), 'WorkflowTab');

for (const object of ['episode', 'referral']) {
  registerRecordExtras(object, (record) => ({ tabs: [{ key: 'workflow', label: 'Workflow', children: <WorkflowTab object={object} recordId={record.id} /> }] }));
}
registerRecordExtras('*', (record, def) => ({ actions: <><SubmitForApprovalButton object={def.key} record={record} /><RuleButtons object={def.key} recordId={record.id} /></>, banner: <RecordApprovalBanner object={def.key} record={record} /> }));

registerModule({
  routes: [
    { path: 'approvals', element: lazy(() => import('./approvals/ApprovalsInbox').then((m) => ({ default: m.ApprovalsInbox }))) },
    { path: 'setup/workflows/*', element: lazy(() => import('./builder/WorkflowsSetup').then((m) => ({ default: m.WorkflowsSetup }))) },
    { path: 'setup/automation/*', element: lazy(() => import('./automation/AutomationSetup').then((m) => ({ default: m.AutomationSetup }))) },
    { path: 'setup/approvals', element: lazy(() => import('./approvals/ApprovalProcesses').then((m) => ({ default: m.ApprovalProcesses }))) },
  ],
  nav: [
    { key: 'approvals', label: 'Approvals', path: '/approvals', group: 'work', order: 3 },
    { key: 'setup-workflows', label: 'Workflows', path: '/setup/workflows', group: 'setup', permission: 'setup.customize', order: 6 },
    { key: 'setup-automation', label: 'Automation rules', path: '/setup/automation', group: 'setup', permission: 'automation.build', order: 7 },
    { key: 'setup-approvals', label: 'Approval processes', path: '/setup/approvals', group: 'setup', permission: 'setup.customize', order: 8 },
  ],
});
