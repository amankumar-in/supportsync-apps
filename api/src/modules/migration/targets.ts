// The record types an old system's export can fill, in the order they are loaded: a parent is always there before its child.
// Research: PL-223 (dependency order), PL-225 (originals), PL-226 (restrictions and accounts), BL-094 (billing history).
import { PARTS_MORE } from '../export/setup-tables.js';
import { isCredential } from '../imports/detect.js';
import { getObject } from '../../platform/registry.js';
import type { FieldDef } from '../../platform/types.js';
import type { Category, Special } from './tables.js';

export interface Target {
  key: string; label: string; plural: string; order: number; category: Category;
  /** Fields that point to a record of the same export. A row waits while its parent is not there. */
  parents: string[];
  /** Left out of the choices: rights and sign-ins never come from an old system. */
  never?: string[];
  specials: Special[]; hints?: RegExp[];
  /** Compared with existing records before a new one is made. */
  identity?: boolean;
}
const t = (key: string, order: number, category: Category, parents: string[], more: Partial<Target> = {}): Target => { const o = getObject(key); return { key, label: o?.label ?? key, plural: o?.plural ?? key, order, category, parents, specials: ['external_id', 'created', 'modified'], ...more }; };
let made: Record<string, Target> | null = null;
const all = (): Record<string, Target> => (made ??= Object.fromEntries([
  t('organization', 1, 'people', [], { identity: true, hints: [/\bagency name|organization/i] }), t('member', 2, 'people', [], { identity: true, never: ['photo_id'], hints: [/birth|dob/i, /client id|member id|patient id/i] }),
  t('member_contact', 3, 'people', ['member_id'], { never: ['may_discuss', 'may_schedule', 'may_receive_messages', 'may_sign', 'authority_basis', 'authority_covers', 'authority_verified_on', 'authority_verified_by'], hints: [/relationship/i, /emergency/i] }),
  t('coverage', 4, 'people', ['member_id'], { hints: [/insurance|payer|policy/i, /effective/i] }), t('referral', 5, 'people', ['member_id'], { hints: [/referral/i] }), t('episode', 6, 'people', ['member_id'], { hints: [/program|enroll/i, /discharge|closed/i] }),
  t('authorization', 7, 'billing', ['member_id', 'episode_id'], { hints: [/auth/i, /units/i] }), t('calendar_event', 8, 'appointments', ['member_id', 'episode_id'], { label: 'Appointment', plural: 'Appointments', specials: ['external_id', 'created', 'modified', 'documented'], never: ['title', 'calendar_id', 'reminders', 'use_default_reminders', 'rrule'], hints: [/appointment/i, /start time|start date and time/i] }), t('task', 9, 'tasks', ['member_id', 'episode_id'], { hints: [/due/i, /task|to.?do/i] }),
  t('legacy_record', 10, 'signed', ['member_id', 'amends_id'], { specials: ['external_id', 'created', 'modified', 'author', 'label', 'file'], hints: [/note|document|form/i, /signed|author/i, /file ?name/i] }),
  t('legacy_claim', 11, 'billing', ['member_id'], { specials: ['external_id', 'created', 'modified', 'author'], hints: [/claim/i, /balance|billed/i] }), t('legacy_open_item', 12, 'billing', ['member_id', 'legacy_claim_id'], { hints: [/unbilled|open item/i] }),
].map((x) => [x.key, x])));
export const TARGETS = new Proxy({} as Record<string, Target>, { get: (_t, k) => (typeof k === 'string' ? all()[k] : undefined), ownKeys: () => Object.keys(all()), getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }), has: (_t, k) => k in all() });

/** A file somebody decided to leave out. It stays on the manifest and needs no field mapping. */
export const LEFT_OUT = 'none';
/** The target of any record type: one of ours, or a plain entry for a type that only a full export brings. Those go last when a run is taken back first. */
const MESSAGES: Record<string, [string, string]> = { msg_messages: ['Message', 'Messages'], msg_people: ['Person in a conversation', 'People in conversations'], settings: ['Setting', 'Settings'], msg_links: ['Record linked to a conversation', 'Records linked to conversations'] };
export const targetOf = (key: string): Target => TARGETS[key] ?? { key, label: MESSAGES[key]?.[0] ?? getObject(key)?.label ?? 'Entry on a record', plural: MESSAGES[key]?.[1] ?? PARTS_MORE.find((p) => `part_${p.table}` === key)?.title ?? getObject(key)?.plural ?? 'Entries on records', order: 50, category: 'people', parents: [], specials: [] };
const PLAIN = new Set(['text', 'textarea', 'richtext', 'number', 'currency', 'percent', 'date', 'datetime', 'time', 'boolean', 'picklist', 'multipicklist', 'tags', 'lookup', 'user', 'email', 'phone', 'url']);
const LEGACY = new Set(['legacy_record', 'legacy_claim', 'legacy_open_item']);
/** Written by the import itself, from the file or from the special columns. */
const OWN = new Set(['source_system', 'external_id', 'source_created', 'source_modified', 'sha256', 'mime', 'size', 'pages', 'text_layer', 'file_name', 'restricted', 'needs_review', 'reviewed_by_name', 'reviewed_at', 'replaced_by_id', 'version', 'position', 'author_name', 'rendering_name', 'resolved_at', 'source', 'number', 'author_user_id']);
export function targetFields(key: string, fields?: FieldDef[]): FieldDef[] {
  const target = TARGETS[key]; const list = fields ?? getObject(key)?.fields ?? []; const legacy = LEGACY.has(key);
  const out = list.filter((f) => PLAIN.has(f.type) && (legacy ? !OWN.has(f.key) : !f.readOnly) && !target?.never?.includes(f.key) && !/(hash|secret|token|password)/.test(f.key));
  if (key === 'calendar_event') return [...out.map((f) => (f.key === 'end_at' ? { ...f, required: false } : f)), { key: 'duration', label: 'Duration (minutes)', type: 'number' as const }];
  if (key === 'authorization') { const used = list.find((f) => f.key === 'units_used_prior'); if (used) return out.map((f) => (f.key === 'units_used_prior' ? { ...f, label: 'Units used to date' } : f)); }
  return out;
}
export { isCredential };
export const HIDDEN = '••••••';
/** A row as people see it: every column but sign-in details, which are neither imported nor shown. */
export const shownRow = (headers: string[], cells: string[], fieldOf: (column: string) => string | null) => headers.map((h, i) => ({ column: h, value: isCredential(h) && cells[i] ? HIDDEN : cells[i] ?? '', field: fieldOf(h) }));
