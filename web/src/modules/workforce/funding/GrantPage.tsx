// Grant page. Follows the Award record of Salesforce Nonprofit Cloud Grants Management (summary, budget, disbursement and
// deliverable related lists) and the Blackbaud Grantmaking grant record (status path with reasons, requirements and reports).
import { EditOutlined } from '@ant-design/icons';
import { App, Alert, Button, Descriptions, Space, Statistic, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { RecordForm } from '../../../platform/RecordForm';
import { RecordHistory } from '../../../platform/RecordPage';
import { fundingPaths, fundingPost, useFunding, useFundingRefresh, type GrantSummary } from './data';
import { BudgetTab } from './BudgetTab';
import { DeliverablesTab } from './DeliverablesTab';
import { DocumentsTab } from './DocumentsTab';
import { MeasuresTab } from './MeasuresTab';
import { ServicesTab } from './ServicesTab';
import { SpendingTab } from './SpendingTab';
import { ActionModal, elapsedPercent, FundingFrame, Loaded, Money, NoAccess, pct, PickTag, type ActionRequest } from './shared';
import { Back } from '../../../ui/Page';

const MOVE_TEXT: Record<string, { label: string; title: string; reasonRequired: boolean; reasonLabel: string; danger?: boolean }> = {
  active: { label: 'Activate', title: 'Activate grant', reasonRequired: false, reasonLabel: 'Reason' },
  closing: { label: 'Start close-out', title: 'Start close-out', reasonRequired: false, reasonLabel: 'Reason' },
  closed: { label: 'Close grant', title: 'Close grant', reasonRequired: false, reasonLabel: 'Reason' },
  declined: { label: 'Decline', title: 'Decline grant', reasonRequired: true, reasonLabel: 'Reason' },
  withdrawn: { label: 'Withdraw', title: 'Withdraw grant', reasonRequired: true, reasonLabel: 'Reason', danger: true },
  draft: { label: 'Return to draft', title: 'Return grant to draft', reasonRequired: false, reasonLabel: 'Reason' },
};

const MOVE_DONE: Record<string, string> = { active: 'Grant activated', closing: 'Close-out started', closed: 'Grant closed', declined: 'Grant declined', withdrawn: 'Grant withdrawn', draft: 'Grant returned to draft' };

export function GrantPage() {
  const { id = '' } = useParams();
  const { can } = useMeta();
  const [params, setParams] = useSearchParams();
  const allowed = can('grant.view');
  const query = useFunding<GrantSummary>(['grant', id], `/grants/${id}`, allowed);
  if (!allowed) return <FundingFrame title="Grant"><NoAccess what="see grants" /></FundingFrame>;
  const tab = params.get('tab') ?? 'overview';
  return (
    <Loaded query={query} rows={8} title="Could not load this grant">
      {(summary) => <GrantBody summary={summary} tab={tab} onTab={(key) => setParams({ tab: key }, { replace: true })} />}
    </Loaded>
  );
}

function GrantBody({ summary, tab, onTab }: { summary: GrantSummary; tab: string; onTab: (key: string) => void }) {
  const { can, personName } = useMeta();
  const { message } = App.useApp();
  const refresh = useFundingRefresh();
  const g = summary.grant;
  const [editing, setEditing] = useState(false);
  const [move, setMove] = useState<ActionRequest | null>(null);
  const status = String(g.status);
  const closed = status === 'closed';
  const manage = summary.can.manage && !closed;

  const startMove = (to: string) => {
    const text = MOVE_TEXT[to] ?? { label: to, title: to, reasonRequired: false, reasonLabel: 'Reason' };
    const needsReason = text.reasonRequired || (status === 'closing' && to === 'active');
    setMove({
      title: text.title, okText: text.label, danger: text.danger, reasonLabel: status === 'closing' && to === 'active' ? 'Reason' : text.reasonLabel, reasonRequired: needsReason,
      onSubmit: async (values) => { await fundingPost(`/grants/${g.id}/status`, { status: to, reason: values.reason || null }); message.success(MOVE_DONE[to] ?? 'Grant updated'); refresh(); },
    });
  };
  const elapsed = elapsedPercent(g.period_start, g.period_end, summary.today);
  const award = Number(g.award_amount ?? 0);
  const remaining = (award > 0 ? award : summary.budget.budgeted) - summary.budget.actual;
  const flagTotal = summary.flags.review + summary.flags.watch;

  const tabs = [
    { key: 'overview', label: 'Overview', children: (
      <div className="wf-fund-tab">
        <div className="wf-fund-stats">
          <Statistic title="Award" value={award} formatter={(v) => <Money value={v} />} />
          <Statistic title="Budgeted" value={summary.budget.budgeted} formatter={(v) => <Money value={v} />} />
          <Statistic title="Spent" value={summary.budget.actual} formatter={(v) => <Money value={v} />} suffix={summary.budget.percent !== null ? <Typography.Text type="secondary">{pct(summary.budget.percent)}</Typography.Text> : undefined} />
          <Statistic title="Remaining" value={remaining} formatter={(v) => <Money value={v} strong />} />
          <Statistic title="Period elapsed" value={elapsed ?? 0} formatter={() => pct(elapsed)} />
        </div>
        <div className="wf-fund-columns">
          <Descriptions size="small" bordered column={1} title="Award" items={[
            { key: 'funder', label: 'Funder', children: g._labels?.funder_id ? <Link to={`/o/organization/${String(g.funder_id)}`}>{g._labels.funder_id}</Link> : '—' },
            { key: 'type', label: 'Funder type', children: <PickTag list="funder_type" value={g.funder_type} /> },
            { key: 'num', label: 'Award number', children: String(g.grant_number ?? '—') },
            { key: 'period', label: 'Period', children: `${formatDate(g.period_start)} – ${formatDate(g.period_end)}` },
            { key: 'mgr', label: 'Grant manager', children: g.manager_id ? personName(g.manager_id) : '—' },
            { key: 'contact', label: 'Funder contact', children: g._labels?.contact_id ?? '—' },
            { key: 'program', label: 'Program', children: g._labels?.program_id ?? '—' },
            { key: 'source', label: 'Funding source', children: g._labels?.funding_source_id ?? '—' },
            { key: 'retention', label: 'Record retention end date', children: formatDate(g.retention_end) || '—' },
          ]} />
          <Descriptions size="small" bordered column={1} title="Terms" items={[
            { key: 'restrictions', label: 'Restrictions', children: String(g.restrictions ?? '—') },
            { key: 'rsource', label: 'Restrictions source', children: String(g.restrictions_source ?? '—') },
            { key: 'overlap', label: 'Payer overlap allowed', children: g.allows_payer_overlap ? `Yes · ${String(g.overlap_clause ?? '')}` : 'No' },
            { key: 'notes', label: 'Notes', children: String(g.notes ?? '—') },
            { key: 'activated', label: 'Activated', children: g.activated_at ? `${formatDateTime(g.activated_at)} · ${personName(g.activated_by)}` : '—' },
            ...(g.closed_at ? [{ key: 'closedAt', label: 'Closed', children: `${formatDateTime(g.closed_at)} · ${personName(g.closed_by)}` }] : []),
            ...(g.status_reason ? [{ key: 'reason', label: 'Status reason', children: String(g.status_reason) }] : []),
          ]} />
        </div>
        <div className="wf-fund-stats">
          <Statistic title="Open deliverables" value={summary.deliverables.open} suffix={summary.deliverables.overdue ? <Tag color="red" variant="filled">{summary.deliverables.overdue} overdue</Tag> : undefined} />
          <Statistic title="Next due" value={summary.deliverables.next_due ? formatDate(summary.deliverables.next_due) : 'None'} />
          <Statistic title="Services counted" value={summary.services.counts_toward} />
          <Statistic title="Services charged" value={summary.services.charged_to} suffix={<Money value={summary.services.charged_amount} muted />} />
          <Statistic title="Documents outstanding" value={summary.documents.outstanding} suffix={<Typography.Text type="secondary">of {summary.documents.total}</Typography.Text>} />
        </div>
      </div>
    ) },
    { key: 'budget', label: 'Budget', children: <BudgetTab grantId={g.id} summary={summary} closed={closed} /> },
    { key: 'spending', label: 'Spending', children: <SpendingTab grantId={g.id} summary={summary} closed={closed} /> },
    { key: 'deliverables', label: <span>Deliverables {summary.deliverables.overdue > 0 && <Tag color="red" variant="filled">{summary.deliverables.overdue}</Tag>}</span>, children: <DeliverablesTab grantId={g.id} summary={summary} closed={closed} /> },
    { key: 'measures', label: 'Measures', children: <MeasuresTab grantId={g.id} closed={closed} canManage={manage} /> },
    { key: 'services', label: <span>Services {flagTotal > 0 && <Tag color={summary.flags.review ? 'red' : 'gold'} variant="filled">{flagTotal}</Tag>}</span>, children: <ServicesTab grantId={g.id} summary={summary} closed={closed} /> },
    { key: 'documents', label: 'Documents', children: <DocumentsTab grantId={g.id} closed={closed} canManage={manage} /> },
    { key: 'history', label: 'History', children: <RecordHistory object="grant" id={g.id} /> },
  ];

  return (
    <FundingFrame
      title={String(g.name)}
      tag={<PickTag list="grant_status" value={status} />}
      actions={(
        <Space wrap>
          {manage && summary.next_statuses.map((to, i) => <Button key={to} type={i === 0 ? 'primary' : 'default'} danger={MOVE_TEXT[to]?.danger} onClick={() => startMove(to)}>{MOVE_TEXT[to]?.label ?? to}</Button>)}
          {can('grant.edit') && !closed && <Button icon={<EditOutlined />} onClick={() => setEditing(true)}>Edit grant</Button>}
        </Space>
      )}
    >
      <Typography.Text type="secondary" className="wf-fund-subhead">
        <Back to={fundingPaths.home} label="Grants" />{String(g._labels?.funder_id ?? '')}{g.number ? ` · ${String(g.number)}` : ''}
      </Typography.Text>
      {closed && <Alert type="info" showIcon className="ss-gap-bottom" title="Closed grants are read-only." />}
      {summary.close_out_problems.length > 0 && (
        <Alert type="warning" showIcon className="ss-gap-bottom" title="Close-out is not complete" description={<ul className="wf-fund-list">{summary.close_out_problems.map((p) => <li key={p}>{p}</li>)}</ul>} />
      )}
      {!summary.can.manage && !closed && <Alert type="info" showIcon className="ss-gap-bottom" title="You can view this grant but not change it." />}
      <Tabs className="wf-fund-tabs" activeKey={tabs.some((t) => t.key === tab) ? tab : 'overview'} onChange={onTab} items={tabs} destroyOnHidden />
      <RecordForm object="grant" record={g} open={editing} onClose={() => setEditing(false)} onSaved={() => refresh()} />
      <ActionModal request={move} onClose={() => setMove(null)} />
    </FundingFrame>
  );
}
