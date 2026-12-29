// One automation rule: when it starts, only if, what it does, limits and access, then a trial on a record, its runs and its versions.
// Precedent: the flow builder of the leading CRM (trigger, entry conditions, actions, debug run, versions) on one page that is read from top to bottom.
import { recordPath } from '../../../platform/FieldValue';
import { App, Button, Drawer, Form, Input, InputNumber, Select, Skeleton } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { PartTabs } from '../../../platform/Views';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { count, formatDateTime, formatNumber } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { DateInput, LookupInput, UserInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Columns, Count, Facts, Fold, Folds, Head, MoreActions, Nothing, Notice, Page, Section, Side, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Ask } from '../../programs/Ask';
import { need } from '../../programs/FormPanel';
import { ActionsEditor, actionsProblem, cleanActions } from '../shared/ActionsEditor';
import { cleanConditions, ConditionEditor, conditionProblem } from '../shared/ConditionEditor';
import { useBuilderOptions } from '../shared/options';
import { useWords } from '../shared/words';
import type { Rule, RuleBody, RuleSettings, TestResult } from '../types';
import { byPerson, CATEGORIES, NEW_KEY, said, triggerProblem, useAccesses, useRefreshAutomation, useRule, type RuleVersion } from './data';
import { ActionResults, Runs } from './Runs';
import { useSwitchRule } from './switch';
import { TriggerForm } from './Trigger';

interface Draft { name: string; description: string; object: string; category: Rule['category']; body: RuleBody }
interface Entries { total: number; more: boolean; records: Array<{ id: string; name: string }>; hidden: number; moment: 'next_check' | 'event' }
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const clean = (d: Draft): RuleBody => ({ trigger: d.body.trigger.type === 'button' ? { type: 'button', label: d.body.trigger.label.trim() } : d.body.trigger, ...(d.body.more?.length && CHANGES.includes(d.body.trigger.type) ? { more: d.body.more } : {}), conditions: cleanConditions(d.body.conditions), actions: cleanActions(d.body.actions), ...(d.body.otherwise?.length && cleanConditions(d.body.conditions) && d.body.trigger.type !== 'conditions_met' ? { otherwise: cleanActions(d.body.otherwise) } : {}), settings: d.body.settings });

function Limits({ draft, onChange, disabled }: { draft: Draft; onChange: (s: RuleSettings) => void; disabled: boolean }) {
  const s = draft.body.settings ?? {}; const accesses = useAccesses().data ?? []; const set = (patch: RuleSettings) => onChange({ ...s, ...patch }); const person = byPerson(draft.body.trigger); const calls = [...draft.body.actions, ...(draft.body.otherwise ?? [])].some((a) => a.type === 'webhook'); const sends = [...draft.body.actions, ...(draft.body.otherwise ?? [])].some((a) => a.type === 'queue_message');
  const as = s.runAs?.type === 'access' ? s.runAs.id : s.runAs?.type === 'person' ? 'person' : 'all'; const choices = [{ value: 'all', label: 'Every record type and field' }, ...(person || as === 'person' ? [{ value: 'person', label: 'Only what the person who sets it off may change' }] : []), ...accesses.map((a) => ({ value: a.id, label: a.name })), ...(as !== 'all' && as !== 'person' && !accesses.some((a) => a.id === as) ? [{ value: as, label: 'An access that no longer exists' }] : [])];
  return (
    <Form layout="vertical" component="div" disabled={disabled}>
      <Form.Item label="How often the same record can go through"><Choose label="How often the same record can go through" disabled={disabled} value={s.entry ?? 'every'} onChange={(entry) => set({ entry: entry as RuleSettings['entry'] })} options={[{ value: 'every', label: 'Every time' }, { value: 'not_waiting', label: 'Not while a run of it waits' }, { value: 'once', label: 'Once' }]} /></Form.Item>
      <Form.Item label="What it may write"><Select aria-label="What it may write" value={as} options={choices} showSearch={searchBox(choices.length)} onChange={(v: string) => set({ runAs: v === 'all' ? undefined : v === 'person' ? { type: 'person' } : { type: 'access', id: v } })} /></Form.Item>
      <div className="au-two">
        <Form.Item label="Runs in one hour" extra="At this number the rule stops until the next hour."><InputNumber className="ss-full" min={1} max={10000} precision={0} value={s.runsPerHour ?? 1000} onChange={(n) => set({ runsPerHour: n ?? undefined })} /></Form.Item>
        {sends && <Form.Item label="Texts and emails in one day"><InputNumber className="ss-full" min={1} max={10000} precision={0} value={s.messagesPerDay ?? 500} onChange={(n) => set({ messagesPerDay: n ?? undefined })} /></Form.Item>}
        {calls && <Form.Item label="Tries when a call to another system fails"><InputNumber className="ss-full" min={1} max={6} precision={0} value={s.tries ?? 3} onChange={(n) => set({ tries: n ?? undefined })} /></Form.Item>}
      </div>
      <Form.Item label="Who is told when it fails" extra="Without a name, the person who last changed the rule."><UserInput value={s.alertUserId} onChange={(id) => set({ alertUserId: (id as string | null) ?? undefined })} /></Form.Item>
    </Form>
  );
}

