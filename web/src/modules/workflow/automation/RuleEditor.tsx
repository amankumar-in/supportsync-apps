// The rule builder: when (trigger), only if (conditions), then (actions), with a test against a real record,
// versions and restore. Nothing takes effect until the rule is saved and turned on.
import { CheckCircleFilled, CloseCircleFilled, CopyOutlined, DeleteOutlined, ExperimentOutlined, HistoryOutlined, MinusCircleOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Alert, App, Button, Collapse, Drawer, Empty, Form, Grid, Input, InputNumber, Result, Segmented, Select, Skeleton, Space, Switch, Tag, Timeline, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { FieldDef, ObjectDef } from '../../../lib/types';
import { FieldInput, LookupInput, TimeInput } from '../../../platform/FieldInput';
import { actionsProblem, ActionsEditor, cleanActions } from '../shared/ActionsEditor';
import { cleanConditions, ConditionEditor, conditionProblem } from '../shared/ConditionEditor';
import { useWords } from '../shared/words';
import { useBuilderOptions } from '../shared/options';
import type { Rule, RuleBody, TestResult, Trigger } from '../types';
import { ACTION_STATUS, CATEGORIES, triggerProblem, triggerSentence, useRefreshAutomation, useRule, weekdayOptions, type RuleVersion } from './data';
import { DataTable } from '../../../platform/DataTable';

export interface RuleDraft { name: string; description: string; object: string; category: Rule['category']; enabled: boolean; body: RuleBody }
const TIMED: string[] = ['date_reached', 'schedule', 'inactivity'];
export const emptyDraft = (object = ''): RuleDraft => ({ name: '', description: '', object, category: 'automation', enabled: false, body: { trigger: { type: 'record_created' }, actions: [] } });

const SYSTEM_FIELDS_FOR_TRIGGER: FieldDef[] = [{ key: 'owner_id', label: 'Owner', type: 'user' }, { key: 'created_at', label: 'Created', type: 'datetime' }, { key: 'updated_at', label: 'Last modified', type: 'datetime' }];

function TriggerEditor({ def, value, onChange, kinds }: { def: ObjectDef | undefined; value: Trigger; onChange: (trigger: Trigger) => void; kinds: Array<{ key: string; label: string }> }) {
  const { picklist } = useMeta();
  const fields = [...(def?.fields.filter((f) => f.type !== 'json' && !f.sensitive) ?? []), SYSTEM_FIELDS_FOR_TRIGGER[0]!];
  const dateFields = [...(def?.fields.filter((f) => f.type === 'date' || f.type === 'datetime') ?? []), SYSTEM_FIELDS_FOR_TRIGGER[1]!, SYSTEM_FIELDS_FOR_TRIGGER[2]!];
  const stageField = def?.fields.find((f) => f.key === def.stageField);
  const stages = (picklist(stageField?.picklist)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const change = (type: string) => {
    const next: Record<string, Trigger> = {
      record_created: { type: 'record_created' }, record_updated: { type: 'record_updated' }, field_changed: { type: 'field_changed', field: '' }, stage_changed: { type: 'stage_changed' },
      date_reached: { type: 'date_reached', field: '' }, schedule: { type: 'schedule', frequency: 'daily', time: '08:00' }, inactivity: { type: 'inactivity', days: 14 },
    };
    onChange(next[type] ?? { type: 'record_created' });
  };
  const watched = value.type === 'field_changed' ? fields.find((f) => f.key === value.field) : undefined;
  return (
    <div className="au-trigger">
      <Form.Item label="Trigger" className="au-field">
        <Select className="ss-full" value={value.type} onChange={change} options={kinds.map((k) => ({ value: k.key, label: k.label }))} aria-label="Trigger" />
      </Form.Item>
      {value.type === 'field_changed' && (
        <>
          <Form.Item label="Field" className="au-field"><Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} placeholder="Select field" value={value.field || undefined} onChange={(field) => onChange({ type: 'field_changed', field })} options={fields.map((f) => ({ value: f.key, label: f.label }))} /></Form.Item>
          {watched && (
            <div className="au-two">
              <Form.Item label="From" className="au-field"><FieldInput field={{ ...watched, type: watched.type === 'multipicklist' ? 'picklist' : watched.type }} value={value.from ?? undefined} onChange={(from) => onChange({ ...value, from: from ?? undefined })} /></Form.Item>
              <Form.Item label="To" className="au-field"><FieldInput field={{ ...watched, type: watched.type === 'multipicklist' ? 'picklist' : watched.type }} value={value.to ?? undefined} onChange={(to) => onChange({ ...value, to: to ?? undefined })} /></Form.Item>
            </div>
          )}
        </>
      )}
      {value.type === 'stage_changed' && (stageField ? (
        <div className="au-two">
          <Form.Item label={`From ${stageField.label.toLowerCase()}`} className="au-field"><Select allowClear className="ss-full" placeholder="Any" value={value.from} onChange={(from) => onChange({ ...value, from: from ?? undefined })} options={stages} /></Form.Item>
          <Form.Item label={`To ${stageField.label.toLowerCase()}`} className="au-field"><Select allowClear className="ss-full" placeholder="Any" value={value.to} onChange={(to) => onChange({ ...value, to: to ?? undefined })} options={stages} /></Form.Item>
        </div>
      ) : <Alert type="warning" showIcon title={`${def?.plural ?? 'These records'} don’t have stages.`} />)}
      {value.type === 'date_reached' && (
        <>
          <Form.Item label="Date field" className="au-field"><Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} placeholder="Select field" value={value.field || undefined} onChange={(field) => onChange({ ...value, field })} options={dateFields.map((f) => ({ value: f.key, label: f.label }))} /></Form.Item>
          <Form.Item label="Timing" className="au-field" extra="Each record and date runs once. Dates more than 7 days in the past don’t run when the rule is first turned on.">
            <div className="au-inline">
              <Segmented value={value.offset?.amount ? value.offset.direction : 'on'} onChange={(mode) => onChange({ ...value, offset: mode === 'on' ? undefined : { amount: value.offset?.amount || 1, unit: value.offset?.unit ?? 'calendar_days', direction: mode as 'before' | 'after' } })} options={[{ value: 'before', label: 'Before' }, { value: 'on', label: 'On the date' }, { value: 'after', label: 'After' }]} />
              {value.offset?.amount ? (
                <>
                  <InputNumber min={1} max={3650} value={value.offset.amount} aria-label="Amount" onChange={(amount) => onChange({ ...value, offset: { ...value.offset!, amount: Number(amount) || 1 } })} />
                  <Select className="au-duration-unit" value={value.offset.unit} aria-label="Unit" onChange={(unit) => onChange({ ...value, offset: { ...value.offset!, unit } })} options={[{ value: 'calendar_days', label: 'calendar days' }, { value: 'business_days', label: 'business days' }, { value: 'hours', label: 'hours' }]} />
                </>
              ) : null}
            </div>
          </Form.Item>
        </>
      )}
      {value.type === 'schedule' && (
        <>
          <div className="au-inline">
            <Segmented value={value.frequency} onChange={(frequency) => onChange({ ...value, frequency: frequency as 'daily' | 'weekly', weekday: frequency === 'weekly' ? value.weekday ?? 1 : undefined })} options={[{ value: 'daily', label: 'Daily' }, { value: 'weekly', label: 'Weekly' }]} />
            {value.frequency === 'weekly' && <Select className="au-duration-unit" value={value.weekday ?? 1} aria-label="Day of week" onChange={(weekday) => onChange({ ...value, weekday })} options={weekdayOptions} />}
            <span>at</span>
            <span className="au-time"><TimeInput value={value.time} onChange={(time) => onChange({ ...value, time: time ?? '08:00' })} /></span>
          </div>
        </>
      )}
      {value.type === 'inactivity' && (
        <Form.Item label="Days inactive" className="au-field"><InputNumber min={1} max={3650} value={value.days} onChange={(days) => onChange({ type: 'inactivity', days: Number(days) || 1 })} /></Form.Item>
      )}
    </div>
  );
}

