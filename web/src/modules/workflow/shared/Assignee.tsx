// Who does the work: the owner, a person, the next in turn of a group, a match on language or county, or a supervisor.
import { Checkbox, Form, InputNumber, Select } from 'antd';
import { useMeta } from '../../../lib/meta';
import { UserInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import type { AssigneeRule, BuilderOptions, Pool } from '../types';
import { useFieldChoices } from './ConditionEditor';
import type { Alias } from './words';

type PoolKind = 'role' | 'team' | 'queue' | 'people';
const kindOf = (p: Pool): PoolKind => (p.queueId !== undefined ? 'queue' : p.teamId !== undefined ? 'team' : p.userIds !== undefined ? 'people' : 'role');
const picked = (p?: Pool) => Boolean(p?.roleKey || p?.teamId || p?.queueId || p?.userIds?.length);

/** What is still missing in a choice of person, or null. */
export function assigneeProblem(rule: AssigneeRule | undefined): string | null {
  switch (rule?.type) {
    case undefined: return 'Person is required.';
    case 'user': return rule.userId ? null : 'Person is required.';
    case 'record_field': return rule.field ? null : 'Field is required.';
    case 'responsibility': return rule.role ? null : 'Responsibility is required.';
    case 'round_robin': case 'least_loaded': return picked(rule.pool) ? null : 'Group is required.';
    case 'match': return !picked(rule.pool) ? 'Group is required.' : !rule.recordField ? 'Field to match is required.' : rule.fallback ? assigneeProblem(rule.fallback) : null;
    case 'supervisor_of': return assigneeProblem(rule.of) ?? (rule.fallback ? assigneeProblem(rule.fallback) : null);
    default: return null;
  }
}

function PoolFields({ value, onChange, options, wrong }: { value: Pool; onChange: (pool: Pool) => void; options: BuilderOptions; wrong?: boolean }) {
  const limit = value.openLimit === undefined ? {} : { openLimit: value.openLimit }; const kind = kindOf(value); const status = wrong && !picked(value) ? 'error' as const : undefined;
  const lists = { role: { label: 'Role', empty: 'No roles', value: value.roleKey, options: options.roles.map((r) => ({ value: r.key, label: r.name })), set: (roleKey: string): Pool => ({ ...limit, roleKey }) }, team: { label: 'Team', empty: 'No teams. Add one under Admin, Users and roles.', value: value.teamId, options: options.teams.map((t) => ({ value: t.id, label: t.name })), set: (teamId: string): Pool => ({ ...limit, teamId }) },
    queue: { label: 'Queue', empty: 'No queues. Add one under Admin, Tasks.', value: value.queueId, options: options.queues.map((q) => ({ value: q.id, label: q.name })), set: (queueId: string): Pool => ({ ...limit, queueId }) } };
  const l = kind === 'people' ? null : lists[kind];
  return (
    <>
      <Choose<PoolKind> label="Group" value={kind} onChange={(k) => onChange({ ...limit, ...(k === 'queue' ? { queueId: '' } : k === 'team' ? { teamId: '' } : k === 'people' ? { userIds: [] } : { roleKey: '' }) })} options={[{ value: 'role', label: 'Role' }, { value: 'team', label: 'Team' }, { value: 'queue', label: 'Queue' }, { value: 'people', label: 'People' }]} />
      {l ? <Select className="ss-full" aria-label={l.label} placeholder={l.label} status={status} notFoundContent={l.empty} showSearch={searchBox(l.options.length)} value={l.value || undefined} options={l.options} onChange={(v: string) => onChange(l.set(v))} />
        : <UserInput multiple placeholder="People" value={value.userIds ?? []} onChange={(ids) => onChange({ ...limit, userIds: (ids as string[] | null) ?? [] })} />}
      <label className="au-line l-mid l-flex l-g12 l-between"><span>Skip people who have this many open records</span><InputNumber min={1} max={10000} precision={0} placeholder="No limit" value={value.openLimit ?? null} onChange={(n) => { const { openLimit: _old, ...rest } = value; onChange(n ? { ...rest, openLimit: n } : rest); }} /></label>
    </>
  );
}

export interface AssigneeProps { object: string; value: AssigneeRule | undefined; onChange: (rule: AssigneeRule) => void; options: BuilderOptions; responsibilities?: Array<{ key: string; label: string }>; aliases?: Alias[]; label: string; check?: boolean; depth?: number }
export function Assignee({ object, value, onChange, options, responsibilities, aliases, label, check, depth = 0 }: AssigneeProps) {
  const { object: getObject } = useMeta(); const def = getObject(object); const rule: AssigneeRule = value ?? { type: 'record_owner' };
  const people = useFieldChoices(object, aliases, (f) => f.type === 'user'); const matches = (def?.fields ?? []).filter((f) => ['picklist', 'multipicklist', 'text'].includes(f.type)).map((f) => ({ value: f.key, label: f.label }));
  const kinds = options.assigneeRules.filter((k) => (k.key !== 'responsibility' || responsibilities?.length || rule.type === 'responsibility') && (depth < 2 || k.key !== 'supervisor_of'));
  const pool = 'pool' in rule ? rule.pool : {}; const count = people.reduce((n, g) => n + g.options.length, 0); const wrong = (bad: boolean) => (check && bad ? 'error' as const : undefined);
  const start = (type: string): AssigneeRule => {
    switch (type) {
      case 'triggering_user': return { type }; case 'record_field': return { type, field: '' }; case 'user': return { type, userId: '' }; case 'responsibility': return { type, role: '' }; case 'round_robin': case 'least_loaded': return { type, pool };
      case 'match': return { type, pool, on: 'language', recordField: matches.find((f) => f.value.includes('language'))?.value ?? '', then: 'least_loaded' }; case 'supervisor_of': return { type, of: { type: 'record_owner' } }; default: return { type: 'record_owner' };
    }
  };
  const more = { object, options, responsibilities, aliases, check, depth: depth + 1 };
  return (
    <div className={depth ? 'au-who l-grid l-g8 l-min0 ss-full is-inner' : 'au-who l-grid l-g8 l-min0 ss-full'}>
      <Select className="ss-full" aria-label={label} value={rule.type} onChange={(type: string) => onChange(start(type))} options={kinds.map((k) => ({ value: k.key as AssigneeRule['type'], label: k.label }))} showSearch={searchBox(kinds.length)} />
      {rule.type === 'user' && <UserInput placeholder="Person" value={rule.userId || undefined} onChange={(id) => onChange({ type: 'user', userId: (id as string | null) ?? '' })} />}
      {rule.type === 'record_field' && <Select className="ss-full" aria-label="Field" placeholder="Field" status={wrong(!rule.field)} value={rule.field || undefined} options={people} onChange={(field: string) => onChange({ type: 'record_field', field })} showSearch={searchBox(count)} />}
      {rule.type === 'responsibility' && <Select className="ss-full" aria-label="Responsibility" placeholder="Responsibility" status={wrong(!rule.role)} value={rule.role || undefined} options={(responsibilities ?? []).map((r) => ({ value: r.key, label: r.label }))} onChange={(role: string) => onChange({ type: 'responsibility', role })} showSearch={searchBox(responsibilities?.length ?? 0)} />}
      {(rule.type === 'round_robin' || rule.type === 'least_loaded' || rule.type === 'match') && <PoolFields value={rule.pool ?? {}} options={options} wrong={check} onChange={(p) => onChange({ ...rule, pool: p })} />}
      {rule.type === 'match' && <div className="au-two">
        <Form.Item label="Same" required><Choose label="Same" value={rule.on} onChange={(o) => onChange({ ...rule, on: o })} options={[{ value: 'language', label: 'Language' }, { value: 'county', label: 'County' }, { value: 'territory', label: 'Territory' }]} /></Form.Item>
        <Form.Item label="Same as this field" required validateStatus={wrong(!rule.recordField)}><Select placeholder="Field" value={rule.recordField || undefined} onChange={(recordField: string) => onChange({ ...rule, recordField })} options={matches} showSearch={searchBox(matches.length)} /></Form.Item>
        <Form.Item label="When several match" required><Choose label="When several match" value={rule.then ?? 'least_loaded'} onChange={(then) => onChange({ ...rule, then })} options={[{ value: 'least_loaded', label: 'Fewest open tasks' }, { value: 'round_robin', label: 'Next in turn' }]} /></Form.Item>
      </div>}
      {rule.type === 'supervisor_of' && <Form.Item label="Supervisor of" required><Assignee {...more} label="Supervisor of" value={rule.of} onChange={(of) => onChange({ ...rule, of })} /></Form.Item>}
      {(rule.type === 'match' || rule.type === 'supervisor_of') && depth < 2 && <>
        <Checkbox checked={Boolean(rule.fallback)} onChange={(e) => onChange({ ...rule, fallback: e.target.checked ? { type: 'least_loaded', pool: { roleKey: 'supervisor' } } : undefined })}>When no one is found, choose someone else</Checkbox>
        {rule.fallback && <Assignee {...more} label="Someone else" value={rule.fallback} onChange={(fallback) => onChange({ ...rule, fallback })} />}
      </>}
    </div>
  );
}
