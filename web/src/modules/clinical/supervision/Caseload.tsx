// Caseload per care manager: counts by stage and what is overdue, with a drill-down to the cases behind each number.
// Counts and dates only: no clinical detail is shown here.
import { Button, Drawer, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useClinical } from '../api';
import { Status, Sums } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { Blank, Loadable, MemberLink, PickTag, StatLine } from '../shared';
import { DataTable } from '../../../platform/DataTable';
import { AssignDialog } from '../../members/AssignDialog';

const RANK = ['', 'low', 'normal', 'high', 'urgent'];
interface CaseRow {
  episode_id: string; number: string; stage: string; member_id: string; first_name: string | null; last_name: string | null; assessment_due: string | null; assessment_done: string | null;
  engagement_status: string | null; acuity: string | null; outreach_attempts: number | null; safety_hold: boolean; language: string | null;
  care_plan_due: string | null; care_plan_done: string | null; next_contact_due: string | null; contact_overdue_days: number | null; last_contact_on: string | null; authorization_ends: string | null; authorizations_ending: number; no_contact_this_month: boolean; days_since_contact: number | null; consent_expiring: boolean;
}
interface Manager {
  care_manager_id: string | null; care_manager_name: string; total: number; backup: number; stages: Record<string, number>; assessments_overdue: number; care_plans_overdue: number; no_contact_this_month: number; contact_overdue: number; no_due_date: number;
  consents_expiring: number; authorizations_ending: number; overdue_tasks: number; unsigned_notes: number; unsigned_notes_overdue: number; notes_waiting_cosign: number; referrals_follow_up_overdue: number; transitions_follow_up_overdue: number; cases: CaseRow[];
}
interface CaseloadView { today: string; scope: string; managers: Manager[] }
type CaseMetric = 'total' | 'assessments_overdue' | 'care_plans_overdue' | 'no_contact_this_month' | 'contact_overdue' | 'no_due_date' | 'consents_expiring' | 'authorizations_ending' | `stage:${string}`;
type CountKey = Exclude<keyof Manager, 'care_manager_id' | 'care_manager_name' | 'stages' | 'cases'>;

const CASE_METRICS: Array<{ key: Exclude<CaseMetric, `stage:${string}` | 'total'>; label: string; short: string }> = [
  { key: 'assessments_overdue', label: 'Assessments overdue', short: 'Assessments overdue' },
  { key: 'care_plans_overdue', label: 'Care plans overdue', short: 'Care plans overdue' },
  { key: 'no_due_date', label: 'Enrolled without an assessment or care plan due date', short: 'No due\u00a0date' },
  { key: 'no_contact_this_month', label: 'No contact this month', short: 'No contact this month' },
  { key: 'contact_overdue', label: 'Contact overdue', short: 'Contact overdue' },
  { key: 'consents_expiring', label: 'Consents ending within 30 days', short: 'Consents ending' },
  { key: 'authorizations_ending', label: 'Authorizations ending within 30 days', short: 'Authorizations ending' },
];
const WORK_METRICS: Array<{ key: CountKey; label: string; short?: string }> = [
  { key: 'overdue_tasks', label: 'Overdue tasks' }, { key: 'unsigned_notes', label: 'Unsigned notes' }, { key: 'unsigned_notes_overdue', label: 'Unsigned notes past due', short: 'Notes overdue' },
  { key: 'notes_waiting_cosign', label: 'Notes pending co-signature', short: 'Notes to co-sign' }, { key: 'referrals_follow_up_overdue', label: 'Overdue referral follow-ups', short: 'Referrals overdue' }, { key: 'transitions_follow_up_overdue', label: 'Overdue transition follow-ups', short: 'Transitions overdue' },
];

const undated = (c: CaseRow, what: 'assessment' | 'care_plan') => c.stage === 'enrolled' && !c[`${what}_due`] && !c[`${what}_done`];
const noDate = (c: CaseRow, what: 'assessment' | 'care_plan') => (undated(c, what) ? <Tag color="gold" variant="outlined">No due date</Tag> : <span className="ss-empty">—</span>);

function matches(row: CaseRow, metric: CaseMetric, today: string): boolean {
  if (metric === 'total') return true;
  if (metric.startsWith('stage:')) return row.stage === metric.slice(6);
  switch (metric) {
    case 'assessments_overdue': return Boolean(row.assessment_due && !row.assessment_done && row.assessment_due.slice(0, 10) < today);
    case 'care_plans_overdue': return Boolean(row.care_plan_due && !row.care_plan_done && row.care_plan_due.slice(0, 10) < today);
    case 'no_due_date': return undated(row, 'assessment') || undated(row, 'care_plan');
    case 'no_contact_this_month': return row.no_contact_this_month;
    case 'contact_overdue': return Boolean(row.contact_overdue_days);
    case 'consents_expiring': return row.consent_expiring;
    case 'authorizations_ending': return row.authorizations_ending > 0;
    default: return false;
  }
}

