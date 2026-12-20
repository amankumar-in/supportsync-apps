// Side-by-side comparison of two versions of a care plan, and the picker for goal and action templates.
import { SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Empty, Input, Segmented, Select, Skeleton, Tag, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { cPost, errorText, useClinical } from '../api';
import { LoadError, PickTag } from '../shared';
import { queryRows, type DiffChange, type DiffGroup, type DiffItem, type GoalRow, type PlanCompare, type PlanVersion, type TemplateRow } from './data';

const PLAN_LABELS: Record<string, string> = { strengths: 'Strengths', barriers: 'Barriers', member_words: 'In the member’s own words', summary: 'Summary', domains: 'Areas with no need identified', review_cycle_months: 'Review every (months)', start_date: 'Plan start', participation_method: 'How the member took part', participants: 'Who else took part', goal_lineage_id: 'Goal it belongs to' };

function useShow() {
  const { field, option, personName, picklist } = useMeta();
  const domainLabel = (key: string) => picklist('care_domain')?.options.find((o) => o.value === key)?.label ?? key;
  return {
    label: (object: string, key: string) => PLAN_LABELS[key] ?? field(object, key)?.label ?? key,
    value: (object: string, key: string, value: unknown): string => {
      if (value === null || value === undefined || value === '' || (Array.isArray(value) && !value.length)) return 'Empty';
      if (key === 'domains') { const keys = Object.entries(value as Record<string, string>).filter(([, v]) => v === 'no_need').map(([k]) => domainLabel(k)); return keys.length ? keys.join(', ') : 'Empty'; }
      if (key === 'objectives') return (value as Array<{ text?: string; target?: string; status?: string }>).map((o, i) => `${i + 1}. ${o.text ?? ''}${o.target ? ` (target: ${o.target})` : ''}${o.status ? ` [${o.status.replace(/_/g, ' ')}]` : ''}`).join('\n');
      if (key === 'goal_lineage_id') return 'Moved to another goal';
      const def = field(object, key);
      if (def?.type === 'picklist') return option(def.picklist, value)?.label ?? String(value);
      if (def?.type === 'multipicklist') return (value as unknown[]).map((v) => option(def.picklist, v)?.label ?? String(v)).join(', ');
      if (def?.type === 'user') return personName(value);
      if (def?.type === 'date') return formatDate(value);
      if (def?.type === 'boolean') return value ? 'Yes' : 'No';
      if (key === 'progress_pct') return `${String(value)}%`;
      return typeof value === 'object' ? JSON.stringify(value) : String(value);
    },
  };
}

function Changes({ object, changes }: { object: string; changes: DiffChange[] }) {
  const show = useShow();
  return (
    <div className="clp-diff-rows">
      {changes.map((change) => (
        <div key={change.field} className="clp-diff-row">
          <div className="clp-diff-field">{show.label(object, change.field)}</div>
          <div className="clp-diff-before"><span className="clp-diff-cap">Before</span><span className="cl-pre">{show.value(object, change.field, change.from)}</span></div>
          <div className="clp-diff-after"><span className="clp-diff-cap">Now</span><span className="cl-pre">{show.value(object, change.field, change.to)}</span></div>
        </div>
      ))}
    </div>
  );
}

function Group({ title, object, titleField, group }: { title: string; object: string; titleField: string; group: DiffGroup }) {
  const total = group.added.length + group.removed.length + group.changed.length;
  const item = (row: DiffItem) => String(row[titleField] ?? 'Untitled');
  return (
    <section className="clp-diff-group">
      <Typography.Title level={5}>{title} <Typography.Text type="secondary" className="clp-diff-count">{total ? `${total} ${total === 1 ? 'change' : 'changes'}` : 'no changes'}</Typography.Text></Typography.Title>
      {group.added.map((row) => <div key={`a-${row.lineage_id}`} className="clp-diff-item clp-diff-added"><Tag color="green" variant="outlined">Added</Tag><span className="cl-pre">{item(row)}</span></div>)}
      {group.removed.map((row) => <div key={`r-${row.lineage_id}`} className="clp-diff-item clp-diff-removed"><Tag color="red" variant="outlined">Removed</Tag><span className="cl-pre">{item(row)}</span></div>)}
      {group.changed.map((row) => (
        <div key={`c-${row.lineage_id}`} className="clp-diff-item clp-diff-changed">
          <div><Tag color="gold" variant="outlined">Changed</Tag><Typography.Text strong>{row.title || 'Untitled'}</Typography.Text></div>
          <Changes object={object} changes={row.changes} />
        </div>
      ))}
    </section>
  );
}

export function CompareDrawer({ open, onClose, planId, versions }: { open: boolean; onClose: () => void; planId: string; versions: PlanVersion[] }) {
  const others = versions.filter((v) => v.id !== planId);
  const current = versions.find((v) => v.id === planId);
  const [chosen, setChosen] = useState<string | undefined>();
  const fallback = others.find((v) => current && v.version === current.version - 1)?.id ?? others[0]?.id;
  const withId = chosen && others.some((v) => v.id === chosen) ? chosen : fallback;
  const compare = useClinical<PlanCompare>(['care-plan-compare', planId, withId], open && withId ? `/care-plans/${planId}/compare?with=${withId}` : null);
  return (
    <Drawer open={open} onClose={onClose} title="Compare versions" size={820} destroyOnHidden>
      {!others.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="This is the first version of the plan, so there is nothing to compare it with yet." /> : (
        <div className="cl-stack">
          <div className="cl-row">
            <span>Version {current?.version} compared with</span>
            <Select aria-label="Version to compare with" className="clp-compare-select" value={withId} onChange={setChosen} options={others.map((v) => ({ value: v.id, label: `Version ${v.version} (${v.status.replace(/_/g, ' ')})` }))} />
          </div>
          {compare.isLoading ? <Skeleton active /> : compare.error ? <LoadError error={compare.error} onRetry={() => void compare.refetch()} /> : !compare.data?.diff ? <Alert type="info" showIcon title={compare.data?.message ?? 'Nothing to compare.'} /> : (
            <>
              <Typography.Text type="secondary">“Before” is version {compare.data.from?.version}. “Now” is version {compare.data.to.version}. Approved versions are compared as they were approved.</Typography.Text>
              {compare.data.diff.unchanged && <Alert type="success" showIcon title="These two versions are the same." />}
              {compare.data.diff.plan.length > 0 && <section className="clp-diff-group"><Typography.Title level={5}>About the member and the plan</Typography.Title><Changes object="care_plan" changes={compare.data.diff.plan} /></section>}
              <Group title="Goals" object="care_plan_goal" titleField="goal" group={compare.data.diff.goals} />
              <Group title="Actions" object="care_plan_intervention" titleField="description" group={compare.data.diff.interventions} />
            </>
          )}
        </div>
      )}
    </Drawer>
  );
}

export function TemplateDrawer({ open, onClose, onApplied, planId, goals }: { open: boolean; onClose: () => void; onApplied: () => void; planId: string; goals: GoalRow[] }) {
  const { can, picklist } = useMeta();
  const { message } = App.useApp();
  const [kind, setKind] = useState<'goal' | 'intervention'>('goal');
  const [q, setQ] = useState('');
  const [domain, setDomain] = useState<string | undefined>();
  const [goalId, setGoalId] = useState<string | undefined>();
  const [busy, setBusy] = useState<string | null>(null);
  const templates = useQuery({ queryKey: ['records', 'care_plan_template', 'picker'], enabled: open, queryFn: () => queryRows<TemplateRow>('care_plan_template', { filters: [{ field: 'status', op: 'eq', value: 'active' }], pageSize: 200, sort: [{ field: 'title', dir: 'asc' }] }) });
  const shown = useMemo(() => (templates.data ?? []).filter((t) => t.kind === kind && (!domain || t.domain === domain) && (!q.trim() || `${t.title} ${t.text} ${t.problem ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))), [templates.data, kind, domain, q]);
  const targetGoal = goalId && goals.some((g) => g.id === goalId) ? goalId : goals[0]?.id;
  const apply = async (template: TemplateRow) => {
    setBusy(template.id);
    try {
      await cPost(`/care-plans/${planId}/apply-template`, { templateId: template.id, ...(template.kind === 'intervention' ? { goalId: targetGoal } : {}) });
      message.success(template.kind === 'goal' ? 'Goal added from the library. Edit the wording to fit this member.' : 'Action added from the library.');
      onApplied();
    } catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  const seed = async () => {
    setBusy('seed');
    try { const r = await cPost<{ created: number }>('/care-plans/library/seed'); message.success(r.created ? `${r.created} starter templates added` : 'The library already has templates.'); await templates.refetch(); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  return (
    <Drawer open={open} onClose={onClose} title="Add from the goal and action library" size={640} destroyOnHidden extra={<Link to="/care-plans/library">Manage library</Link>}>
      <div className="cl-stack">
        <Typography.Text type="secondary">A template copies wording you can edit. It never fills in the member’s own words.</Typography.Text>
        <Segmented block value={kind} onChange={(v) => setKind(v as 'goal' | 'intervention')} options={[{ value: 'goal', label: 'Goals' }, { value: 'intervention', label: 'Actions' }]} />
        <div className="cl-row">
          <Input className="cl-grow" allowClear prefix={<SearchOutlined />} placeholder="Search the library" aria-label="Search the library" value={q} onChange={(e) => setQ(e.target.value)} />
          <Select className="clp-compare-select" allowClear placeholder="Any area of need" aria-label="Area of need" value={domain} onChange={setDomain} options={(picklist('care_domain')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        </div>
        {kind === 'intervention' && (goals.length
          ? <div className="cl-row"><span>Add the action to</span><Select className="cl-grow" aria-label="Goal to add the action to" value={targetGoal} onChange={setGoalId} options={goals.map((g) => ({ value: g.id, label: g.goal }))} /></div>
          : <Alert type="info" showIcon title="Add a goal first. Every action belongs to a goal." />)}
        {templates.isLoading ? <Skeleton active /> : templates.error ? <LoadError error={templates.error} onRetry={() => void templates.refetch()} /> : !(templates.data ?? []).length ? (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="The library is empty.">
            {can('setup.customize') ? <Button type="primary" loading={busy === 'seed'} onClick={() => void seed()}>Add the starter library</Button> : <Typography.Text type="secondary">Ask an administrator to add templates.</Typography.Text>}
          </Empty>
        ) : !shown.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No templates match." /> : (
          <ul className="clp-template-list">
            {shown.map((t) => (
              <li key={t.id} className="clp-template">
                <div className="cl-grow">
                  <div className="cl-row"><Typography.Text strong>{t.title}</Typography.Text><PickTag list="care_domain" value={t.domain} /></div>
                  <div className="cl-pre">{t.text}</div>
                  {t.measurable && <div className="cl-muted cl-small">Measured by: {t.measurable}</div>}
                  {(t.interventions ?? []).length > 0 && <div className="cl-muted cl-small">Comes with {(t.interventions ?? []).length} {(t.interventions ?? []).length === 1 ? 'action' : 'actions'}: {(t.interventions ?? []).map((a) => a.description).join(' · ')}</div>}
                  {t.frequency && <div className="cl-muted cl-small">How often: {t.frequency}</div>}
                </div>
                <Button type="primary" ghost loading={busy === t.id} disabled={t.kind === 'intervention' && !targetGoal} onClick={() => void apply(t)}>Add</Button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Drawer>
  );
}
