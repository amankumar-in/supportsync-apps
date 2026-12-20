// STUB (replaced by the automation engineer). Edits an ordered list of automatic actions.
import type { Action } from '../types';

export interface ActionsEditorProps { object: string; value: Action[]; onChange: (value: Action[]) => void; context: 'rule' | 'step' | 'approval'; responsibilities?: Array<{ key: string; label: string }> }
export function ActionsEditor(_props: ActionsEditorProps) { return null; }
/** One line describing an action in plain words. */
export function describeAction(_action: Action): string { return ''; }
