// The ordered list of things the software does by itself: for an automation rule, a workflow step or an approval. Each line says in words what it does and opens in place.
// The kinds come from the server; none of them can sign, attest, verify a member's answer, clear a hold or release a claim.
import { Button, Dropdown, Form, Skeleton } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { Icon } from '../../../ui/Icon';
import { Nothing, Status } from '../../../ui/Page';
import type { Action, ConditionGroup, OnFail } from '../types';
import { Choose } from '../../../ui/Choose';
import { ActionForm, actionProblems, OnlyIfSwitch } from './ActionForm';
import { cleanConditions, ConditionEditor } from './ConditionEditor';
import { useBuilderOptions } from './options';
import { useWords, type Alias } from './words';

export interface ActionsEditorProps {
  object: string; value: Action[]; onChange: (value: Action[]) => void; context: 'rule' | 'fault' | 'step' | 'approval'; ruleId?: string;
  /** The record is gone by then: a rule that starts when it is deleted. */
  gone?: boolean; responsibilities?: Array<{ key: string; label: string }>;
  /** Records a workflow reads besides its own. */
  aliases?: Alias[]; disabled?: boolean;
  /** Mark what is missing: set when somebody tried to save. */
  check?: boolean;
}

/** The first thing missing in a list of actions, with its number; null when all are complete. */
export function actionsProblem(actions: Action[] | undefined): string | null {
  for (const [i, action] of (actions ?? []).entries()) { const first = Object.values(actionProblems(action))[0]; if (first) return `Action ${i + 1}: ${first}`; }
  return null;
}

/** Without empty optional answers and empty conditions. */
export const cleanActions = (actions: Action[]): Action[] => actions.map((action) => Object.fromEntries(Object.entries(action).flatMap(([key, value]) => {
  if (key === 'onlyIf') { const only = cleanConditions(value as ConditionGroup | undefined); return only ? [[key, only]] : []; }
  if (key === 'onFail') { const f = value as OnFail | undefined; return !f || f.do === 'continue' ? [] : [[key, f.do === 'actions' ? { do: 'actions', actions: cleanActions(f.actions ?? []) } : { do: 'stop' }]]; }
  if (key === 'subjects') return [[key, (value as string[]).map((x) => x.trim()).filter(Boolean)]];
  return value === undefined || value === null || value === '' ? [] : [[key, value]];
})) as Action);

const ON_TASKS = ['add_subtasks', 'add_comment', 'add_follower', 'set_due_date', 'move_section']; const WITHOUT_RECORD = ['create_task', 'notify', 'queue_message', 'create_record', 'webhook']; const FOR_RULES = ['delete_record', 'run_rule'];
const FAIL: Array<{ value: OnFail['do']; label: string }> = [{ value: 'continue', label: 'Go on with the next action' }, { value: 'stop', label: 'Stop here' }, { value: 'actions', label: 'Do something else, then stop' }];

function blank(type: string, person: 'member' | 'record' | ''): Action {
  switch (type) {
    case 'create_task': return { type, subject: '', assignTo: { type: 'record_owner' }, dueIn: { amount: 1, unit: 'business_days' }, priority: 'normal' };
    case 'update_fields': return { type, values: {} };
    case 'assign_owner': return { type, rule: { type: 'round_robin', pool: {} } };
    case 'notify': return { type, to: { type: 'record_owner' }, title: '' };
    case 'queue_message': return { type, channel: 'email', to: person };
    case 'create_record': return { type, object: '', values: {} };
    case 'add_subtasks': return { type, subjects: [], assignTo: { type: 'record_field', field: 'assignee_id' } };
    case 'add_follower': return { type, who: { type: 'user', userId: '' } };
    case 'set_due_date': return { type, dueIn: { amount: 1, unit: 'business_days' } };
    case 'wait': return { type, duration: { amount: 1, unit: 'calendar_days' } };
    default: return { type };
  }
}

