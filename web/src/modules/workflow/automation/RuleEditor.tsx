// The rule builder: when (trigger), only if (conditions), then (actions), with a test against a real record,
// versions and restore. Nothing takes effect until the rule is saved and turned on.
import { CheckCircleFilled, CloseCircleFilled, CopyOutlined, DeleteOutlined, ExperimentOutlined, HistoryOutlined, MinusCircleOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Alert, App, Button, Collapse, Drawer, Empty, Form, Grid, Input, InputNumber, Result, Segmented, Select, Skeleton, Space, Switch, Table, Tag, Timeline, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { FieldDef, ObjectDef } from '../../../lib/types';
import { FieldInput, LookupInput, TimeInput } from '../../../platform/FieldInput';
import { actionProblem, ActionsEditor, cleanActions, describeAction } from '../shared/ActionsEditor';
import { cleanConditions, ConditionEditor, describeConditions } from '../shared/ConditionEditor';
import { useBuilderOptions } from '../shared/options';
import type { Rule, RuleBody, TestResult, Trigger } from '../types';
import { ACTION_STATUS, CATEGORIES, triggerProblem, triggerSentence, useRefreshAutomation, useRule, weekdayOptions, type RuleVersion } from './data';

export interface RuleDraft { name: string; description: string; object: string; category: Rule['category']; enabled: boolean; body: RuleBody }
export const emptyDraft = (object = ''): RuleDraft => ({ name: '', description: '', object, category: 'automation', enabled: false, body: { trigger: { type: 'record_created' }, actions: [] } });

const SYSTEM_FIELDS_FOR_TRIGGER: FieldDef[] = [{ key: 'owner_id', label: 'Owner', type: 'user' }, { key: 'created_at', label: 'Created', type: 'datetime' }, { key: 'updated_at', label: 'Last changed', type: 'datetime' }];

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
      <Form.Item label="This rule runs when" className="au-field">
        <Select className="ss-full" value={value.type} onChange={change} options={kinds.map((k) => ({ value: k.key, label: k.label }))} aria-label="What starts the rule" />
      </Form.Item>
      {value.type === 'record_updated' && <Typography.Paragraph type="secondary" className="au-hint">Runs on every save. Add conditions below so it only acts when it should; “has just changed” conditions are useful here.</Typography.Paragraph>}
      {value.type === 'field_changed' && (
        <>
          <Form.Item label="Field to watch" className="au-field"><Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a field" value={value.field || undefined} onChange={(field) => onChange({ type: 'field_changed', field })} options={fields.map((f) => ({ value: f.key, label: f.label }))} /></Form.Item>
          {watched && (
            <div className="au-two">
              <Form.Item label="From (optional)" extra="Leave empty for any value." className="au-field"><FieldInput field={{ ...watched, type: watched.type === 'multipicklist' ? 'picklist' : watched.type }} value={value.from ?? undefined} onChange={(from) => onChange({ ...value, from: from ?? undefined })} /></Form.Item>
              <Form.Item label="To (optional)" extra="Leave empty for any value." className="au-field"><FieldInput field={{ ...watched, type: watched.type === 'multipicklist' ? 'picklist' : watched.type }} value={value.to ?? undefined} onChange={(to) => onChange({ ...value, to: to ?? undefined })} /></Form.Item>
            </div>
          )}
        </>
      )}
      {value.type === 'stage_changed' && (stageField ? (
        <div className="au-two">
          <Form.Item label={`From ${stageField.label.toLowerCase()} (optional)`} className="au-field"><Select allowClear className="ss-full" placeholder="Any" value={value.from} onChange={(from) => onChange({ ...value, from: from ?? undefined })} options={stages} /></Form.Item>
          <Form.Item label={`To ${stageField.label.toLowerCase()} (optional)`} className="au-field"><Select allowClear className="ss-full" placeholder="Any" value={value.to} onChange={(to) => onChange({ ...value, to: to ?? undefined })} options={stages} /></Form.Item>
        </div>
      ) : <Alert type="warning" showIcon title={`${def?.plural ?? 'These records'} do not have stages.`} description="Choose “A field changes” and pick the field you want to watch." />)}
      {value.type === 'date_reached' && (
        <>
          <Form.Item label="Date to watch" className="au-field"><Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a date field" value={value.field || undefined} onChange={(field) => onChange({ ...value, field })} options={dateFields.map((f) => ({ value: f.key, label: f.label }))} /></Form.Item>
          <Form.Item label="When" className="au-field" extra="Each record and date runs once. When a rule is first turned on, dates more than 7 days in the past do not run.">
            <div className="au-inline">
              <Segmented value={value.offset?.amount ? value.offset.direction : 'on'} onChange={(mode) => onChange({ ...value, offset: mode === 'on' ? undefined : { amount: value.offset?.amount || 1, unit: value.offset?.unit ?? 'calendar_days', direction: mode as 'before' | 'after' } })} options={[{ value: 'before', label: 'Before' }, { value: 'on', label: 'On the date' }, { value: 'after', label: 'After' }]} />
              {value.offset?.amount ? (
                <>
                  <InputNumber min={1} max={3650} value={value.offset.amount} aria-label="How many" onChange={(amount) => onChange({ ...value, offset: { ...value.offset!, amount: Number(amount) || 1 } })} />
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
            <Segmented value={value.frequency} onChange={(frequency) => onChange({ ...value, frequency: frequency as 'daily' | 'weekly', weekday: frequency === 'weekly' ? value.weekday ?? 1 : undefined })} options={[{ value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }]} />
            {value.frequency === 'weekly' && <Select className="au-duration-unit" value={value.weekday ?? 1} aria-label="Day of the week" onChange={(weekday) => onChange({ ...value, weekday })} options={weekdayOptions} />}
            <span>at</span>
            <span className="au-time"><TimeInput value={value.time} onChange={(time) => onChange({ ...value, time: time ?? '08:00' })} /></span>
          </div>
          <Typography.Paragraph type="secondary" className="au-hint">At that time (your agency’s time zone) the rule looks at every {def?.label.toLowerCase() ?? 'record'} that meets the conditions below and runs the actions for each one. Add conditions so it only touches the records you mean.</Typography.Paragraph>
        </>
      )}
      {value.type === 'inactivity' && (
        <Form.Item label="Days with no change" className="au-field" extra="Counted from the last time anything on the record was saved."><InputNumber min={1} max={3650} value={value.days} onChange={(days) => onChange({ type: 'inactivity', days: Number(days) || 1 })} /></Form.Item>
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
  const { data: options } = useBuilderOptions();
  const run = async () => {
    if (!recordId) return;
    setBusy(true); setError(null); setResult(null);
    try { setResult(await api<TestResult>('/api/automation/test', { json: { object, body, recordId } })); }
    catch (e) { setError(e instanceof Error ? e.message : 'The test could not be run.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="au-test">
      <Typography.Paragraph type="secondary" className="au-hint">Pick a real {def?.label.toLowerCase() ?? 'record'} to see what this rule would do to it, as it stands on this screen. Nothing is changed, sent or created.</Typography.Paragraph>
      <div className="au-inline">
        <span className="au-grow"><LookupInput object={object} value={recordId ?? undefined} onChange={(id) => { setRecordId(id); setResult(null); }} placeholder={`Search ${def?.plural.toLowerCase() ?? 'records'} to test with`} /></span>
        <Button icon={<ExperimentOutlined />} type="primary" ghost loading={busy} disabled={!recordId || Boolean(problem)} onClick={() => void run()}>Test</Button>
      </div>
      {problem && <Alert type="info" showIcon className="ss-gap-top" title="Finish the rule before testing" description={problem} />}
      {error && <Alert type="error" showIcon className="ss-gap-top" title="The test could not be run" description={error} />}
      {result && (
        <div className="au-test-result" aria-live="polite">
          <Alert
            type={result.conditionsMet ? 'success' : 'warning'} showIcon
            title={result.conditionsMet ? 'This record meets the conditions. Here is what would happen.' : 'This record does not meet the conditions, so nothing would happen.'}
            description={<>{result.triggerNote ? <span>{result.triggerNote}. </span> : null}This was a test: nothing was changed.</>}
          />
          {result.conditions.length > 0 && (
            <Table
              size="small" className="ss-gap-top" rowKey={(_, index) => String(index)} pagination={false} dataSource={result.conditions} scroll={{ x: 'max-content' }}
              columns={[
                { title: 'Condition', render: (_, c) => describeConditions(object, { match: 'all', conditions: [{ field: c.field, op: c.op as never, value: c.expected }] }) },
                { title: 'On this record', render: (_, c) => <Typography.Text>{showCell(c.actual)}</Typography.Text> },
                { title: 'Result', width: 110, render: (_, c) => (c.passed ? <span className="ss-yes"><CheckCircleFilled /> True</span> : <span className="au-fail"><CloseCircleFilled /> Not true</span>) },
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
                    <Typography.Text strong>{step.index + 1}. {body.actions[step.index] ? describeAction(body.actions[step.index]!, options) : step.type}</Typography.Text>{' '}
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
  if (!versions.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No earlier versions yet" />;
  return (
    <Table
      size="small" rowKey="version" pagination={false} dataSource={versions}
      columns={[
        { title: 'Version', width: 120, render: (_, v) => <span>{v.version} {v.version === current && <Tag color="green" variant="filled">Current</Tag>}</span> },
        { title: 'Name', dataIndex: 'name' },
        { title: 'Actions', width: 90, render: (_, v) => v.body.actions.length },
        { title: 'Saved', render: (_, v) => formatDateTime(v.created_at) },
        { title: 'By', render: (_, v) => (v.created_by === 'system-automation' ? 'SupportSync starter' : v.created_by ? personName(v.created_by) : '') },
        { title: <span className="ss-sr-only">Restore</span>, width: 110, render: (_, v) => (v.version === current ? null : <Button size="small" loading={busy} onClick={() => onRestore(v.version)}>Restore</Button>) },
      ]}
    />
  );
}

export function RuleEditor({ ruleId, initial, open, onClose }: { ruleId?: string; initial?: RuleDraft; open: boolean; onClose: (savedId?: string) => void }) {
  const { object: getObject, option } = useMeta();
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
  const body = useMemo<RuleBody>(() => ({ trigger: draft.body.trigger, ...(cleanConditions(draft.body.conditions) ? { conditions: cleanConditions(draft.body.conditions) } : {}), actions: cleanActions(draft.body.actions) }), [draft.body]);
  const firstActionProblem = draft.body.actions.map((a, i) => ({ i, p: actionProblem(a) })).find((x) => x.p);
  const problem = !draft.object ? 'Choose the record type this rule is about.'
    : triggerProblem(draft.body.trigger, def)
    ?? (draft.body.actions.length === 0 ? 'Add at least one action.' : null)
    ?? (firstActionProblem ? `Action ${firstActionProblem.i + 1}: ${firstActionProblem.p}` : null);
  const nameProblem = draft.name.trim().length < 2 ? 'Give the rule a name.' : null;
  const patchBody = (patch: Partial<RuleBody>) => setDraft((d) => ({ ...d, body: { ...d.body, ...patch } }));

  const sentence = `${triggerSentence(draft.body.trigger, def, optionLabel)}${body.conditions ? `, if ${describeConditions(draft.object, body.conditions)}` : ''}${draft.body.actions.length ? `, then ${draft.body.actions.map((a) => { const t = describeAction(a, options.data); return t.charAt(0).toLowerCase() + t.slice(1); }).join('; then ')}` : ''}.`;

  const close = () => {
    if (!dirty) return onClose();
    modal.confirm({ title: 'Leave without saving?', content: 'Your changes to this rule will be lost.', okText: 'Leave', cancelText: 'Keep editing', onOk: () => onClose() });
  };

  const save = async () => {
    setTried(true);
    if (problem || nameProblem) { message.warning(nameProblem ?? problem); return; }
    setBusy(true); setSaveError(null);
    try {
      const payload = { name: draft.name.trim(), description: draft.description.trim() || null, object: draft.object, category: draft.category, enabled: draft.enabled, body };
      const { rule } = ruleId ? await api<{ rule: Rule }>(`/api/automation/rules/${ruleId}`, { method: 'PUT', json: payload }) : await api<{ rule: Rule }>('/api/automation/rules', { json: payload });
      message.success(ruleId ? (rule.enabled ? 'Rule saved. It is on.' : 'Rule saved. It is off until you turn it on.') : (rule.enabled ? 'Rule created and turned on' : 'Rule created. Turn it on when you are ready.'));
      refresh();
      setSaved(JSON.stringify(draft));
      onClose(rule.id);
    } catch (e) {
      const text = e instanceof ApiError && e.fields.length ? `${e.message} ${e.fields.slice(0, 3).map((f) => `${f.path}: ${f.message}`).join('; ')}` : e instanceof Error ? e.message : 'Could not save the rule.';
      setSaveError(text);
    } finally { setBusy(false); }
  };

  const restore = (version: number) => modal.confirm({
    title: `Go back to version ${version}?`, content: 'The rule will work as it did then. This is saved as a new version, so nothing is lost.', okText: 'Restore',
    onOk: async () => {
      try { await api(`/api/automation/rules/${ruleId}/restore`, { json: { version } }); message.success(`Version ${version} restored`); refresh(); await loaded.refetch(); }
      catch (e) { message.error(e instanceof Error ? e.message : 'Could not restore that version.'); }
    },
  });

  const remove = () => modal.confirm({
    title: 'Delete this rule?', content: 'It stops running straight away. Its run history is kept.', okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => {
      try { await api(`/api/automation/rules/${ruleId}`, { method: 'DELETE' }); message.success('Rule deleted'); refresh(); onClose(); }
      catch (e) { message.error(e instanceof Error ? e.message : 'Could not delete the rule.'); }
    },
  });

  const kinds = options.data?.triggerTypes ?? [];
  const objectOptions = (options.data?.objects ?? []).map((o) => ({ value: o.key, label: o.label }));
  const loading = options.isLoading || (Boolean(ruleId) && loaded.isLoading);
  const failed = options.error ?? (ruleId ? loaded.error : null);

  return (
    <Drawer
      open={open} onClose={close} size={wide ? 880 : 'large'} className="au-rule-drawer" destroyOnHidden maskClosable={!dirty}
      title={ruleId ? 'Edit rule' : 'New rule'}
      extra={<Space><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={loading || Boolean(failed)} onClick={() => void save()}>Save</Button></Space>}
      footer={(
        <div className="au-rule-footer">
          {ruleId ? <Button danger type="text" icon={<DeleteOutlined />} onClick={remove}>Delete</Button> : <span />}
          <span className="au-inline">
            <span className="au-inline"><Switch checked={draft.enabled} onChange={(enabled) => setDraft({ ...draft, enabled })} aria-label="Rule is on" /><span>{draft.enabled ? 'On' : 'Off'}</span></span>
            <Button onClick={close}>Cancel</Button>
            <Button type="primary" loading={busy} disabled={loading || Boolean(failed)} onClick={() => void save()}>Save</Button>
          </span>
        </div>
      )}
    >
      {loading ? <Skeleton active paragraph={{ rows: 10 }} /> : failed ? (
        <Result status="warning" title="Could not open the rule" subTitle={failed instanceof Error ? failed.message : undefined} extra={<Button onClick={() => { void options.refetch(); void loaded.refetch(); }}>Try again</Button>} />
      ) : (
        <Form layout="vertical" component="div" requiredMark={false}>
          {saveError && <Alert type="error" showIcon closable className="ss-gap-bottom" title="The rule was not saved" description={saveError} onClose={() => setSaveError(null)} />}
          <div className="au-sentence" aria-live="polite"><ThunderboltOutlined /><span>{draft.object ? sentence : 'Choose a record type to begin.'}</span></div>
          <Form.Item label="Rule name" required validateStatus={tried && nameProblem ? 'error' : undefined} help={tried && nameProblem ? nameProblem : undefined}>
            <Input value={draft.name} maxLength={160} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="For example: Accepted referral: schedule the first call" />
          </Form.Item>
          <Form.Item label="What it is for"><Input.TextArea value={draft.description} maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} onChange={(e) => setDraft({ ...draft, description: e.target.value })} placeholder="A sentence your colleagues will understand a year from now" /></Form.Item>
          <div className="au-two">
            <Form.Item label="About which records" required extra={ruleId ? 'A rule stays on its record type. Make a new rule for another one.' : undefined}>
              <Select className="ss-full" showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a record type" disabled={Boolean(ruleId)} value={draft.object || undefined} options={objectOptions}
                onChange={(object) => setDraft({ ...draft, object, body: { trigger: { type: 'record_created' }, actions: [] } })} />
            </Form.Item>
            <Form.Item label="Kind of rule" extra={CATEGORIES.find((c) => c.value === draft.category)?.help}>
              <Select className="ss-full" value={draft.category} onChange={(category) => setDraft({ ...draft, category })} options={CATEGORIES.map((c) => ({ value: c.value, label: c.label }))} />
            </Form.Item>
          </div>
          {draft.object && (
            <Collapse
              className="au-sections" defaultActiveKey={['when', 'if', 'then', 'test']}
              items={[
                { key: 'when', label: <span className="au-section-title"><Tag color="blue" variant="filled">When</Tag> What starts the rule</span>, children: <TriggerEditor def={def} value={draft.body.trigger} kinds={kinds} onChange={(trigger) => patchBody({ trigger })} /> },
                { key: 'if', label: <span className="au-section-title"><Tag color="gold" variant="filled">Only if</Tag> Conditions the record must meet {draft.body.conditions?.conditions.length ? <Tag>{draft.body.conditions.conditions.length}</Tag> : null}</span>, children: <ConditionEditor object={draft.object} value={draft.body.conditions} onChange={(conditions) => patchBody({ conditions })} allowChanged={['record_updated', 'field_changed', 'stage_changed'].includes(draft.body.trigger.type)} emptyText="No conditions: the rule acts every time it is started." /> },
                { key: 'then', label: <span className="au-section-title"><Tag color="green" variant="filled">Then</Tag> What happens, in order {draft.body.actions.length ? <Tag>{draft.body.actions.length}</Tag> : null}</span>, children: (
                  <>
                    <ActionsEditor object={draft.object} value={draft.body.actions} onChange={(actions) => patchBody({ actions })} context="rule" />
                    <Typography.Paragraph type="secondary" className="au-hint ss-gap-top">A rule can never sign a form, tick an attestation, mark a member’s answer as verified, clear a hold or release a claim. Those always need a person.</Typography.Paragraph>
                  </>
                ) },
                { key: 'test', label: <span className="au-section-title"><ExperimentOutlined /> Try it on a real record (nothing is changed)</span>, children: <TestPanel object={draft.object} def={def} body={body} problem={problem} /> },
                ...(ruleId ? [{ key: 'versions', label: <span className="au-section-title"><HistoryOutlined /> Versions {loaded.data ? <Tag>{loaded.data.versions.length}</Tag> : null}</span>, children: <Versions versions={loaded.data?.versions ?? []} current={loaded.data?.rule.version ?? 0} busy={busy} onRestore={restore} /> }] : []),
              ]}
            />
          )}
          {tried && problem && <Alert type="warning" showIcon className="ss-gap-top" title={problem} />}
          {ruleId && loaded.data && (
            <Typography.Paragraph type="secondary" className="au-hint ss-gap-top">
              Version {loaded.data.rule.version}. Run {loaded.data.rule.run_count} {loaded.data.rule.run_count === 1 ? 'time' : 'times'}{loaded.data.rule.last_run_at ? `, last on ${formatDateTime(loaded.data.rule.last_run_at)}` : ''}. <CopyOutlined /> To make a similar rule, use “Make a copy” in the list.
            </Typography.Paragraph>
          )}
        </Form>
      )}
    </Drawer>
  );
}