function showCell(value: unknown): string {
  if (value === undefined || value === null || value === '') return 'empty';
  if (Array.isArray(value)) return value.map(showCell).join(', ');
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function TestPanel({ object, def, body, problem }: { object: string; def: ObjectDef | undefined; body: RuleBody; problem: string | null }) {
  const [recordId, setRecordId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TestResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const words = useWords();
  const run = async () => {
    if (!recordId) return;
    setBusy(true); setError(null); setResult(null);
    try { setResult(await api<TestResult>('/api/automation/test', { json: { object, body, recordId } })); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not run test.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="au-test">
      <div className="au-inline">
        <span className="au-grow"><LookupInput object={object} value={recordId ?? undefined} onChange={(id) => { setRecordId(id); setResult(null); }} placeholder={`Select ${def?.label.toLowerCase() ?? 'record'}`} /></span>
        <Button icon={<ExperimentOutlined />} type="primary" ghost loading={busy} disabled={!recordId || Boolean(problem)} onClick={() => void run()}>Test</Button>
      </div>
      {problem && <Alert type="info" showIcon className="ss-gap-top" title="Complete the rule to test it" description={problem} />}
      {error && <Alert type="error" showIcon className="ss-gap-top" title="Could not run test" description={error} />}
      {result && (
        <div className="au-test-result" aria-live="polite">
          <Alert
            type={result.conditionsMet ? 'success' : 'warning'} showIcon
            title={result.conditionsMet ? 'Conditions met' : 'Conditions not met. No actions would run.'}
            description={<>{result.triggerNote ? <span>{result.triggerNote}. </span> : null}Test run. Nothing was changed.</>}
          />
          {result.conditions.length > 0 && (
            <DataTable opens={null}
              size="small" className="ss-gap-top" rowKey={(_, index) => String(index)} pagination={false} dataSource={result.conditions} scroll={{ x: 'max-content' }}
              columns={[
                { title: 'Condition', render: (_, c) => words.conditions(object, { match: 'all', conditions: [{ field: c.field, op: c.op as never, value: c.expected }] }) },
                { title: 'Record value', render: (_, c) => <Typography.Text>{showCell(c.actual)}</Typography.Text> },
                { title: 'Result', width: 110, render: (_, c) => (c.passed ? <span className="ss-yes"><CheckCircleFilled /> Met</span> : <span className="au-fail"><CloseCircleFilled /> Not met</span>) },
              ]}
            />
          )}
          {result.results.length > 0 && (
            <Timeline
              className="au-test-steps"
              items={result.results.map((step) => ({
                key: step.index,
                icon: step.status === 'failed' ? <CloseCircleFilled className="au-fail" /> : step.status === 'skipped' ? <MinusCircleOutlined /> : <CheckCircleFilled className="au-ok" />,
                content: (
                  <div>
                    <Typography.Text strong>{step.index + 1}. {body.actions[step.index] ? words.action(object, body.actions[step.index]!) : step.type}</Typography.Text>{' '}
                    <Tag color={ACTION_STATUS[step.status]?.color} variant="filled">{ACTION_STATUS[step.status]?.label ?? step.status}</Tag>
                    <div><Typography.Text type="secondary">{step.detail}</Typography.Text></div>
                  </div>
                ),
              }))}
            />
          )}
        </div>
      )}
    </div>
  );
}

function Versions({ versions, current, onRestore, busy }: { versions: RuleVersion[]; current: number; onRestore: (version: number) => void; busy: boolean }) {
  const { personName } = useMeta();
  if (!versions.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No versions" />;
  return (
    <DataTable opens={null}
      size="small" rowKey="version" pagination={false} dataSource={versions}
      columns={[
        { title: 'Version', width: 120, render: (_, v) => <span>{v.version} {v.version === current && <Tag color="green" variant="filled">Current</Tag>}</span> },
        { title: 'Name', dataIndex: 'name' },
        { title: 'Actions', width: 90, render: (_, v) => v.body.actions.length },
        { title: 'Saved', render: (_, v) => formatDateTime(v.created_at) },
        { title: 'By', render: (_, v) => (v.created_by === 'system-automation' ? 'Starter rule' : v.created_by ? personName(v.created_by) : '') },
        { title: <span className="ss-sr-only">Restore</span>, width: 110, render: (_, v) => (v.version === current ? null : <Button size="small" loading={busy} onClick={() => onRestore(v.version)}>Restore</Button>) },
      ]}
    />
  );
}

export function RuleEditor({ ruleId, initial, open, onClose }: { ruleId?: string; initial?: RuleDraft; open: boolean; onClose: (savedId?: string) => void }) {
  const { object: getObject, option } = useMeta();
  const words = useWords();
  const { message, modal } = App.useApp();
  const wide = Boolean(Grid.useBreakpoint().lg);
  const refresh = useRefreshAutomation();
  const options = useBuilderOptions(open);
  const loaded = useRule(open ? ruleId : undefined);
  const [draft, setDraft] = useState<RuleDraft>(initial ?? emptyDraft());
  const [saved, setSaved] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    if (ruleId) {
      const rule = loaded.data?.rule;
      if (!rule) return;
      const next: RuleDraft = { name: rule.name, description: rule.description ?? '', object: rule.object, category: rule.category, enabled: rule.enabled, body: rule.body };
      setDraft(next); setSaved(JSON.stringify(next));
    } else {
      const next = initial ?? emptyDraft();
      setDraft(next); setSaved(JSON.stringify(emptyDraft(next.object)));
    }
    setSaveError(null); setTried(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, ruleId, loaded.data?.rule.id, loaded.data?.rule.version, loaded.data?.rule.updated_at]);

  const def = draft.object ? getObject(draft.object) : undefined;
  const dirty = JSON.stringify(draft) !== saved;
  const optionLabel = (list: string | undefined, value: unknown) => option(list, value)?.label ?? String(value);
  const body = useMemo<RuleBody>(() => ({ trigger: draft.body.trigger, ...(draft.body.more?.length ? { more: draft.body.more } : {}), ...(draft.body.otherwise?.length ? { otherwise: cleanActions(draft.body.otherwise) } : {}), ...(cleanConditions(draft.body.conditions) ? { conditions: cleanConditions(draft.body.conditions) } : {}), actions: cleanActions(draft.body.actions) }), [draft.body]);
  const problem = !draft.object ? 'Record type is required.'
    : triggerProblem(draft.body.trigger, def)
    ?? (draft.body.actions.length === 0 ? 'Add at least one action.' : null)
    ?? (draft.body.more ?? []).map((t) => triggerProblem(t, def)).find(Boolean) ?? conditionProblem(draft.body.conditions) ?? actionsProblem(draft.body.actions) ?? actionsProblem(draft.body.otherwise ?? []);
  const nameProblem = draft.name.trim().length < 2 ? 'Rule name is required.' : null;
  const patchBody = (patch: Partial<RuleBody>) => setDraft((d) => ({ ...d, body: { ...d.body, ...patch } }));

  const sentence = `${triggerSentence(draft.body.trigger, def, optionLabel)}${body.conditions ? `, if ${words.conditions(draft.object, body.conditions)}` : ''}${draft.body.actions.length ? `, then ${draft.body.actions.map((a) => { const t = words.action(draft.object, a); return t.charAt(0).toLowerCase() + t.slice(1); }).join('; then ')}` : ''}.`;

  const close = () => {
    if (!dirty) return onClose();
    modal.confirm({ title: 'Discard changes?', content: 'Unsaved changes will be lost.', okText: 'Discard', cancelText: 'Keep editing', onOk: () => onClose() });
  };

  const save = async () => {
    setTried(true);
    if (problem || nameProblem) { message.warning(nameProblem ?? problem); return; }
    setBusy(true); setSaveError(null);
    try {
      const payload = { name: draft.name.trim(), description: draft.description.trim() || null, object: draft.object, category: draft.category, enabled: draft.enabled, body };
      const { rule } = ruleId ? await api<{ rule: Rule }>(`/api/automation/rules/${ruleId}`, { method: 'PUT', json: payload }) : await api<{ rule: Rule }>('/api/automation/rules', { json: payload });
      message.success(ruleId ? 'Rule saved' : 'Rule created');
      refresh();
      setSaved(JSON.stringify(draft));
      onClose(rule.id);
    } catch (e) {
      const text = e instanceof ApiError && e.fields.length ? `${e.message} ${e.fields.slice(0, 3).map((f) => `${f.path}: ${f.message}`).join('; ')}` : e instanceof Error ? e.message : 'Could not save rule.';
      setSaveError(text);
    } finally { setBusy(false); }
  };

  const restore = (version: number) => modal.confirm({
    title: `Restore version ${version}?`, content: 'This is saved as a new version. Nothing is lost.', okText: 'Restore',
    onOk: async () => {
      try { await api(`/api/automation/rules/${ruleId}/restore`, { json: { version } }); message.success(`Version ${version} restored`); refresh(); await loaded.refetch(); }
      catch (e) { message.error(e instanceof Error ? e.message : 'Could not restore version.'); }
    },
  });

  const remove = () => modal.confirm({
    title: 'Delete rule?', content: 'The rule stops running. Run history is kept.', okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => {
      try { await api(`/api/automation/rules/${ruleId}`, { method: 'DELETE' }); message.success('Rule deleted'); refresh(); onClose(); }
      catch (e) { message.error(e instanceof Error ? e.message : 'Could not delete rule.'); }
    },
  });

  const kinds = options.data?.triggerTypes ?? [];
  const objectOptions = (options.data?.objects ?? []).map((o) => ({ value: o.key, label: o.label }));
  const loading = options.isLoading || (Boolean(ruleId) && loaded.isLoading);
  const failed = options.error ?? (ruleId ? loaded.error : null);

  return (
    <Drawer
      open={open} onClose={close} size={wide ? 880 : 'large'} className="au-rule-drawer" destroyOnHidden mask={{ closable: !dirty }}
      title={ruleId ? 'Edit rule' : 'New rule'}
      extra={<Space><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={loading || Boolean(failed)} onClick={() => void save()}>Save</Button></Space>}
      footer={(
        <div className="au-rule-footer">
          {ruleId ? <Button danger type="text" icon={<DeleteOutlined />} onClick={remove}>Delete</Button> : <span />}
          <span className="au-inline">
            <span className="au-inline"><Switch checked={draft.enabled} onChange={(enabled) => setDraft({ ...draft, enabled })} aria-label="Rule active" /><span>{draft.enabled ? 'Active' : 'Inactive'}</span></span>
            <Button onClick={close}>Cancel</Button>
            <Button type="primary" loading={busy} disabled={loading || Boolean(failed)} onClick={() => void save()}>Save</Button>
          </span>
        </div>
      )}
    >
      {loading ? <Skeleton active paragraph={{ rows: 10 }} /> : failed ? (
        <Result status="warning" title="Could not load rule" subTitle={failed instanceof Error ? failed.message : undefined} extra={<Button onClick={() => { void options.refetch(); void loaded.refetch(); }}>Retry</Button>} />
      ) : (
        <Form layout="vertical" component="div" requiredMark={false}>
          {saveError && <Alert type="error" showIcon closable className="ss-gap-bottom" title="Rule not saved" description={saveError} onClose={() => setSaveError(null)} />}
          <div className="au-sentence" aria-live="polite"><ThunderboltOutlined /><span>{draft.object ? sentence : 'Select a record type'}</span></div>
          <Form.Item label="Rule name" required validateStatus={tried && nameProblem ? 'error' : undefined} help={tried && nameProblem ? nameProblem : undefined}>
            <Input value={draft.name} maxLength={160} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          </Form.Item>
          <Form.Item label="Description"><Input.TextArea value={draft.description} maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></Form.Item>
          <div className="au-two">
            <Form.Item label="Record type" required extra={ruleId ? 'Cannot be changed after creation.' : undefined}>
              <Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} placeholder="Select record type" disabled={Boolean(ruleId)} value={draft.object || undefined} options={objectOptions}
                onChange={(object) => setDraft({ ...draft, object, body: { trigger: { type: 'record_created' }, actions: [] } })} />
            </Form.Item>
            <Form.Item label="Category">
              <Select className="ss-full" value={draft.category} onChange={(category) => setDraft({ ...draft, category })} options={CATEGORIES.map((c) => ({ value: c.value, label: c.label }))} />
            </Form.Item>
          </div>
          {draft.object && (
            <Collapse
              className="au-sections" defaultActiveKey={['when', 'if', 'then', 'test']}
              items={[
                { key: 'when', label: <span className="au-section-title"><Tag color="blue" variant="filled">When</Tag> Trigger</span>, children: (
                  <>
                    <TriggerEditor def={def} value={draft.body.trigger} kinds={kinds} onChange={(trigger) => patchBody(TIMED.includes(trigger.type) ? { trigger, more: undefined } : { trigger })} />
                    {(draft.body.more ?? []).map((t, i) => (
                      <div key={i} className="ss-gap-top">
                        <Typography.Text type="secondary">Or</Typography.Text>
                        <TriggerEditor def={def} value={t} kinds={kinds.filter((k) => !TIMED.includes(k.key))} onChange={(next) => patchBody({ more: draft.body.more!.map((x, j) => (j === i ? next : x)) })} />
                        <Button type="link" onClick={() => patchBody({ more: draft.body.more!.filter((_, j) => j !== i) })}>Remove trigger</Button>
                      </div>
                    ))}
                    {!TIMED.includes(draft.body.trigger.type) && (draft.body.more?.length ?? 0) < 4 && <Button className="ss-gap-top" onClick={() => patchBody({ more: [...(draft.body.more ?? []), { type: 'record_updated' }] })}>Add trigger</Button>}
                  </>
                ) },
                { key: 'if', label: <span className="au-section-title"><Tag color="gold" variant="filled">Only if</Tag> Conditions {draft.body.conditions?.conditions.length ? <Tag>{draft.body.conditions.conditions.length}</Tag> : null}</span>, children: <ConditionEditor object={draft.object} value={draft.body.conditions} check={tried} onChange={(conditions) => patchBody({ conditions })} allowChanged={['record_updated', 'field_changed', 'stage_changed'].includes(draft.body.trigger.type)} emptyText="No conditions" /> },
                { key: 'then', label: <span className="au-section-title"><Tag color="green" variant="filled">Then</Tag> Actions {draft.body.actions.length ? <Tag>{draft.body.actions.length}</Tag> : null}</span>, children: (
                  <>
                    <ActionsEditor object={draft.object} value={draft.body.actions} onChange={(actions) => patchBody({ actions })} context="rule" check={tried} />
                    <Typography.Paragraph type="secondary" className="au-hint ss-gap-top">Rules never sign forms, tick attestations, verify member answers, clear holds, or release claims. Those need a person.</Typography.Paragraph>
                  </>
                ) },
                ...(draft.body.conditions?.conditions.length ? [{ key: 'else', label: <span className="au-section-title"><Tag variant="filled">Otherwise</Tag> Actions {draft.body.otherwise?.length ? <Tag>{draft.body.otherwise.length}</Tag> : null}</span>, children: <ActionsEditor object={draft.object} value={draft.body.otherwise ?? []} onChange={(otherwise) => patchBody({ otherwise })} context="rule" check={tried} /> }] : []),
                { key: 'test', label: <span className="au-section-title"><ExperimentOutlined /> Test</span>, children: <TestPanel object={draft.object} def={def} body={body} problem={problem} /> },
                ...(ruleId ? [{ key: 'versions', label: <span className="au-section-title"><HistoryOutlined /> Versions {loaded.data ? <Tag>{loaded.data.versions.length}</Tag> : null}</span>, children: <Versions versions={loaded.data?.versions ?? []} current={loaded.data?.rule.version ?? 0} busy={busy} onRestore={restore} /> }] : []),
              ]}
            />
          )}
          {tried && problem && <Alert type="warning" showIcon className="ss-gap-top" title={problem} />}
          {ruleId && loaded.data && (
            <Typography.Paragraph type="secondary" className="au-hint ss-gap-top">
              <CopyOutlined /> Version {loaded.data.rule.version} · Runs: {loaded.data.rule.run_count}{loaded.data.rule.last_run_at ? ` · Last run: ${formatDateTime(loaded.data.rule.last_run_at)}` : ''}
            </Typography.Paragraph>
          )}
        </Form>
      )}
    </Drawer>
  );
}
