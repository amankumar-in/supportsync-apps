// The member's own choice of notices: for each kind (to-do, appointment, message, document, bill) whether it may come by text and by email. It only takes notices away. What the sending rules
// refuse stays refused, whatever is chosen here. Kept on the member as the list "Notices turned off". Precedent: the communication preferences of a patient portal, one row per kind.
import type { NoticeEvent } from './rules.js';

export const NOTICE_KINDS: Array<{ key: NoticeEvent; label: string; es: string }> = [
  { key: 'todo', label: 'To-dos', es: 'Cosas por hacer' }, { key: 'appointment', label: 'Appointments', es: 'Citas' }, { key: 'message', label: 'Messages', es: 'Mensajes' }, { key: 'document', label: 'Documents', es: 'Documentos' }, { key: 'bill', label: 'Bills', es: 'Facturas' },
];
const value = (kind: NoticeEvent, channel: 'sms' | 'email') => `${kind}_${channel === 'sms' ? 'text' : 'email'}`;
export const isOff = (off: unknown, kind: NoticeEvent, channel: 'sms' | 'email'): boolean => Array.isArray(off) && off.includes(value(kind, channel));
/** Why it does not go, or null. */
export const turnedOff = (off: unknown, kind: NoticeEvent, channel: 'sms' | 'email'): string | null => (isOff(off, kind, channel) ? `The member turned off ${channel === 'sms' ? 'texts' : 'email'} about ${NOTICE_KINDS.find((k) => k.key === kind)!.label.toLowerCase()}.` : null);

export type NoticeChoices = Partial<Record<NoticeEvent, { text?: boolean; email?: boolean }>>;
/** For the member website: one row per kind, on or off for each channel. */
export const noticeRows = (off: unknown, lang: string) => NOTICE_KINDS.map((k) => ({ key: k.key, label: lang === 'es' ? k.es : k.label, text: !isOff(off, k.key, 'sms'), email: !isOff(off, k.key, 'email') }));
/** The list after the member's change; what was not mentioned stays. */
export function withChoices(off: unknown, choices: NoticeChoices): string[] {
  const now = new Set(Array.isArray(off) ? (off as string[]) : []);
  for (const k of NOTICE_KINDS) for (const channel of ['sms', 'email'] as const) { const on = choices[k.key]?.[channel === 'sms' ? 'text' : 'email']; if (on === true) now.delete(value(k.key, channel)); if (on === false) now.add(value(k.key, channel)); }
  return [...now].sort();
}
