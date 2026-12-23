// The ordered list of things the software does by itself: for an automation rule, a workflow step or an approval. Each line says in words what it does and opens in place.
// The kinds come from the server; none of them can sign, attest, verify a member's answer, clear a hold or release a claim.
import { Button, Dropdown, Form, Skeleton } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { Icon } from '../../../ui/Icon';
import { Nothing, Status } from '../../../ui/Page';
import type { Action, ConditionGroup } from '../types';
import { ActionForm, actionProblems, OnlyIfSwitch } from './ActionForm';
import { cleanConditions, ConditionEditor } from './ConditionEditor';
import { useBuilderOptions } from './options';
import { useWords, type Alias } from './words';

export interface ActionsEditorProps {
  object: string; value: Action[]; onChange: (value: Action[]) => void; context: 'rule' | 'step' | 'approval'; responsibilities?: Array<{ key: string; label: string }>;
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
  return value === undefined || value === null || value === '' ? [] : [[key, value]];
})) as Action);

function blank(type: string, person: 'member' | 'record' | ''): Action {
  switch (type) {
    case 'create_task': return { type, subject: '', assignTo: { type: 'record_owner' }, dueIn: { amount: 1, unit: 'business_days' }, priority: 'normal' };
    case 'update_fields': return { type, values: {} };
    case 'assign_owner': return { type, rule: { type: 'round_robin', pool: {} } };
    case 'notify': return { type, to: { type: 'record_owner' }, title: '' };
    case 'queue_message': return { type, channel: 'email', to: person };
    case 'create_record': return { type, object: '', values: {} };
    case 'wait': return { type, duration: { amount: 1, unit: 'calendar_days' } };
    default: return { type };
  }
}

export function ActionsEditor({ object, value, onChange, context, responsibilities, aliases, disabled, check }: ActionsEditorProps) {
  const { object: getObject } = useMeta(); const { data: options, isLoading, error, refetch } = useBuilderOptions(); const words = useWords(aliases, responsibilities);
  const [open, setOpen] = useState<number | null>(null); const [asked, setAsked] = useState<number | null>(null);
  if (isLoading) return <Skeleton active paragraph={{ rows: 2 }} />;
  if (error || !options) return <Nothing title="The actions could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>} />;
  const def = getObject(object); const types = options.actionTypes.filter((t) => context === 'rule' || t.key !== 'wait'); const labelOf = (type: string) => types.find((t) => t.key === type)?.label ?? 'Step from an older version';
  const start = (type: string) => blank(type, object !== 'member' && def?.fields.some((f) => f.key === 'member_id') ? 'member' : ['member', 'contact', 'lead', 'member_contact'].includes(object) ? 'record' : '');
  const put = (index: number, action: Action) => onChange(value.map((a, i) => (i === index ? action : a)));
  const move = (index: number, by: number) => { const next = [...value]; const [one] = next.splice(index, 1); next.splice(index + by, 0, one!); onChange(next); setOpen(open === index ? index + by : open === index + by ? index : open); };
  return (
    <div className="au-actions">
      {!value.length && <span className="au-cond-none">No actions</span>}
      {value.length > 0 && <ol>{value.map((action, index) => {
        const here = open === index && !disabled; const problems = actionProblems(action); const missing = Object.keys(problems).length > 0; const only = Boolean(action.onlyIf?.conditions.length) || asked === index;
        const said = <><i aria-hidden>{index + 1}</i><span><b>{labelOf(action.type)}</b>{!here && <span>{words.action(object, action)}{action.onlyIf?.conditions.length ? `, only if ${words.conditions(object, action.onlyIf)}` : ''}</span>}</span></>;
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
              <ActionForm key={action.type} action={action} object={object} options={options} aliases={aliases} responsibilities={responsibilities} approval={context === 'approval'} types={types} check={check} onChange={(next) => put(index, next)} onType={(type) => put(index, { ...start(type), ...(action.onlyIf ? { onlyIf: action.onlyIf } : {}) })} />
              {action.type !== 'wait' && !problems.type && <div className="au-only">
                <OnlyIfSwitch on={only} onChange={(on) => { setAsked(on ? index : null); put(index, { ...action, onlyIf: on ? { match: 'all', conditions: [{ field: '', op: 'eq' }] } : undefined }); }} />
                {only && <ConditionEditor object={object} aliases={aliases} value={action.onlyIf} check={check} emptyText="No conditions" allowChanged={context === 'rule'} onChange={(onlyIf) => put(index, { ...action, onlyIf })} />}
              </div>}
            </Form>}
          </li>
        );
      })}</ol>}
      {!disabled && <Dropdown trigger={['click']} menu={{ className: 'au-menu', items: types.map((t) => ({ key: t.key, label: t.label, onClick: () => { onChange([...value, start(t.key)]); setOpen(value.length); } })) }}><Button icon={<Icon name="plus" />}>Add action</Button></Dropdown>}
    </div>
  );
}
