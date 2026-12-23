// Setup → Automation: the agency's own rules ("when this happens, do that"), what they did, the
// messages they sent or could not send, and ready-made rules to start from.
import { CopyOutlined, DeleteOutlined, EditOutlined, HistoryOutlined, PlusOutlined, ReloadOutlined, SearchOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Dropdown, Empty, Grid, Input, Result, Segmented, Select, Skeleton, Switch, Tabs, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDateTime, fromNow } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { describeAction } from '../shared/ActionsEditor';
import { describeConditions } from '../shared/ConditionEditor';
import { useBuilderOptions } from '../shared/options';
import type { Rule, RuleRun } from '../types';
import { ACTION_STATUS, CATEGORIES, RECIPES, RUN_STATUS, SERVER_STARTERS, triggerSentence, useMessages, useRefreshAutomation, useRules, useRuns, type Recipe } from './data';
import { RuleEditor, type RuleDraft } from './RuleEditor';
import { DataTable } from '../../../platform/DataTable';

const TABS = [{ key: 'rules', label: 'Rules' }, { key: 'runs', label: 'Run history' }, { key: 'messages', label: 'Messages' }, { key: 'starters', label: 'Starter rules' }];

function LoadError({ error, retry }: { error: unknown; retry: () => void }) {
  return <Result status="warning" title="Could not load data" subTitle={error instanceof Error ? error.message : undefined} extra={<Button onClick={retry}>Retry</Button>} />;
}

function StatusTag({ status }: { status: string | null }) {
  if (!status) return null;
  const info = RUN_STATUS[status];
  const tag = <Tag color={info?.color} variant="filled">{info?.label ?? status}</Tag>;
  return info?.help ? <Tooltip title={info.help}>{tag}</Tooltip> : tag;
}

// ---------- Rules ----------