const failOf = (action: Action): OnFail => (action as { onFail?: OnFail }).onFail ?? { do: 'continue' };
export function ActionsEditor({ object, value, onChange, context, responsibilities, aliases, disabled, check, ruleId, gone }: ActionsEditorProps) {
  const { object: getObject } = useMeta(); const { data: options, isLoading, error, refetch } = useBuilderOptions(); const words = useWords(aliases, responsibilities);
  const [open, setOpen] = useState<number | null>(null); const [asked, setAsked] = useState<number | null>(null);
  if (isLoading) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (error || !options) return <Nothing title="The actions could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>} />;
  const def = getObject(object); const ofRule = context === 'rule' || context === 'fault'; const noDelete = Boolean(options.objects.find((o) => o.key === object)?.noDelete);
  const types = options.actionTypes.filter((t) => (context === 'rule' || t.key !== 'wait') && (object === 'task' || !ON_TASKS.includes(t.key)) && (ofRule || !FOR_RULES.includes(t.key)) && (t.key !== 'delete_record' || !noDelete) && (!gone || WITHOUT_RECORD.includes(t.key))); const labelOf = (type: string) => options.actionTypes.find((t) => t.key === type)?.label ?? 'Step from an older version';
  const start = (type: string) => blank(type, object !== 'member' && def?.fields.some((f) => f.key === 'member_id') ? 'member' : ['member', 'contact', 'lead', 'member_contact'].includes(object) ? 'record' : '');
  const put = (index: number, action: Action) => onChange(value.map((a, i) => (i === index ? action : a)));
  const move = (index: number, by: number) => { const next = [...value]; const [one] = next.splice(index, 1); next.splice(index + by, 0, one!); onChange(next); setOpen(open === index ? index + by : open === index + by ? index : open); };
  return (
    <div className="au-actions l-grid l-g12 l-left l-min0">
      {!value.length && <span className="au-cond-none">No actions</span>}
      {value.length > 0 && <ol>{value.map((action, index) => {
        const here = open === index && !disabled; const problems = actionProblems(action); const missing = Object.keys(problems).length > 0; const only = Boolean(action.onlyIf?.conditions.length) || asked === index;
        const said = <><i aria-hidden>{index + 1}</i><span><b>{labelOf(action.type)}</b>{!here && <span>{words.action(object, action)}{action.onlyIf?.conditions.length ? `, only if ${words.conditions(object, action.onlyIf)}` : ''}{failOf(action).do === 'stop' ? '. Stops here if it fails' : failOf(action).do === 'actions' ? `. If it fails: ${(failOf(action).actions ?? []).map((x) => words.action(object, x)).join(', ')}` : ''}</span>}</span></>;
        return (
          <li key={index} className={here ? 'is-open' : check && missing ? 'is-wrong' : undefined}>
            <header>
              {disabled ? <div className="au-act">{said}</div> : <button type="button" className="au-act" aria-expanded={here} onClick={() => setOpen(here ? null : index)}>{said}<Icon name={here ? 'up' : 'down'} size={12} /></button>}
              {!here && missing && <Status tone="warn">Not finished</Status>}
              {!disabled && <Dropdown trigger={['click']} menu={{ items: [
                { key: 'up', label: 'Move up', disabled: index === 0, onClick: () => move(index, -1) }, { key: 'down', label: 'Move down', disabled: index === value.length - 1, onClick: () => move(index, 1) },
                { key: 'copy', label: 'Duplicate', onClick: () => { onChange([...value.slice(0, index + 1), structuredClone(action), ...value.slice(index + 1)]); setOpen(index + 1); } },
                { type: 'divider' }, { key: 'remove', label: 'Remove', danger: true, onClick: () => { onChange(value.filter((_, i) => i !== index)); setOpen(null); } },
              ] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for step ${index + 1}`} /></Dropdown>}
            </header>
            {here && <Form layout="vertical" component="div" className="au-act-body">
              <ActionForm key={action.type} action={action} object={object} options={options} aliases={aliases} responsibilities={responsibilities} approval={context === 'approval'} types={types} check={check} rule={ofRule} ruleId={ruleId} onChange={(next) => put(index, next)} onType={(type) => put(index, { ...start(type), ...(action.onlyIf ? { onlyIf: action.onlyIf } : {}) })} />
              {action.type !== 'wait' && !problems.type && <div className="au-only l-grid l-g12 l-left">
                <OnlyIfSwitch on={only} onChange={(on) => { setAsked(on ? index : null); put(index, { ...action, onlyIf: on ? { match: 'all', conditions: [{ field: '', op: 'eq' }] } : undefined }); }} />
                {only && <ConditionEditor object={object} aliases={aliases} value={action.onlyIf} check={check} emptyText="No conditions" allowChanged={ofRule} onChange={(onlyIf) => put(index, { ...action, onlyIf })} />}
              </div>}
              {context === 'rule' && action.type !== 'wait' && !problems.type && <Form.Item label="If it fails" className="au-fails"><Choose label="If it fails" value={failOf(action).do} options={FAIL} onChange={(d) => put(index, { ...action, onFail: d === 'continue' ? undefined : { do: d, ...(d === 'actions' ? { actions: failOf(action).actions ?? [] } : {}) } })} />
                {failOf(action).do === 'actions' && <div className="au-who l-grid l-g8 l-min0 ss-full is-inner"><ActionsEditor object={object} value={failOf(action).actions ?? []} context="fault" ruleId={ruleId} gone={gone} check={check} onChange={(actions) => put(index, { ...action, onFail: { do: 'actions', actions } })} /></div>}
              </Form.Item>}
            </Form>}
          </li>
        );
      })}</ol>}
      {!disabled && <Dropdown trigger={['click']} menu={{ className: 'au-menu', items: types.map((t) => ({ key: t.key, label: t.label, onClick: () => { onChange([...value, start(t.key)]); setOpen(value.length); } })) }}><Button icon={<Icon name="plus" />}>Add action</Button></Dropdown>}
    </div>
  );
}
