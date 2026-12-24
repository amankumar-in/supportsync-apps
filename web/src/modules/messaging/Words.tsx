// The words of a message with the person's and the appointment's details as named chips, to write and to read. Nobody types or sees a code.
import { Fragment, type ReactNode } from 'react';
import { MergeEditor } from '../documents/merge/MergeEditor';
import type { Group } from '../documents/merge/model';
import '../../styles/documents-merge.css';
import type { MergeField } from './data';
import '../../styles/messaging.css';

const GROUPS: Array<[MergeField['group'], string]> = [['person', 'Person'], ['appointment', 'Appointment'], ['sender', 'Sender'], ['agency', 'Agency']];
export const fieldGroups = (fields: MergeField[], use: { appointment?: boolean }): Group[] =>
  GROUPS.filter(([key]) => (key !== 'appointment' || use.appointment) && !(key === 'sender' && use.appointment)).map(([key, label]) => ({ key, label, full: true, fields: fields.filter((f) => f.group === key).map((f) => ({ path: f.key, label: f.label })) }));

const TAG = /\{\{\s*([\w.]+)\s*(?:\|([^}]*))?\}\}/g;
/** A message keeps {{field|other words}}; the shared editor writes the fallback as default:"other words". */
const toEditor = (text: string) => text.replace(TAG, (_, key: string, other?: string) => (other?.trim() ? `{{${key} | default:"${other.trim()}"}}` : `{{${key}}}`));
const fromEditor = (text: string) => text.replace(/\{\{\s*([\w.]+)\s*\|\s*default:"([^"]*)"\s*\}\}/g, (_, key: string, other: string) => `{{${key}|${other}}}`);

export function WordsEditor({ value, onChange, groups, label, id, disabled }: { value?: string; onChange?: (text: string) => void; groups: Group[]; label: string; id?: string; disabled?: boolean }) {
  return <MergeEditor message id={id} label={label} groups={groups} disabled={disabled} value={toEditor(value ?? '')} onChange={(t) => onChange?.(fromEditor(t))} />;
}

/** The same words to read: a field is its name, with what is written when it is empty. */
export function ShownWords({ text, fields }: { text: string; fields: MergeField[] }) {
  const parts: Array<string | { label: string; other?: string }> = []; let last = 0;
  for (const m of text.matchAll(TAG)) { if (m.index > last) parts.push(text.slice(last, m.index)); parts.push({ label: fields.find((f) => f.key === m[1])?.label ?? 'Unknown field', other: m[2]?.trim() || undefined }); last = m.index + m[0].length; }
  if (last < text.length) parts.push(text.slice(last));
  return <span className="msg-words">{parts.map((p, i) => <Fragment key={i}>{typeof p === 'string' ? p : <span className="dm-chip">{p.label}{p.other ? ` or “${p.other}”` : ''}</span>}</Fragment>)}</span>;
}
/** Plain words for a list: field names in place of codes. */
export const plainWords = (text: string, fields: MergeField[]) => text.replace(TAG, (_, key: string) => `[${fields.find((f) => f.key === key)?.label ?? 'field'}]`).replace(/\s+/g, ' ');

/** A message as the person gets it: a text as a bubble, an email with its subject. */
export function Letter({ channel, subject, children }: { channel: string; subject?: ReactNode; children: ReactNode }) {
  return <div className={channel === 'email' || channel === 'todo' ? 'msg-letter is-page' : 'msg-letter'}>{subject && <b>{subject}</b>}<div>{children}</div></div>;
}