function Trial({ draft, ruleId, problem }: { draft: Draft; ruleId?: string; problem: () => string | null }) {
  const { object: typeOf } = useMeta(); const type = typeOf(draft.object); const { message } = App.useApp(); const [record, setRecord] = useState<string>(); const [busy, setBusy] = useState<'test' | 'list' | null>(null); const [result, setResult] = useState<TestResult | null>(null); const [entries, setEntries] = useState<Entries | null>(null);
  const go = async (what: 'test' | 'list') => {
    const p = problem(); if (p) { message.error(p); return; } setBusy(what);
    try { const body = clean(draft); if (what === 'test') setResult(await api<TestResult>('/api/automation/test', { json: { object: draft.object, body, recordId: record } })); else setEntries(await act<Entries>('preview_rule_entries', { object: draft.object, body, rule_id: ruleId })); } catch (e) { message.error(said(e, 'This could not be tried. Try again.')); } finally { setBusy(null); }
  };
  const started = ['date_reached', 'schedule', 'inactivity'].includes(draft.body.trigger.type);
  return (
    <>
      <Side title="Test">
        <Form layout="vertical" component="div"><Form.Item label={type?.label ?? 'Record'}><LookupInput object={draft.object} value={record} onChange={(v) => { setRecord(v ?? undefined); setResult(null); }} /></Form.Item></Form>
        <Button disabled={!record} loading={busy === 'test'} onClick={() => void go('test')}>Run test</Button>
        <p className="l-quiet au-gap-s">A test changes nothing and sends nothing.</p>
      </Side>
      <Side title="Matching records"><Button loading={busy === 'list'} onClick={() => void go('list')}>Show records</Button></Side>
      {result && <Drawer open size={640} title="Test result" onClose={() => setResult(null)} footer={<div className="ss-drawer-footer"><Button onClick={() => setResult(null)}>Close</Button></div>}>
        <Notice of={[!result.conditionsMet && { tone: 'info', title: 'The conditions are not met, so nothing would run' }, Boolean(result.unseen?.length) && { tone: 'info', title: 'Your role hides some values, so the real result can differ', why: result.unseen?.join(', ') }]} />
        {result.conditions.length > 0 && <Section title="Conditions"><ConditionResults object={draft.object} result={result} /></Section>}
        {result.conditionsMet && <Section title="Actions" className="au-gap"><ActionResults steps={result.results} /></Section>}
      </Drawer>}
      {entries && <Drawer open size={640} title="Matching records" onClose={() => setEntries(null)} footer={<div className="ss-drawer-footer"><Button onClick={() => setEntries(null)}>Close</Button></div>}>
        <p className="wfb-say"><b>{count(entries.total, type?.label.toLowerCase() ?? 'record', type?.plural.toLowerCase())}</b>{entries.more ? ' among the first 1,000' : ''} {entries.total === 1 ? 'meets' : 'meet'} the conditions. {started ? 'The rule runs on them at its next check.' : 'The rule runs on one of them when it starts, not now.'}</p>
        <DataTable<{ id: string; name: string }> opens={{ to: (r) => recordPath(draft.object, r.id) }} rowKey="id" pagination={false} dataSource={entries.records} locale={{ emptyText: <Nothing title={`No ${type?.plural.toLowerCase() ?? 'records'}`} /> }} columns={[{ title: type?.label ?? 'Record', key: 'name', render: (_, r) => <b>{r.name}</b> }]} />
        {entries.hidden > 0 && <p className="l-quiet au-gap-s">{count(entries.hidden, 'record')} you cannot open {entries.hidden === 1 ? 'is' : 'are'} counted but not listed.</p>}
      </Drawer>}
    </>
  );
}
function ConditionResults({ object, result }: { object: string; result: TestResult }) {
  const words = useWords();
  return <ol className="au-steps">{result.conditions.map((c, i) => <li key={i}><i aria-hidden>{i + 1}</i><div><b>{words.condition(object, { field: c.field, op: c.op, value: c.expected } as Parameters<typeof words.condition>[1])}</b><span>On this record: {c.actual === null || c.actual === undefined || c.actual === '' ? 'empty' : words.value(object, words.place(object, c.field).field ?? null, c.actual)}</span></div><Status tone={c.passed ? 'good' : 'none'}>{c.passed ? 'Met' : 'Not met'}</Status></li>)}</ol>;
}

