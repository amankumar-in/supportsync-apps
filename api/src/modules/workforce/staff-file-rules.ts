// What stands in a staff file and whose move each thing is. Pure, so that it can be tested without a database.
// Precedent: the document request of Rippling and BambooHR: missing, waiting for HR, sent back, on file, and one line that says what is wrong.
import type { ClearanceItem } from './clearance.js';
import { HEALTH_TYPES } from './objects-people.js';
import { daysBetween, readableDay } from './logic.js';

export type FileState = 'match' | 'blocked' | 'decide' | 'waiting' | 'returned' | 'expired' | 'missing' | 'overdue' | 'expiring' | 'due' | 'ok';
/** `worker`: the person it is about. `hr`: HR, or the director in its place. */
export type Move = 'worker' | 'hr' | null;
export interface FileFacts { number: string | null; issued_by: string | null; license_type: string | null; license_standing: string | null; done_on: string | null; source: string | null }
export interface FileItem {
  key: string; kind: 'credential' | 'document' | 'check' | 'training' | 'contact'; type: string | null; title: string; state: FileState; /** What is wrong or how it stands, in one line. */ words: string; move: Move;
  expires: string | null; /** Without it the person does not work with members. */ needed: boolean; id: string | null; document_id: string | null; file_name?: string; file_type?: string; /** What is written on it, for the person and HR. */ facts?: FileFacts; hr_only?: boolean; added_on?: string | null; override?: { until: string; by: string } | null;
}
export interface CredentialIn { id: string; type: string | null; name: string; expiry_date: string | null; verification_status: string | null; document_id: string | null; proof: boolean; held: 'review' | 'no' | null; cleared_to_start: boolean | null; return_reason: string | null; created_on: string | null; license_type?: string | null; license_standing?: string | null }
export interface DocumentIn { id: string; title: string; category: string | null; document_id: string | null; expires_on: string | null; status: string | null; return_reason: string | null; hr_only: boolean; created_on: string | null }
export interface TrainingIn { key: string; title: string; due: string | null; blocking: boolean; pending: boolean }

/** What HR records itself: a worker is never asked for these. */
export const HR_RECORDS = ['background_check', 'fingerprint_clearance'];
/** Kinds of which a person has one that counts: an older one that a newer one replaced is no longer work. */
const MANY = ['certification', 'board_certification', 'immunization', 'other'];
const CREDENTIAL_OF: Record<string, string> = { background: 'background_check', fingerprint: 'fingerprint_clearance', tb: 'tb_test', license: 'professional_license', confidentiality: 'confidentiality_agreement', encryption: 'device_encryption' };
const RANK: FileState[] = ['match', 'blocked', 'decide', 'waiting', 'returned', 'expired', 'missing', 'overdue', 'expiring', 'due', 'ok'];
export const rankOf = (i: Pick<FileItem, 'state'>): number => RANK.indexOf(i.state);
const soon = (day: string | null, today: string, lead: number) => day !== null && day >= today && daysBetween(today, day) <= lead;