/** Numbers that are no fault by themselves. */
const FINE: string[] = ['consents_expiring', 'authorizations_ending', 'unsigned_notes', 'notes_waiting_cosign'];
/** "1 transition overdue", never "1 transitions". */
const one = (words: string, n: number) => (n === 1 ? words.replace(/(assessment|care plan|task|note|follow-up|transition|referral)s\b/, '$1') : words);
export function Caseload() {
  const phone = useSize() === 'phone';
  const { option, can } = useMeta(); const label = (list: string, value: string) => (value ? option(list, value)?.label ?? value : ''); const [assigning, setAssigning] = useState<CaseRow | null>(null);
  const query = useClinical<CaseloadView>(['caseload'], '/caseload?detail=1');
  const [drill, setDrill] = useState<{ managerId: string | null; metric: CaseMetric } | null>(null);
  const stageLabel = (stage: string) => option('episode_stage', stage)?.label ?? stage;

  const managers = useMemo(() => query.data?.managers ?? [], [query.data]);
  const stages = useMemo(() => [...new Set(managers.flatMap((m) => Object.keys(m.stages)))], [managers]);
  const sum = (key: CountKey) => managers.reduce((n, m) => n + Number(m[key] ?? 0), 0);
  const today = query.data?.today ?? '';
  // A column where everybody has nothing says nothing.
  const shownCases = CASE_METRICS.filter((m) => sum(m.key) > 0); const shownWork = WORK_METRICS.filter((m) => sum(m.key) > 0);

  const number = (m: Manager, value: number, metric: CaseMetric | null, bad?: boolean) => {
    if (!value) return <span className="ss-empty ss-num">0</span>;
    if (!metric) return <span className={`ss-num${bad ? ' cls-bad' : ''}`}>{value}</span>;
    return <Button type="link" size="small" className={`cls-count ss-num${bad ? ' cls-bad' : ''}`} aria-label={`${value}: cases for ${m.care_manager_name}`} onClick={() => setDrill({ managerId: m.care_manager_id, metric })}>{value}</Button>;
  };
  const columns: ColumnsType<Manager> = [
    { title: 'Care manager', dataIndex: 'care_manager_name', fixed: 'left', sorter: (a, b) => a.care_manager_name.localeCompare(b.care_manager_name), render: (name: string, m) => <><strong>{name}</strong>{!phone && m.care_manager_id && m.backup > 0 && <span className="cls-under">Backup for {m.backup}</span>}</> },
    { title: 'Open cases', dataIndex: 'total', align: 'right', sorter: (a, b) => a.total - b.total, defaultSortOrder: 'descend', render: (v: number, m) => number(m, v, 'total') },
    ...stages.map((stage) => ({ title: stageLabel(stage), key: `stage-${stage}`, align: 'right' as const, sorter: (a: Manager, b: Manager) => (a.stages[stage] ?? 0) - (b.stages[stage] ?? 0), render: (_: unknown, m: Manager) => number(m, m.stages[stage] ?? 0, `stage:${stage}`) })),
    ...shownCases.map((metric) => ({ title: metric.key === 'no_contact_this_month' ? 'No contact' : metric.key === 'no_due_date' ? 'Dates missing' : metric.short, key: metric.key, align: 'right' as const, sorter: (a: Manager, b: Manager) => a[metric.key] - b[metric.key], render: (_: unknown, m: Manager) => number(m, m[metric.key], metric.key, metric.key !== 'consents_expiring' && metric.key !== 'authorizations_ending') })),
    ...shownWork.map((metric) => ({ title: metric.short ?? metric.label, key: metric.key, align: 'right' as const, sorter: (a: Manager, b: Manager) => Number(a[metric.key]) - Number(b[metric.key]), render: (_: unknown, m: Manager) => number(m, Number(m[metric.key]), null, metric.key !== 'unsigned_notes' && metric.key !== 'notes_waiting_cosign') })),
  ];

  // On a phone a care manager is a name and two lines: the cases, and what is wrong.
  const lines: ColumnsType<Manager> = [columns[0]!, { title: 'Status', key: 'open', render: (_, m) => `${m.total} open` }, { title: 'Cases', key: 'cases', render: (_: unknown, m: Manager) => {
    const kinds: Array<{ key: (typeof CASE_METRICS | typeof WORK_METRICS)[number]['key']; label: string; short?: string }> = [...shownCases, ...shownWork];
    const late = (x: { label: string; short?: string }) => /overdue/i.test(x.short ?? x.label); const wrong = kinds.filter((x) => Number(m[x.key]) && !FINE.includes(x.key)).sort((a, b) => Number(late(b)) - Number(late(a)));
    return wrong.length ? <span className="cls-wrong">{wrong.map((x) => <Status key={x.key} tone={/overdue/i.test(x.short ?? x.label) ? 'bad' : 'warn'}>{Number(m[x.key])} {one((x.short ?? x.label).toLowerCase(), Number(m[x.key]))}</Status>)}</span> : stages.filter((x) => m.stages[x]).map((x) => `${m.stages[x]} ${stageLabel(x).toLowerCase()}`).join(' · ');
  } }];

  const drillManager = drill ? managers.find((m) => m.care_manager_id === drill.managerId) : undefined;
  const drillCases = drill && drillManager ? drillManager.cases.filter((c) => matches(c, drill.metric, today)) : [];
  const drillLabel = !drill ? '' : drill.metric === 'total' ? 'All open cases' : drill.metric.startsWith('stage:') ? `Stage: ${stageLabel(drill.metric.slice(6))}` : CASE_METRICS.find((m) => m.key === drill.metric)?.label ?? '';
  const caseColumns: ColumnsType<CaseRow> = [
    { title: 'Member', key: 'member', render: (_, c) => <><MemberLink id={c.member_id} name={[c.last_name, c.first_name].filter(Boolean).join(', ')} />{c.safety_hold && <Tag color="red" variant="filled">Safety hold</Tag>}</> },
    { title: 'Episode', dataIndex: 'number', render: (v: string, c) => <Link className="ss-row-link" to={`/o/episode/${c.episode_id}`}>{v}</Link> },
    { title: 'Stage', dataIndex: 'stage', render: (v: string) => <PickTag list="episode_stage" value={v} /> },
    { title: 'Engagement', dataIndex: 'engagement_status', render: (v: string | null) => (v ? <PickTag list="engagement_status" value={v} /> : <span className="ss-empty">—</span>) },
    { title: 'Acuity', dataIndex: 'acuity', sorter: (a, b) => RANK.indexOf(a.acuity ?? '') - RANK.indexOf(b.acuity ?? ''), render: (v: string | null) => (v ? <PickTag list="priority" value={v} /> : <span className="ss-empty">—</span>) },
    { title: 'Language', dataIndex: 'language', render: (v: string | null) => label('language', v ?? '') || <span className="ss-empty">—</span> },
    { title: 'Attempts', dataIndex: 'outreach_attempts', align: 'right', render: (v: number | null) => v || '' },
    { title: 'Last contact', dataIndex: 'last_contact_on', sorter: (a, b) => String(a.last_contact_on ?? '').localeCompare(String(b.last_contact_on ?? '')), render: (v: string | null, c) => (v ? <span>{formatDate(v)} <Typography.Text type="secondary">({c.days_since_contact} day{c.days_since_contact === 1 ? '' : 's'} ago)</Typography.Text></span> : <Tag color="gold" variant="outlined">No contact</Tag>) },
    { title: 'Next contact', dataIndex: 'next_contact_due', render: (v: string | null) => (v ? <span className={v.slice(0, 10) < today ? 'cls-bad' : undefined}>{formatDate(v)}</span> : <span className="ss-empty">—</span>) },
    { title: 'Assessment', key: 'assessment', render: (_, c) => (c.assessment_done ? `Done ${formatDate(c.assessment_done)}` : c.assessment_due ? <span className={c.assessment_due.slice(0, 10) < today ? 'cls-bad' : undefined}>Due {formatDate(c.assessment_due)}</span> : noDate(c, 'assessment')) },
    { title: 'Care plan', key: 'care_plan', render: (_, c) => (c.care_plan_done ? `Done ${formatDate(c.care_plan_done)}` : c.care_plan_due ? <span className={c.care_plan_due.slice(0, 10) < today ? 'cls-bad' : undefined}>Due {formatDate(c.care_plan_due)}</span> : noDate(c, 'care_plan')) },
    { title: 'Authorization ends', dataIndex: 'authorization_ends', render: (v: string | null) => (v ? formatDate(v) : <span className="ss-empty">—</span>) },
    ...(can('episode.edit') ? [{ title: '', key: 'assign', fixed: 'right' as const, render: (_: unknown, c: CaseRow) => <Button size="small" onClick={() => setAssigning(c)}>Reassign</Button> }] : []),
  ];

  return (
    <>
    <Loadable query={query} isEmpty={(d) => d.managers.length === 0} empty={<Blank>No open cases</Blank>}>
      {() => (
        <>
          {/* On a computer the row "All" says the same under each column. */}
          {phone && <><Sums of={[['Open cases', sum('total')], ['Overdue tasks', sum('overdue_tasks'), sum('overdue_tasks') ? 'bad' : undefined]]}><StatLine items={[...shownCases, ...shownWork].filter((x) => !FINE.includes(x.key) && x.key !== 'overdue_tasks').map((x) => ({ label: one((x.short ?? x.label).toLowerCase(), sum(x.key as CountKey)), value: sum(x.key as CountKey) }))} /></Sums><div className="ss-list-toolbar cls-people"><b>Care managers</b><span className="ls-sort-slot" /></div></>}
          {!phone && managers.length === 1 && <StatLine items={[{ label: 'open cases', value: sum('total') }, ...[...shownCases, ...shownWork].filter((x) => !FINE.includes(x.key)).map((x) => ({ label: one((x.short ?? x.label).toLowerCase(), sum(x.key as CountKey)), value: sum(x.key as CountKey), tone: /overdue/i.test(x.short ?? x.label) ? 'bad' as const : 'warn' as const }))]} />}
            <DataTable<Manager> opens={{ run: (m) => setDrill({ managerId: m.care_manager_id, metric: 'total' }) }}
              rowKey={(m) => m.care_manager_id ?? 'unassigned'} size="middle" columns={phone ? lines : columns} dataSource={managers} pagination={false} cards={['Status', 'Cases']} className="cls-many" tableLayout="auto" scroll={{ x: true }} showSorterTooltip={false}
              summary={managers.length > 1 && !phone ? () => (
                <DataTable.Summary.Row className="cls-total-row">
                  <DataTable.Summary.Cell index={0}>All</DataTable.Summary.Cell>
                  <DataTable.Summary.Cell index={1} align="right"><span className="ss-num">{sum('total')}</span></DataTable.Summary.Cell>
                  {stages.map((stage, i) => <DataTable.Summary.Cell key={stage} index={2 + i} align="right"><span className="ss-num">{managers.reduce((n, m) => n + (m.stages[stage] ?? 0), 0)}</span></DataTable.Summary.Cell>)}
                  {[...shownCases, ...shownWork].map((metric, i) => <DataTable.Summary.Cell key={metric.key} index={2 + stages.length + i} align="right"><span className="ss-num">{sum(metric.key as CountKey)}</span></DataTable.Summary.Cell>)}
                </DataTable.Summary.Row>
              ) : undefined}
            />
          <p className="cls-asof l-quiet">As of {formatDate(today)}</p>
          <Drawer open={Boolean(drill)} onClose={() => setDrill(null)} size="large" title={drillManager ? `${drillManager.care_manager_name}: ${drillLabel}` : 'Cases'} destroyOnHidden>
            {drillManager && (
              <div className="cl-stack">
                <div className="cls-chips" role="group" aria-label="Show">
                  {([['total', `All (${drillManager.total})`], ...CASE_METRICS.filter((m) => drillManager[m.key] > 0).map((m) => [m.key, `${m.short} (${drillManager[m.key]})`])] as Array<[CaseMetric, string]>).map(([key, text]) => (
                    <Tag.CheckableTag key={key} checked={drill?.metric === key} onChange={() => setDrill({ managerId: drillManager.care_manager_id, metric: key })}>{text}</Tag.CheckableTag>
                  ))}
                </div>
                <div className="cl-table cl-table-plain">
                  <DataTable<CaseRow> opens={{ to: (c) => `/o/episode/${c.episode_id}` }} rowKey="episode_id" size="small" columns={caseColumns} dataSource={drillCases} pagination={drillCases.length > 25 ? { pageSize: 25 } : false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No cases' }} showSorterTooltip={false} />
                </div>
              </div>
            )}
          </Drawer>
        </>
      )}
    </Loadable>
    {assigning && <AssignDialog episodeId={assigning.episode_id} member={[assigning.first_name, assigning.last_name].filter(Boolean).join(' ')} onClose={(changed) => { setAssigning(null); if (changed) void query.refetch(); }} />}
    </>
  );
}