function CallAddress({ rule }: { rule: Rule }) {
  const { can } = useMeta(); const { message, modal } = App.useApp(); const refresh = useRefreshAutomation(); const [key, setKey] = useState<string | null>(null); if (rule.body.trigger.type !== 'incoming_call') return null;
  const make = async () => { try { setKey((await NEW_KEY(rule.id)).key); await refresh(); } catch (e) { message.error(said(e)); } };
  const copy = async (text: string) => { try { await navigator.clipboard.writeText(text); message.success('Copied'); } catch { message.error('Your browser does not allow copying. Select the text instead.'); } };
  return (
    <Section title="Incoming call" className="au-gap" extra={can('setup.integrations') && <Button onClick={() => (rule.hasCallKey ? modal.confirm({ title: 'Make a new key?', content: 'The key in use stops working at once.', okText: 'Make new key', onOk: make }) : void make())}>{rule.hasCallKey ? 'New key' : 'Make key'}</Button>}>
      <Facts items={[['Address', <span key="a" className="au-code">{rule.callAddress} <Button size="small" onClick={() => void copy(rule.callAddress ?? '')}>Copy address</Button></span>], ['Method', 'POST, with the key as “Authorization: Bearer” and {"record_id": "…"} as JSON'], ['Key', rule.hasCallKey ? 'In use' : 'None. Calls are refused until there is one.']]} />
      {key && <Ask title="New key" ok="Copy key" done="Copied" onClose={() => setKey(null)} run={() => navigator.clipboard.writeText(key)}><p className="wfb-say">Copy the key now. It is not shown again.</p><p className="au-code">{key}</p></Ask>}
    </Section>
  );
}