function credentialItem(c: CredentialIn, today: string, lead: number, needed: boolean): FileItem {
  const base = { key: `credential:${c.id}`, kind: 'credential' as const, type: c.type, title: c.name, expires: c.expiry_date, needed, id: c.id, document_id: c.document_id, added_on: c.created_on }; const by: Move = HR_RECORDS.includes(c.type ?? '') ? 'hr' : 'worker';
  if (c.held === 'no') return { ...base, state: 'blocked', words: 'HR decided against it', move: null };
  if (c.held === 'review') return { ...base, state: 'decide', words: 'The license shows discipline', move: 'hr' };
  if (c.expiry_date && c.expiry_date < today) return { ...base, state: 'expired', words: `Expired ${readableDay(c.expiry_date)}`, move: by };
  if (c.verification_status !== 'verified') {
    if (c.return_reason) return { ...base, state: 'returned', words: `Sent back: ${c.return_reason}`, move: by };
    const dates = HEALTH_TYPES.includes(c.type ?? ''); if (!c.proof && !dates && by === 'worker' && c.verification_status !== 'pending') return { ...base, state: 'missing', words: 'The copy is missing', move: 'worker' };
    return { ...base, state: 'waiting', words: 'Waiting for HR', move: 'hr' };
  }
  if (c.type === 'background_check' && c.cleared_to_start !== true) return { ...base, state: 'decide', words: 'Not cleared to start', move: 'hr' };
  if (c.type === 'professional_license' && (!c.expiry_date || !c.license_type || !c.license_standing)) return { ...base, state: 'waiting', words: 'Details are missing', move: 'hr' };
  if (soon(c.expiry_date, today, lead)) return { ...base, state: 'expiring', words: `Expires ${readableDay(c.expiry_date!)}`, move: by };
  return { ...base, state: 'ok', words: c.expiry_date ? `Expires ${readableDay(c.expiry_date)}` : 'On file', move: null };
}
function documentItem(d: DocumentIn, today: string, lead: number): FileItem {
  const base = { key: `document:${d.id}`, kind: 'document' as const, type: d.category, title: d.title, expires: d.expires_on, needed: false, id: d.id, document_id: d.document_id, hr_only: d.hr_only, added_on: d.created_on };
  if (d.status === 'waiting') return { ...base, state: 'waiting', words: 'Waiting for HR', move: 'hr' };
  if (d.status === 'returned') return { ...base, state: 'returned', words: `Sent back: ${d.return_reason ?? ''}`, move: 'worker' };
  if (d.expires_on && d.expires_on < today) return { ...base, state: 'expired', words: `Expired ${readableDay(d.expires_on)}`, move: 'worker' };
  if (soon(d.expires_on, today, lead)) return { ...base, state: 'expiring', words: `Expires ${readableDay(d.expires_on!)}`, move: 'worker' };
  return { ...base, state: 'ok', words: d.expires_on ? `Expires ${readableDay(d.expires_on)}` : 'On file', move: null };
}
/** A list check, or a requirement of which nothing is on file. */
function requirementItem(i: ClearanceItem, list: boolean): FileItem {
  const type = CREDENTIAL_OF[i.key] ?? null; const base = { key: `need:${i.key}`, kind: (list ? 'check' : i.key === 'hipaa' ? 'training' : 'credential') as FileItem['kind'], type: type ?? i.key, title: i.label, expires: i.until, needed: i.mode === 'block', id: null, document_id: null, override: i.override && { until: i.override.until, by: i.override.by } };
  if (i.ok) return i.late ? { ...base, state: 'due', words: `The next check was due ${readableDay(i.until!)}`, move: 'hr' } : { ...base, state: 'ok', words: list ? 'No match' : i.until ? `Expires ${readableDay(i.until)}` : 'Completed', move: null };
  if (i.why?.startsWith('Possible match')) return { ...base, state: 'match', words: 'Possible match', move: 'hr' };
  if (i.why === 'Confirmed match') return { ...base, state: 'blocked', words: 'Confirmed match', move: null };
  if (list) return { ...base, state: 'missing', words: 'Never checked', move: 'hr' };
  if (i.why?.startsWith('Expired')) return { ...base, state: 'expired', words: i.why, move: 'worker' };
  return { ...base, state: 'missing', words: i.key === 'hipaa' ? 'Not completed' : 'Not on file', move: type && HR_RECORDS.includes(type) ? 'hr' : 'worker' };
}

