// Words with fields of the record in them, such as the subject of a task that a rule creates: the shared letter editor without its layout tools
// (documents/merge/MergeEditor), given the fields of the record, of the records it links to and of the ones a workflow reads.
import { useMemo } from 'react';
import { useMeta } from '../../../lib/meta';
import { MergeEditor } from '../../documents/merge/MergeEditor';
import { labelOf, type Group } from '../../documents/merge/model';
import { useFieldChoices } from './ConditionEditor';
import type { Alias } from './words';

export interface FieldTextProps { object: string; value?: string; onChange?: (text: string) => void; label: string; lines?: boolean; aliases?: Alias[]; /** Names only this text can use, such as the approver. */ extra?: Array<{ path: string; label: string }>; disabled?: boolean; id?: string }
export function FieldText({ object, value, onChange, label, lines, aliases, extra, disabled, id }: FieldTextProps) {
  const choices = useFieldChoices(object, aliases); const { object: def } = useMeta(); const owned = Boolean(def(object));
  const groups = useMemo<Group[]>(() => [...choices.map((g, i) => ({ key: `f${i}`, label: g.label, fields: g.options.map((o) => ({ path: o.value, label: o.label })) })),
    { key: 'other', label: 'Other', fields: [...(owned ? [{ path: 'owner.name', label: 'Owner’s name' }] : []), { path: 'today', label: 'Today’s date' }, ...(extra ?? [])] }], [choices, owned, extra]);
  return <MergeEditor plain={lines ? 'text' : 'line'} value={value ?? ''} onChange={onChange} groups={groups} label={label} disabled={disabled} id={id} />;
}

/** A template's text to look at: its fields by name. */
export const readable = (text: string | null | undefined): string => (text ?? '').replace(/\{\{([\s\S]*?)\}\}/g, (_all, code: string) => `[${labelOf(code, [])}]`);