function Versions({ rule, versions }: { rule: Rule; versions: RuleVersion[] }) {
  const words = useWords(); const { message, modal } = App.useApp(); const refresh = useRefreshAutomation(); const [open, setOpen] = useState<RuleVersion | null>(null); const stateOf = (v: RuleVersion) => (v.version === rule.version ? <Status tone={rule.enabled ? 'good' : 'none'}>{rule.enabled ? 'In use' : 'Current'}</Status> : v.version === rule.next_version ? <Status tone="info">Waits</Status> : null);
  const again = (v: RuleVersion) => modal.confirm({ title: `Use version ${v.version} again?`, content: rule.enabled ? 'It becomes the newest version and is in use at once.' : 'It becomes the newest version.', okText: 'Use this version', onOk: async () => { try { await api(`/api/automation/rules/${rule.id}/restore`, { json: { version: v.version } }); message.success(`Version ${v.version} is the newest again`); await refresh(); setOpen(null); } catch (e) { message.error(said(e)); } } });
  return (
    <>
      <DataTable<RuleVersion> className="pg-rows" opens={{ run: setOpen }} rowKey="version" pagination={false} dataSource={versions} cards={['state', 'note', 'by', 'at']} locale={{ emptyText: <Nothing title="No versions" /> }} columns={[
        { title: 'Version', key: 'version', width: 110, render: (_, v) => <b>Version {v.version}</b> }, { title: 'State', key: 'state', render: (_, v) => stateOf(v) }, { title: 'Note', key: 'note', width: '36%', render: (_, v) => v.note }, { title: 'Saved by', key: 'by', render: (_, v) => v.created_by ?? 'SupportSync' }, { title: 'Saved', key: 'at', render: (_, v) => formatDateTime(v.created_at) },
      ]} />
      {open && <Drawer open size={640} title={`Version ${open.version}`} onClose={() => setOpen(null)} footer={<div className="ss-drawer-footer"><Button onClick={() => setOpen(null)}>Close</Button>{open.version !== rule.version && open.version !== rule.next_version && <Button type="primary" onClick={() => again(open)}>Use this version</Button>}</div>}>
        <Facts items={[['Name', open.name], open.note && ['Note', open.note], ['Trigger', [open.body.trigger, ...(open.body.more ?? [])].map((t) => words.trigger(rule.object, t)).join(', or ')], ['Only if', words.conditions(rule.object, open.body.conditions) || 'Always'], ['Saved', `${formatDateTime(open.created_at)}${open.created_by ? ` by ${open.created_by}` : ''}`]]} />
        <Section title="Actions" className="au-gap"><ol className="au-steps">{open.body.actions.map((a, i) => <li key={i}><i aria-hidden>{i + 1}</i><div><b>{words.action(rule.object, a)}</b></div></li>)}</ol></Section>
        {Boolean(open.body.otherwise?.length) && <Section title="Otherwise" className="au-gap"><ol className="au-steps">{open.body.otherwise!.map((a, i) => <li key={i}><i aria-hidden>{i + 1}</i><div><b>{words.action(rule.object, a)}</b></div></li>)}</ol></Section>}
      </Drawer>}
    </>
  );
}

/** Starts that can stand beside each other in one rule. */
const CHANGES = ['record_created', 'record_updated', 'field_changed', 'stage_changed'];
const EMPTY: Draft = { name: '', description: '', object: '', category: 'automation', body: { trigger: { type: 'record_created' }, actions: [] } };
export function RulePage() {
  const { id } = useParams(); const { data, isLoading, error, refetch } = useRule(id);
  if (id && isLoading) return <Page cards parts><Skeleton active /></Page>;
  if (id && (error || !data)) return <Page cards parts><Nothing title="The rule could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>}>{said(error, '')}</Nothing></Page>;
  // A saved change comes back as a newer version: the form starts from it again.
  return <Editor key={data ? `${data.rule.id}:${data.rule.updated_at}` : 'new'} rule={data?.rule} versions={data?.versions ?? []} />;
}