/** Everything of one person, the most urgent first. `lead`: from how many days before its end a thing is said to expire. */
export function fileItems(v: { today: string; lead: number; clearance: ClearanceItem[]; credentials: CredentialIn[]; documents: DocumentIn[]; trainings: TrainingIn[] }): { items: FileItem[]; /** Replaced by a newer one. */ earlier: FileItem[] } {
  const needs = new Map(v.clearance.flatMap((c) => (CREDENTIAL_OF[c.key] ? [[CREDENTIAL_OF[c.key]!, c] as const] : [])));
  const all = v.credentials.map((c) => ({ c, item: credentialItem(c, v.today, v.lead, needs.get(c.type ?? '')?.mode === 'block') }));
  const counts = (i: FileItem) => i.state === 'ok' || i.state === 'expiring'; const until = (c: CredentialIn) => c.expiry_date ?? '9999';
  const items: FileItem[] = []; const earlier: FileItem[] = [];
  for (const { c, item } of all) {
    const same = all.filter((x) => x.c !== c && x.c.type === c.type && (!MANY.includes(c.type ?? 'other') || x.c.name.trim().toLowerCase() === c.name.trim().toLowerCase()));
    // Replaced by one that counts and lasts longer. One that is running out while its renewal waits for HR is no work for the worker any more.
    if ((item.state === 'expired' || item.state === 'expiring') && same.some((x) => counts(x.item) && until(x.c) > until(c))) { earlier.push(item); continue; }
    if ((item.state === 'expired' || item.state === 'expiring') && same.some((x) => x.item.state === 'waiting' && until(x.c) > until(c))) { if (item.state === 'expired') earlier.push(item); else items.push({ ...item, state: 'ok', move: null }); continue; }
    const over = needs.get(c.type ?? '')?.override; items.push(over ? { ...item, override: { until: over.until, by: over.by } } : item);
  }
  for (const n of v.clearance) { const type = CREDENTIAL_OF[n.key]; if (type ? !v.credentials.some((c) => c.type === type) : n.key !== 'hipaa' || !v.trainings.some((t) => t.blocking)) items.push(requirementItem(n, !type && n.key !== 'hipaa')); }
  items.push(...v.documents.map((d) => documentItem(d, v.today, v.lead)));
  for (const t of v.trainings) { const late = t.due !== null && t.due < v.today; items.push({ key: `training:${t.key}`, kind: 'training', type: null, title: t.title, state: t.pending ? 'waiting' : late ? 'overdue' : 'due', words: t.pending ? 'Waiting for HR' : t.due ? `${late ? 'Was due' : 'Due'} ${readableDay(t.due)}` : 'Assigned', move: t.pending ? 'hr' : 'worker', expires: null, needed: t.blocking, id: t.key, document_id: null }); }
  const order = (a: FileItem, b: FileItem) => rankOf(a) - rankOf(b) || Number(b.needed) - Number(a.needed) || (a.expires ?? '9').localeCompare(b.expires ?? '9') || a.title.localeCompare(b.title);
  return { items: items.sort(order), earlier: earlier.sort(order) };
}

/** Health items are named only to HR and to the person. Everybody else reads one neutral line, and only while something is open. */
export function withoutHealth(items: FileItem[]): FileItem[] {
  const open = items.filter((i) => i.kind === 'credential' && HEALTH_TYPES.includes(i.type ?? '') && i.state !== 'ok'); const rest = items.filter((i) => !(i.kind === 'credential' && HEALTH_TYPES.includes(i.type ?? '')));
  return open.length ? [...rest, { key: 'health', kind: 'credential', type: null, title: 'A health requirement', state: 'missing' as const, words: 'Not complete', move: open[0]!.move, expires: null, needed: open.some((i) => i.needed), id: null, document_id: null }] : rest;
}

/** The counts of a file in the list of files: what HR has to look at, what the person still owes, and what runs out. */
export const tally = (items: FileItem[]): { review: number; missing: number; expiring: number } => ({ review: items.filter((i) => i.move === 'hr').length, missing: items.filter((i) => i.move === 'worker' && i.state !== 'expiring' && i.state !== 'due').length, expiring: items.filter((i) => i.state === 'expiring').length });
/** The first thing this reader can do something about: a worker sees their own part, HR its own. A supervisor does nothing in a file and sees what holds the person up. */
export const nextFor = (items: FileItem[], reader: 'worker' | 'hr' | 'supervisor'): FileItem | null => items.find((i) => (reader === 'supervisor' ? i.state !== 'ok' : i.move === reader) && !(i.override && !i.id)) ?? null;