function RulesTab({ onOpen, onNew, onCopy }: { onOpen: (id: string) => void; onNew: () => void; onCopy: (draft: RuleDraft) => void }) {
  const { message, modal } = App.useApp();
  const { object: getObject, option } = useMeta();
  const navigate = useNavigate();
  const refresh = useRefreshAutomation();
  const wide = Boolean(Grid.useBreakpoint().md);
  const { data, isLoading, error, refetch, isFetching } = useRules();
  const [search, setSearch] = useState('');
  const [object, setObject] = useState<string>();
  const [category, setCategory] = useState<string>();
  const [switching, setSwitching] = useState<string | null>(null);
  const optionLabel = (list: string | undefined, value: unknown) => option(list, value)?.label ?? String(value);

  const rules = useMemo(() => (data?.rules ?? []).filter((r) => (!object || r.object === object) && (!category || r.category === category) && (!search || `${r.name} ${r.description ?? ''} ${r.triggerSummary}`.toLowerCase().includes(search.toLowerCase()))), [data, object, category, search]);
  const objects = [...new Map((data?.rules ?? []).map((r) => [r.object, r.objectLabel])).entries()].map(([value, label]) => ({ value, label }));

  const toggle = async (rule: Rule, enabled: boolean) => {
    setSwitching(rule.id);
    try { await api(`/api/automation/rules/${rule.id}/enable`, { json: { enabled } }); message.success(enabled ? `“${rule.name}” turned on` : `“${rule.name}” turned off`); refresh(); }
    catch (e) { message.error(e instanceof Error ? e.message : 'Could not update rule.'); }
    finally { setSwitching(null); }
  };
  const remove = (rule: Rule) => modal.confirm({
    title: `Delete “${rule.name}”?`, content: 'The rule stops running. Run history is kept.', okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => { try { await api(`/api/automation/rules/${rule.id}`, { method: 'DELETE' }); message.success('Rule deleted'); refresh(); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not delete rule.'); } },
  });
  const copy = (rule: Rule) => onCopy({ name: `Clone of ${rule.name}`.slice(0, 160), description: rule.description ?? '', object: rule.object, category: rule.category, enabled: false, body: JSON.parse(JSON.stringify(rule.body)) as Rule['body'] });
  const menu = (rule: Rule) => ({ items: [
    { key: 'edit', icon: <EditOutlined />, label: 'Edit', onClick: () => onOpen(rule.id) },
    { key: 'copy', icon: <CopyOutlined />, label: 'Clone', onClick: () => copy(rule) },
    { key: 'runs', icon: <HistoryOutlined />, label: 'Run history', onClick: () => navigate(`/setup/automation/runs?rule=${rule.id}`) },
    { type: 'divider' as const }, { key: 'delete', icon: <DeleteOutlined />, danger: true, label: 'Delete', onClick: () => remove(rule) },
  ] });

  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  return (
    <>
      <div className="ss-list-toolbar">
        <Input className="ss-list-search" allowClear prefix={<SearchOutlined />} placeholder="Search rules" aria-label="Search rules" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select className="au-filter" allowClear placeholder="Record type" aria-label="Record type" value={object} onChange={setObject} options={objects} />
        <Select className="au-filter" allowClear placeholder="Category" aria-label="Category" value={category} onChange={setCategory} options={CATEGORIES.map((c) => ({ value: c.value, label: c.label }))} />
        <span className="ss-toolbar-spacer" />
        <Tooltip title="Refresh"><Button icon={<ReloadOutlined spin={isFetching} />} aria-label="Refresh" onClick={() => void refetch()} /></Tooltip>
        <Button type="primary" icon={<PlusOutlined />} onClick={onNew}>New rule</Button>
      </div>
      <DataTable<Rule> opens={{ run: (rule) => onOpen(rule.id) }}
        rowKey="id" loading={isLoading} dataSource={rules} pagination={{ pageSize: 25, hideOnSinglePage: true }} className="au-rules-table"
        locale={{ emptyText: (
          <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={'No rules'}>
            {data?.rules.length ? <Button onClick={() => { setSearch(''); setObject(undefined); setCategory(undefined); }}>Clear filters</Button> : <Button type="primary" icon={<PlusOutlined />} onClick={onNew}>New rule</Button>}
          </Empty>
        ) }}
        columns={[
          { title: 'Active', width: 64, render: (_, rule) => <Switch size="small" checked={rule.enabled} loading={switching === rule.id} onChange={(on) => void toggle(rule, on)} aria-label={`${rule.name}: ${rule.enabled ? 'active' : 'inactive'}`} /> },
          { title: 'Rule', render: (_, rule) => (
            <div className="au-rule-cell">
              <button type="button" className="au-link-button" onClick={() => onOpen(rule.id)}>{rule.name}</button>
              <Typography.Text type="secondary" className="au-rule-when">{triggerSentence(rule.body.trigger, getObject(rule.object), optionLabel)}{rule.body.conditions?.conditions.length ? `, if ${describeConditions(rule.object, rule.body.conditions)}` : ''}</Typography.Text>
              {!wide && <span className="au-rule-meta"><Tag variant="filled">{rule.objectLabel}</Tag>{rule.last_run_at ? <><StatusTag status={rule.last_status} /><Typography.Text type="secondary">{fromNow(rule.last_run_at)}</Typography.Text></> : <Typography.Text type="secondary">Never</Typography.Text>}</span>}
            </div>
          ) },
          { title: 'Record type', dataIndex: 'objectLabel', responsive: ['md'], width: 140 },
          { title: 'Category', responsive: ['lg'], width: 120, render: (_, rule) => { const c = CATEGORIES.find((x) => x.value === rule.category); return <Tag color={c?.color} variant="filled">{c?.label ?? rule.category}</Tag>; } },
          { title: 'Actions', responsive: ['xl'], render: (_, rule) => <Typography.Text type="secondary">{rule.body.actions.length} {rule.body.actions.length === 1 ? 'action' : 'actions'}</Typography.Text>, width: 100 },
          { title: 'Last run', responsive: ['md'], width: 170, render: (_, rule) => (rule.last_run_at ? <span className="au-rule-meta"><Tooltip title={formatDateTime(rule.last_run_at)}><span>{fromNow(rule.last_run_at)}</span></Tooltip><StatusTag status={rule.last_status} /></span> : <Typography.Text type="secondary">Never</Typography.Text>) },
          { title: 'Runs', dataIndex: 'run_count', align: 'right', responsive: ['md'], width: 80, render: (value: number) => <span className="ss-num">{value}</span> },
          { title: <span className="ss-sr-only">Actions</span>, width: 48, render: (_, rule) => <Dropdown trigger={['click']} menu={menu(rule)}><Button type="text" size="small" aria-label={`Actions for ${rule.name}`}>⋯</Button></Dropdown> },
        ]}
      />
    </>
  );
}

// ---------- Run history ----------

function RunsTab() {
  const [params, setParams] = useSearchParams();
  const { data: rulesData } = useRules();
  const ruleId = params.get('rule') ?? undefined;
  const [status, setStatus] = useState<string>();
  const [page, setPage] = useState(1);
  const { data, isLoading, error, refetch, isFetching } = useRuns({ ruleId, status, page, pageSize: 25 });
  const { data: options } = useBuilderOptions();
  const { object: getObject } = useMeta();
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  const triggerWords: Record<string, string> = { record_created: 'Record created', record_updated: 'Record changed', field_changed: 'Field changed', stage_changed: 'Stage changed', date_reached: 'Date reached', schedule: 'Schedule', inactivity: 'Inactivity', manual: 'Manual', resume: 'Resumed' };
  return (
    <>
      <div className="ss-list-toolbar">
        <Select className="au-filter-wide" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Rule" aria-label="Rule" value={ruleId} onChange={(id) => { setParams(id ? { rule: id } : {}, { replace: true }); setPage(1); }} options={(rulesData?.rules ?? []).map((r) => ({ value: r.id, label: r.name }))} />
        <Select className="au-filter" allowClear placeholder="Outcome" aria-label="Outcome" value={status} onChange={(s) => { setStatus(s); setPage(1); }} options={['success', 'partial', 'no_action', 'failed', 'waiting', 'stopped_loop', 'cancelled'].map((s) => ({ value: s, label: RUN_STATUS[s]!.label }))} />
        <span className="ss-toolbar-spacer" />
        <Tooltip title="Refresh"><Button icon={<ReloadOutlined spin={isFetching} />} aria-label="Refresh" onClick={() => void refetch()} /></Tooltip>
      </div>
      <DataTable<RuleRun> opens={null} cards={['Rule', 'Outcome', 'Actions', 'Record']}
        rowKey="id" loading={isLoading} dataSource={data?.runs ?? []} scroll={{ x: 'max-content' }}
        pagination={{ current: page, pageSize: 25, total: data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true, showTotal: (total) => `${total.toLocaleString('en-US')} ${total === 1 ? 'run' : 'runs'}` }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={'No runs'} /> }}
        expandable={{
          rowExpandable: (run) => run.steps.length > 0 || Boolean(run.error),
          expandedRowRender: (run) => (
            <div className="au-run-detail">
              {run.error && <Alert type="error" showIcon title="Error" description={run.error} className="ss-gap-bottom" />}
              {run.status === 'waiting' && run.resume_at && <Alert type="info" showIcon title={`Resumes ${formatDateTime(run.resume_at)}`} className="ss-gap-bottom" />}
              <ol className="au-run-steps">
                {run.steps.map((step) => (
                  <li key={step.index}>
                    <Tag color={ACTION_STATUS[step.status]?.color} variant="filled">{ACTION_STATUS[step.status]?.label ?? step.status}</Tag>{' '}
                    <span><Typography.Text strong>{options?.actionTypes.find((t) => t.key === step.type)?.label.replace(/ \(.*\)$/, '') ?? step.type}</Typography.Text> <Typography.Text type="secondary">{step.detail}</Typography.Text></span>
                  </li>
                ))}
              </ol>
            </div>
          ),
        }}
        columns={[
          { title: 'Date and time', width: 190, render: (_, run) => <Tooltip title={fromNow(run.started_at)}><span>{formatDateTime(run.started_at)}</span></Tooltip> },
          { title: 'Rule', render: (_, run) => <span><Link to={`/setup/automation?rule=${run.rule_id}`}>{run.rule_name}</Link> <Typography.Text type="secondary">v{run.rule_version}</Typography.Text></span> },
          { title: 'Trigger', width: 150, render: (_, run) => triggerWords[run.trigger_type] ?? run.trigger_type },
          { title: 'Record', width: 170, render: (_, run) => (run.record_id ? <Link to={`/o/${run.object}/${run.record_id}`}>Open {getObject(run.object)?.label.toLowerCase() ?? 'record'}</Link> : <span className="ss-empty">—</span>) },
          { title: 'Outcome', width: 150, render: (_, run) => <span><StatusTag status={run.status} />{run.dry_run && run.status !== 'dry_run' ? <Tag>Test</Tag> : null}</span> },
          { title: 'Actions', width: 90, align: 'right', render: (_, run) => <span className="ss-num">{run.steps.filter((s) => s.status === 'done').length}/{run.steps.length}</span> },
        ]}
      />
    </>
  );
}

// ---------- Messages ----------

const MESSAGE_STATUS: Record<string, { label: string; color: string }> = { queued: { label: 'Queued', color: 'blue' }, sent: { label: 'Sent', color: 'green' }, delivered: { label: 'Delivered', color: 'green' }, failed: { label: 'Failed', color: 'red' }, blocked: { label: 'Not sent', color: 'orange' }, refused: { label: 'Not sent', color: 'orange' } };
function MessagesTab() {
  const [status, setStatus] = useState<string>('all');
  const { data, isLoading, error, refetch } = useMessages(status === 'all' ? undefined : status);
  const { object: getObject, can } = useMeta();
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  const none = <span className="ss-empty" />;
  return (
    <>
      <div className="ss-list-toolbar">
        <Segmented value={status} onChange={(value) => setStatus(String(value))} options={[{ value: 'all', label: 'All' }, { value: 'queued', label: 'Queued' }, { value: 'sent', label: 'Sent' }, { value: 'not_sent', label: 'Not sent' }]} />
        <span className="ss-toolbar-spacer" />
        {can('message_template.view') && <Link to="/messages/templates"><Button>Message templates</Button></Link>}
      </div>
      <DataTable opens={null} cards={['Status', 'Reason', 'To', 'Template', 'Related record']}
        rowKey="id" loading={isLoading} dataSource={data?.messages ?? []} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No messages" /> }}
        columns={[
          { title: 'Created', width: 190, render: (_, m) => formatDateTime(m.created_at) },
          { title: 'To', width: 150, render: (_, m) => <>{m.member_id ? <Link to={`/o/member/${m.member_id}`}>Member</Link> : 'Other'} by {m.channel === 'sms' ? 'text' : 'email'}</> },
          { title: 'Template', width: 200, render: (_, m) => m.template ?? none },
          { title: 'Related record', width: 180, render: (_, m) => (m.object && m.record_id ? <Link to={`/o/${m.object}/${m.record_id}`}>{getObject(m.object)?.label ?? 'Record'}</Link> : none) },
          { title: 'Status', width: 120, render: (_, m) => <Tag color={MESSAGE_STATUS[m.status]?.color} variant="filled">{MESSAGE_STATUS[m.status]?.label ?? m.status}</Tag> },
          { title: 'Reason', width: 340, render: (_, m) => m.reason ?? (m.status === 'queued' && m.scheduled_at ? `Leaves ${formatDateTime(m.scheduled_at)}` : none) },
        ]}
      />
    </>
  );
}

// ---------- Ready-made rules ----------

function StartersTab({ onUse }: { onUse: (recipe: Recipe) => void }) {
  const { message } = App.useApp();
  const { object: getObject, option } = useMeta();
  const { data, isLoading, error, refetch } = useRules();
  const { data: options } = useBuilderOptions();
  const refresh = useRefreshAutomation();
  const [busy, setBusy] = useState(false);
  if (isLoading) return <Skeleton active />;
  if (error) return <LoadError error={error} retry={() => void refetch()} />;
  const installed = new Set((data?.rules ?? []).map((r) => r.seed_key).filter(Boolean));
  const missing = SERVER_STARTERS.filter((s) => !installed.has(s.seedKey));
  const install = async () => {
    setBusy(true);
    try {
      const { created } = await api<{ created: string[] }>('/api/automation/starter', { json: {} });
      if (created.length) message.success(`${created.length} starter ${created.length === 1 ? 'rule' : 'rules'} added`); else message.info('Starter rules were already added. Deleted starter rules are not added again.');
      refresh();
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not add starter rules.'); }
    finally { setBusy(false); }
  };
  const optionLabel = (list: string | undefined, value: unknown) => option(list, value)?.label ?? String(value);
  const usable = RECIPES.filter((r) => { const def = getObject(r.object); return def && r.needs.every((key) => def.fields.some((f) => f.key === key)); });
  return (
    <div className="au-gallery">
      <section aria-label="Starter pack">
        <div className="au-gallery-head">
          <div><Typography.Title level={5} className="ss-page-title">Starter pack</Typography.Title></div>
          <Button type="primary" loading={busy} disabled={!missing.length} onClick={() => void install()}>{missing.length ? `Add ${missing.length === SERVER_STARTERS.length ? 'starter pack' : `${missing.length} missing`}` : 'All added'}</Button>
        </div>
        <div className="au-cards">
          {SERVER_STARTERS.map((starter) => {
            const rule = data?.rules.find((r) => r.seed_key === starter.seedKey);
            return (
              <Card key={starter.seedKey} size="small" className="au-card" title={starter.title} extra={rule ? <Tag color={rule.enabled ? 'green' : 'default'} variant="filled">{rule.enabled ? 'Active' : 'Inactive'}</Tag> : <Tag>Not added</Tag>}>
                {rule ? <Link to={`/setup/automation?rule=${rule.id}`}>Open rule</Link> : <Typography.Text type="secondary">Default: {starter.startsOn ? 'Active' : 'Inactive'}</Typography.Text>}
              </Card>
            );
          })}
        </div>
      </section>
      <section aria-label="Examples">
        <div className="au-gallery-head"><div><Typography.Title level={5} className="ss-page-title">Examples</Typography.Title></div></div>
        <div className="au-cards">
          {usable.map((recipe) => (
            <Card key={recipe.key} size="small" className="au-card" title={recipe.title} extra={<Tag variant="filled">{getObject(recipe.object)?.label}</Tag>} actions={[<Button key="use" type="link" icon={<ThunderboltOutlined />} onClick={() => onUse(recipe)}>Use example</Button>]}>
              <Typography.Text type="secondary">{triggerSentence(recipe.body.trigger, getObject(recipe.object), optionLabel)}: {recipe.body.actions.map((a) => { const t = describeAction(a, options); return t.charAt(0).toLowerCase() + t.slice(1); }).join('; ')}.</Typography.Text>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}

// ---------- Page ----------

export function AutomationSetup() {
  const { can } = useMeta();
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState<RuleDraft | undefined>();
  const [creating, setCreating] = useState(false);
  if (!can('setup.customize')) return <Result status="403" title="Access denied" subTitle="You don't have permission to open this page. Ask your administrator for access." extra={<Link to="/"><Button type="primary">Home</Button></Link>} />;

  const segment = location.pathname.replace(/^\/setup\/automation\/?/, '').split('/')[0] || 'rules';
  const tab = TABS.some((t) => t.key === segment) ? segment : 'rules';
  const editingId = tab === 'rules' ? params.get('rule') ?? undefined : undefined;
  const openRule = (id: string) => setParams({ rule: id });
  const startNew = (initial?: RuleDraft) => { setDraft(initial); setCreating(true); if (tab !== 'rules') navigate('/setup/automation'); };
  const closeEditor = () => { setCreating(false); setDraft(undefined); if (params.get('rule')) setParams({}, { replace: true }); };

  return (
    <div className="ss-page au-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Automation rules</Typography.Title>
        </div>
      </header>
      <Tabs
        activeKey={tab} className="ss-view-tabs" destroyOnHidden
        onChange={(key) => navigate(key === 'rules' ? '/setup/automation' : `/setup/automation/${key}`)}
        items={[
          { key: 'rules', label: 'Rules', children: <RulesTab onOpen={openRule} onNew={() => startNew()} onCopy={(copy) => startNew(copy)} /> },
          { key: 'runs', label: 'Run history', children: <RunsTab /> },
          { key: 'messages', label: 'Messages', children: <MessagesTab /> },
          { key: 'starters', label: 'Starter rules', children: <StartersTab onUse={(recipe) => startNew({ name: recipe.title, description: recipe.description, object: recipe.object, category: recipe.category, enabled: false, body: JSON.parse(JSON.stringify(recipe.body)) as Recipe['body'] })} /> },
        ]}
      />
      <RuleEditor open={creating || Boolean(editingId)} ruleId={creating ? undefined : editingId} initial={draft} onClose={closeEditor} />
    </div>
  );
}