function Editor({ rule, versions }: { rule?: Rule; versions: RuleVersion[] }) {
  const { meta, can, object: typeOf } = useMeta(); const { message, modal } = App.useApp(); const navigate = useNavigate(); const refresh = useRefreshAutomation(); const words = useWords(); const options = useBuilderOptions(); const switcher = useSwitchRule(); const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'rule';
  // The version that waits is the one to go on with.
  const next = versions.find((v) => v.version === rule?.next_version); const start = useMemo<Draft>(() => (rule ? { name: next?.name ?? rule.name, description: rule.description ?? '', object: rule.object, category: rule.category, body: next?.body ?? rule.body } : EMPTY), [rule, next]);
  const [draft, setDraft] = useState<Draft>(start); const [check, setCheck] = useState(false); const [busy, setBusy] = useState(false); const [ask, setAsk] = useState<'save' | 'plan' | null>(null); const dirty = !same(draft, start); const mayTurnOn = can('automation.activate'); const def = typeOf(draft.object); const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch })); const put = (patch: Partial<RuleBody>) => setDraft((d) => ({ ...d, body: { ...d.body, ...patch } }));
  useEffect(() => { if (!dirty) return; const stay = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', stay); return () => window.removeEventListener('beforeunload', stay); }, [dirty]);
  const problem = (): string | null => (!draft.object ? 'Record type is required.' : triggerProblem(draft.body.trigger, def, Boolean(cleanConditions(draft.body.conditions))) ?? (clean(draft).more ?? []).map((t) => triggerProblem(t, def, false)).find(Boolean) ?? conditionProblem(draft.body.conditions) ?? actionsProblem(draft.body.actions) ?? (clean(draft).otherwise ? actionsProblem(draft.body.otherwise) : null));
  const send = async (more: { note?: string | null; activateAt?: string | null }) => { const json = { name: draft.name.trim(), description: draft.description.trim() || null, object: draft.object, category: draft.category, body: clean(draft), ...more }; return api<{ rule: Rule }>(rule ? `/api/automation/rules/${rule.id}` : '/api/automation/rules', { method: rule ? 'PUT' : 'POST', json }); };
  const save = async () => {
    setCheck(true); const p = draft.name.trim().length < 2 ? 'Name is required.' : problem(); if (p) { setParams({}, { replace: true }); message.error(p); return; } if (rule?.enabled) { setAsk('save'); return; }
    setBusy(true); try { const r = await send({}); message.success(rule ? 'Rule saved' : 'Rule created. It is off until you turn it on.'); if (!rule) navigate(`/setup/automation/${r.rule.id}`, { replace: true }); await refresh(); } catch (e) { message.error(said(e), 8); } finally { setBusy(false); }
  };
  const leave = () => { if (dirty) modal.confirm({ title: 'Discard changes?', content: 'What you changed is not saved.', okText: 'Discard', cancelText: 'Keep editing', onOk: () => navigate('/setup/automation') }); else navigate('/setup/automation'); };
  const run = async (call: () => Promise<unknown>, done: string) => { try { await call(); message.success(done); await refresh(); } catch (e) { message.error(said(e)); } };
  const remove = () => modal.confirm({ title: `Delete “${rule!.name}”?`, content: 'The rule stops. Its run history is kept.', okText: 'Delete rule', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/automation/rules/${rule!.id}`, { method: 'DELETE' }); message.success('Rule deleted'); await refresh(); navigate('/setup/automation'); } catch (e) { message.error(said(e), 8); } } });
  const copy = async () => { try { const r = await act<{ id: string }>('copy_automation_rule', { rule_id: rule!.id }); await refresh(); message.success('Rule copied. The copy is off.'); navigate(`/setup/automation/${r.id}`); } catch (e) { message.error(said(e)); } };
  const objects = meta.objects.filter((o) => !o.hidden && options.data?.objects.some((x) => x.key === o.key)).map((o) => ({ value: o.key, label: o.label })); const gone = draft.body.trigger.type === 'record_deleted'; const s = draft.body.settings;
  const changedLimits = [s?.entry === 'once' && 'Once for each record', s?.entry === 'not_waiting' && 'Not while a run waits', s?.runAs && 'Limited access', s?.runsPerHour && `${formatNumber(s.runsPerHour)} runs in one hour`].filter(Boolean).join(', ') || 'Usual limits';
  const editor = (
    <Columns side={def && options.data ? <Trial draft={draft} ruleId={rule?.id} problem={problem} /> : null}>
      <Section title="Name"><Form layout="vertical" component="div">
        <Form.Item required validateStatus={check && draft.name.trim().length < 2 ? 'error' : undefined} help={check && draft.name.trim().length < 2 ? 'Name is required.' : undefined}><Input.TextArea aria-label="Name" autoSize={{ minRows: 1, maxRows: 3 }} maxLength={160} value={draft.name} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} onChange={(e) => set({ name: e.target.value })} /></Form.Item>
        {!rule && <Form.Item label="Record type" required validateStatus={check && !draft.object ? 'error' : undefined} help={check && !draft.object ? 'Record type is required.' : undefined}><Select aria-label="Record type" placeholder="Record type" value={draft.object || undefined} options={objects} showSearch={{ optionFilterProp: 'label' }} onChange={(object: string) => set({ object, body: { trigger: { type: 'record_created' }, actions: [] } })} /></Form.Item>}
      </Form></Section>
      {def && options.data && <>
        <Section title="When"><TriggerForm def={def} value={draft.body.trigger} options={options.data} check={check} conditions={Boolean(cleanConditions(draft.body.conditions))} onChange={(trigger) => put({ trigger })} />
          {CHANGES.includes(draft.body.trigger.type) && <>
            {(draft.body.more ?? []).map((t, i) => <div key={i} className="au-gap"><TriggerForm def={def} value={t} only={CHANGES} options={options.data!} check={check} conditions={false} onChange={(one) => put({ more: draft.body.more!.map((x, j) => (j === i ? one : x)) })} /><Button type="link" onClick={() => put({ more: draft.body.more!.filter((_, j) => j !== i) })}>Remove trigger</Button></div>)}
            {(draft.body.more?.length ?? 0) < 4 && <Button icon={<Icon name="plus" />} onClick={() => put({ more: [...(draft.body.more ?? []), { type: 'record_updated' }] })}>Add trigger</Button>}
          </>}
        </Section>
        {rule && !dirty && <CallAddress rule={rule} />}
        <Section title="Only if" className="au-gap"><ConditionEditor object={draft.object} value={draft.body.conditions} check={check} allowChanged={!['date_reached', 'schedule', 'inactivity', 'conditions_met', 'button', 'incoming_call'].includes(draft.body.trigger.type)} onChange={(conditions) => put({ conditions })} /></Section>
        <Section title="Do" className="au-gap"><ActionsEditor object={draft.object} value={draft.body.actions} context="rule" ruleId={rule?.id} gone={gone} check={check} onChange={(actions) => put({ actions })} /></Section>
        {Boolean(cleanConditions(draft.body.conditions)) && draft.body.trigger.type !== 'conditions_met' && <Section title="Otherwise" className="au-gap"><ActionsEditor object={draft.object} value={draft.body.otherwise ?? []} context="rule" ruleId={rule?.id} gone={gone} check={check && Boolean(draft.body.otherwise?.length)} onChange={(otherwise) => put({ otherwise })} /></Section>}
        <div className="au-gap"><Folds>
          <Fold title="Limits and access" summary={changedLimits}><Limits draft={draft} disabled={false} onChange={(settings) => put({ settings })} /></Fold>
          <Fold title="Description" summary={draft.description || 'None'}><Form layout="vertical" component="div"><Form.Item label="What it is for"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} value={draft.description} onChange={(e) => set({ description: e.target.value })} /></Form.Item><Form.Item label="Kind"><Choose label="Kind" value={draft.category} options={CATEGORIES} onChange={(c) => set({ category: c as Rule['category'] })} /></Form.Item></Form></Fold>
        </Folds></div>
      </>}
    </Columns>
  );
  const waits = rule?.next_version ? `Version ${rule.next_version}` : 'This rule';
  return (
    <Page cards parts>
      <Head back={{ label: 'Automation rules', onBack: leave }} title={rule ? rule.name : 'New rule'} status={rule && <Status tone={rule.enabled ? 'good' : 'none'}>{rule.enabled ? 'On' : 'Off'}</Status>} about={rule?.objectLabel} actions={<>
        {rule && <MoreActions items={[...(mayTurnOn && !dirty && (!rule.enabled || rule.next_version) ? [{ key: 'plan', label: 'Plan the start', onClick: () => setAsk('plan') }] : []), { key: 'copy', label: 'Copy', onClick: () => void copy() }, { key: 'history', label: <Link to={`/setup/history?kind=automation&item=${rule.id}`}>Setup history</Link> }, { type: 'divider' as const }, { key: 'delete', label: 'Delete', danger: true, onClick: remove }]} />}
        {rule && mayTurnOn && !dirty && (rule.enabled ? <Button loading={switcher.busy === rule.id} onClick={() => void switcher.turn(rule, false)}>Turn off</Button> : <Button type="primary" loading={switcher.busy === rule.id} onClick={() => void switcher.turn(rule, true)}>Turn on</Button>)}
        {(dirty || !rule) && <Button type="primary" loading={busy} onClick={() => void save()}>{rule ? 'Save' : 'Create rule'}</Button>}
      </>} />
      <Notice of={[
        Boolean(rule?.next_version && !rule.activate_at) && rule && { tone: 'info', title: `Version ${rule.next_version} waits`, why: mayTurnOn ? 'You see it below. The version in use goes on until you turn this one on.' : 'You see it below. Somebody who may turn rules on has to put it in use.', action: mayTurnOn && !dirty ? <Button onClick={() => void switcher.turn({ ...rule, waiting: 0 }, true)}>Turn on version {rule.next_version}</Button> : undefined },
        rule?.activate_at && { tone: 'info', title: `${waits} starts ${formatDateTime(rule.activate_at)}`, action: <Button onClick={() => void run(() => act('drop_waiting_version', { rule_id: rule.id }), 'Planned start taken back')}>Take back</Button> },
        rule && !rule.enabled && !rule.activate_at && rule.waiting > 0 && { tone: 'info', title: `${count(rule.waiting, 'run')} ${rule.waiting === 1 ? 'waits' : 'wait'}`, action: mayTurnOn ? <Button onClick={() => modal.confirm({ title: 'Cancel the waiting runs?', content: 'What they already did stays.', okText: 'Cancel runs', cancelText: 'Keep them', onOk: () => run(() => act('cancel_waiting_runs', { rule_id: rule.id }), 'Waiting runs canceled') })}>Cancel them</Button> : undefined },
      ]} />
      {rule ? <PartTabs activeKey={tab} onChange={(key) => setParams(key === 'rule' ? {} : { tab: key }, { replace: true })} items={[{ key: 'rule', label: 'Rule', children: editor }, { key: 'runs', label: 'Run history', children: <Runs ruleId={rule.id} /> }, { key: 'versions', label: <>Versions<Count n={versions.length} /></>, children: <Versions rule={rule} versions={versions} /> }]} /> : editor}
      {ask === 'save' && rule && <Ask title="Save rule" ok="Save rule" done="Rule saved" onClose={() => setAsk(null)} initial={{ when: 'now' }} run={(v) => send({ note: (v.note as string | undefined) ?? null, activateAt: v.when === 'later' ? (v.at as string) : null }).then(refresh)}>
        <p className="wfb-say">{words.trigger(draft.object, draft.body.trigger)}, {count(draft.body.actions.length, 'action')}.{mayTurnOn ? '' : ' The version in use goes on until somebody who may turn rules on puts this one in use.'}</p>
        {mayTurnOn && <Form.Item name="when" label="Starts" required><Choose options={[{ value: 'now', label: 'At once' }, { value: 'later', label: 'At a planned time' }]} /></Form.Item>}
        <Form.Item noStyle dependencies={['when']}>{({ getFieldValue }) => getFieldValue('when') === 'later' && <Form.Item name="at" label="Date and time" rules={need('Date and time')}><DateInput showTime /></Form.Item>}</Form.Item>
        <Form.Item name="note" label="What changed"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={500} /></Form.Item>
      </Ask>}
      {ask === 'plan' && rule && <Ask title="Plan the start" ok="Plan start" done="Start planned" onClose={() => setAsk(null)} run={(v) => act('plan_rule_start', { rule_id: rule.id, at: v.at }).then(refresh)}><Form.Item name="at" label="Date and time" rules={need('Date and time')}><DateInput showTime /></Form.Item></Ask>}
      {switcher.dialog}
    </Page>
  );
}
