// One grant after the award: what is used and what is due, its deliverables, budget, services, measures and documents. Follows the award record of the leading grants products.
import { historyItem } from '../../../platform/FieldValue';
import { App, Button, Skeleton, Tabs } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { RecordForm } from '../../../platform/RecordForm';
import { RecordHistory } from '../../../platform/RecordPage';
import { Columns, Count, Facts, Head, MoreActions, Notice, Page, Section, Side } from '../../../ui/Page';
import { BudgetTab } from './BudgetTab';
import { fundingPaths, fundingPost, useFunding, useFundingRefresh, type GrantSummary } from './data';
import { DeliverablesTab } from './DeliverablesTab';
import { DocumentsTab } from './DocumentsTab';
import { MeasuresTab } from './MeasuresTab';
import { ServicesTab } from './ServicesTab';
import { count, DeadlineTag, elapsedPercent, FormDialog, LoadError, Money, NoAccess, pct, PickTag, ReasonField, text } from './shared';

const BACK = { to: fundingPaths.home, label: 'Grants' };
const MOVE: Record<string, { ok: string; title: string; done: string; about?: string; reason?: boolean; danger?: boolean }> = {
  active: { ok: 'Activate grant', title: 'Activate grant', done: 'Grant activated', about: 'Each open deliverable gets a task for its owner, and staff can charge time to this grant.' }, closing: { ok: 'Start close-out', title: 'Start close-out', done: 'Close-out started', about: 'No more services can be linked. Open deliverables stay open.' },
  closed: { ok: 'Close grant', title: 'Close grant', done: 'Grant closed', about: 'After this, the grant is read-only.' }, declined: { ok: 'Decline', title: 'Decline', done: 'Grant declined', reason: true },
  withdrawn: { ok: 'Withdraw grant', title: 'Withdraw grant', done: 'Grant withdrawn', about: 'Its open tasks are canceled.', reason: true, danger: true }, draft: { ok: 'Return to draft', title: 'Return to draft', done: 'Grant returned to draft' },
};

export function GrantPage() {
  const { id = '' } = useParams(); const { can } = useMeta(); const allowed = can('grant.view'); const query = useFunding<GrantSummary>(['grant', id], `/grants/${id}`, allowed);
  if (!allowed) return <Page><NoAccess what="see grants" /></Page>;
  if (query.error) return <Page><Head title="Grant" back={BACK} /><LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this grant" /></Page>;
  return query.data ? <Body summary={query.data} /> : <Page><Head title="Grant" back={BACK} /><Skeleton active paragraph={{ rows: 10 }} /></Page>;
}

function Body({ summary }: { summary: GrantSummary }) {
  const { can } = useMeta(); const { message } = App.useApp(); const refresh = useFundingRefresh(); const [params, setParams] = useSearchParams(); const [editing, setEditing] = useState(false); const [move, setMove] = useState<string | null>(null);
  const g = summary.grant; const status = String(g.status); const closed = status === 'closed'; const manage = summary.can.manage && !closed; const flags = summary.flags.review + summary.flags.watch; const next = manage ? summary.next_statuses : []; const main = next.find((s) => !MOVE[s]?.danger && s !== 'declined' && s !== 'draft' && !(status === 'closing' && s === 'active') && !(s === 'closing' && !summary.period_ended));
  const tabs: Array<{ key: string; label: ReactNode; body: () => ReactNode }> = [
    { key: 'overview', label: 'Overview', body: () => <Overview summary={summary} /> },
    { key: 'deliverables', label: <>Deliverables{summary.deliverables.open + summary.deliverables.to_correct > 0 && <Count n={summary.deliverables.open + summary.deliverables.to_correct} tone={summary.deliverables.overdue || summary.deliverables.to_correct ? 'late' : undefined} />}</>, body: () => <DeliverablesTab grantId={g.id} canEdit={manage} /> },
    { key: 'budget', label: 'Budget', body: () => <BudgetTab grantId={g.id} summary={summary} canEdit={can('grants.budget')} /> },
    { key: 'services', label: <>Services{summary.services.counts_toward + summary.services.charged_to > 0 && <Count n={summary.services.counts_toward + summary.services.charged_to} />}</>, body: () => <ServicesTab grantId={g.id} summary={summary} canEdit={manage} /> },
    { key: 'measures', label: 'Measures', body: () => <MeasuresTab grantId={g.id} canEdit={manage} /> }, { key: 'documents', label: 'Documents', body: () => <DocumentsTab grantId={g.id} canEdit={manage} /> }, { key: 'history', label: 'History', body: () => <RecordHistory object="grant" id={g.id} /> },
  ];
  const tab = tabs.find((t) => t.key === params.get('tab')) ?? tabs[0]!; const asked = move ? MOVE[move] : null; const reason = Boolean(asked?.reason || (status === 'closing' && move === 'active'));
  return (
    <Page cards parts>
      <Head tab="Grant" back={BACK} title={String(g.name)} status={<PickTag list="grant_status" value={status} />} about={[g.number, `${formatDate(g.period_start)} to ${formatDate(g.period_end)}`].filter(Boolean).join(', ')}
        actions={<><MoreActions items={[...next.filter((s) => s !== main).map((s) => ({ key: s, label: MOVE[s]?.ok ?? s, danger: MOVE[s]?.danger, onClick: () => setMove(s) })), historyItem('grant', String(g.id))]}>{can('grant.edit') && !closed && <Button onClick={() => setEditing(true)}>Edit</Button>}</MoreActions>{main && <Button type="primary" disabled={main === 'closed' && summary.close_out_problems.length > 0} onClick={() => setMove(main)}>{MOVE[main]!.ok}</Button>}</>} />
      <Notice of={[
        ...summary.close_out_problems.map((p) => ({ tone: 'warn' as const, title: p.replace(/\.$/, ''), why: 'Needed before the grant can be closed.' })),
        !summary.close_out_problems.length && summary.deliverables.to_correct > 0 && { tone: 'bad', title: `${count(summary.deliverables.to_correct, 'report')} to correct`, why: 'A service changed after the report went to the funder.', action: tab.key !== 'deliverables' && <Button size="small" onClick={() => setParams({ tab: 'deliverables' })}>Show deliverables</Button> },
        flags > 0 && can('funding_flag.view') && { tone: summary.flags.review ? 'bad' : 'warn', title: `${count(flags, 'service')} may be paid twice`, why: 'A health plan is billed for a service that this grant also counts or pays.', action: <Link className="ant-btn ant-btn-default ant-btn-sm" to={`${fundingPaths.flags}&grant=${g.id}`}>Review</Link> },
      ]} />
      <Tabs className="ss-view-tabs" activeKey={tab.key} onChange={(k) => setParams(k === 'overview' ? {} : { tab: k }, { replace: true })} items={tabs.map(({ key, label }) => ({ key, label }))} />
      {tab.body()}
      <RecordForm object="grant" record={g} open={editing} onClose={() => setEditing(false)} onSaved={() => refresh()} />
      {asked && <FormDialog<{ reason?: string }> title={asked.title} ok={asked.ok} danger={asked.danger} about={asked.about} onClose={() => setMove(null)} onSave={async (v) => { await fundingPost(`/grants/${g.id}/status`, { status: move, reason: v.reason?.trim() || null }); message.success(asked.done); refresh(); }}><ReasonField optional={!reason} /></FormDialog>}
    </Page>
  );
}

function Overview({ summary: s }: { summary: GrantSummary }) {
  const { personName } = useMeta(); const g = s.grant; const award = Number(g.award_amount ?? 0); const passed = elapsedPercent(g.period_start, g.period_end, s.today);
  const at = (when: unknown, who: unknown) => `${formatDateTime(when)}${who ? `, ${personName(who)}` : ''}`;
  return (
    <Columns side={<>
      <Side title="Details"><Facts items={[
        ['Funder', g.funder_id ? <Link key="f" to={`/o/organization/${String(g.funder_id)}`}>{g._labels?.funder_id}</Link> : 'None'], Boolean(g.funder_type) && ['Funder type', <PickTag key="t" list="funder_type" value={g.funder_type} />], ['Award number', text(g.grant_number)], ['Grant manager', g.manager_id ? personName(g.manager_id) : 'No one'],
        Boolean(g.contact_id) && ['Funder contact', text(g._labels?.contact_id)], Boolean(g.program_id) && ['Program', text(g._labels?.program_id)], Boolean(g.retention_end) && ['Keep records until', formatDate(g.retention_end)], Boolean(g.activated_at) && ['Activated', at(g.activated_at, g.activated_by)], Boolean(g.closed_at) && ['Closed', at(g.closed_at, g.closed_by)], Boolean(g.status_reason) && ['Status reason', text(g.status_reason)],
      ]} /></Side>
    </>}>
      <Section title="Status"><Facts items={[
        ['Award', award > 0 ? <Money key="a" value={award} strong /> : 'Not entered'], ['Used', <span key="u"><Money value={s.budget.actual} />{award > 0 && `, ${pct(Math.round((s.budget.actual / award) * 1000) / 10)} of the award`}</span>], passed !== null && ['Period passed', pct(passed)],
        ['Next due', s.deliverables.next_due ? <DeadlineTag key="d" date={s.deliverables.next_due} /> : 'Nothing due'], ['Services', s.services.counts_toward + s.services.charged_to ? `${s.services.counts_toward} counted, ${s.services.charged_to} charged` : 'None yet'], s.documents.outstanding > 0 && ['Documents missing', `${s.documents.outstanding} of ${s.documents.total}`],
      ]} /></Section>
      <Section title="Terms"><Facts items={[
        ['Restrictions', <span key="r" className="l-any l-pre">{text(g.restrictions, 'None recorded')}</span>], Boolean(g.restrictions_source) && ['Source clause', text(g.restrictions_source)], ['May also count services a health plan paid', g.allows_payer_overlap ? `Yes. ${text(g.overlap_clause, '')}` : 'No'], Boolean(g.notes) && ['Notes', <span key="n" className="l-any l-pre">{text(g.notes)}</span>],
      ]} /></Section>
    </Columns>
  );
}
