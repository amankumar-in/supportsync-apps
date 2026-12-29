// What the AI may plan from: everything on file about one member that this person may open, gathered once for every place that drafts a plan.
// Precedent: the patient summary that Epic's and Abridge's drafting read before they write. Each entry keeps where it came from, so that
// a proposal can show its source. It is read with the person's own rights; inside `closedToAi` a restricted record is not there at all.
// Words the person wrote for a member to read, addresses, phone numbers and payer numbers are not part of it.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { ifRefused } from '../../lib/errors.js';
import { agencyPicklists, listRecords } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import { dayIn } from '../../lib/agency-date.js';
import { readAbout } from './gate.js';

type Row = Record<string, any>;
export interface Entry { key: string; kind: string; label: string; path: string | null; text: string; /** For a booked visit: its day and what it is called. */ booked?: { on: string; title: string }; /** The agency\u2019s own work on the case, such as a step of the program\u2019s workflow: not a fact about the member\u2019s life. */ staff?: boolean }

interface Source { kind: string; object: string; name: string; fields: string[]; date: string[]; most: number; path?: (r: Row) => string | null }
// In the order they matter: when the whole is too long, what stands last is left out first.
const SOURCES: Source[] = [
  { kind: 'note', object: 'note', name: 'Note', fields: ['type', 'contact_method', 'narrative', 'member_response', 'plan', 'next_steps', 'content'], date: ['service_date'], most: 15, path: (r) => `/notes/${r.id}` },
  { kind: 'contact', object: 'outreach_attempt', name: 'Contact', fields: ['method', 'outcome', 'took_place', 'comment', 'next_attempt_on'], date: ['attempted_at'], most: 12 },
  { kind: 'task', object: 'task', name: 'Task due', fields: ['subject', 'status', 'due_date', 'outcome', 'description'], date: ['due_date', 'created_at'], most: 30, path: (r) => `/tasks?task=${r.id}` },
  { kind: 'visit', object: 'calendar_event', name: 'Visit', fields: ['title', 'status', 'cancel_reason', 'no_show_reason', 'transportation_needed', 'interpreter_needed'], date: ['start_at', 'start_date'], most: 20, path: (r) => `/calendar?event=${r.id}` },
  { kind: 'stay', object: 'transition_event', name: 'Hospital stay or transition', fields: ['type', 'facility', 'reason', 'admit_date', 'discharge_date', 'disposition'], date: ['discharge_date', 'admit_date'], most: 8, path: (r) => `/o/transition_event/${r.id}` },
  { kind: 'referral', object: 'referral_out', name: 'Referral', fields: ['service', 'organization_name', 'reason', 'status', 'loop_status', 'follow_up_date', 'outcome', 'outcome_notes'], date: ['sent_on', 'created_at'], most: 15, path: (r) => `/o/referral_out/${r.id}` },
  { kind: 'need', object: 'identified_need', name: 'Need', fields: ['domain', 'detail', 'status', 'dismiss_reason'], date: ['found_on'], most: 20 },
  { kind: 'diagnosis', object: 'diagnosis', name: 'Diagnosis', fields: ['code', 'description', 'status'], date: ['diagnosed_on', 'onset_date'], most: 25 },
  { kind: 'medication', object: 'medication', name: 'Medicine', fields: ['name', 'dose', 'frequency', 'indication', 'status', 'adherence', 'stop_reason'], date: ['start_date'], most: 30 },
  { kind: 'allergy', object: 'allergy', name: 'Allergy', fields: ['allergen', 'reaction', 'severity', 'status'], date: ['reviewed_on'], most: 15 },
  { kind: 'history', object: 'health_history', name: 'Health history', fields: ['kind', 'name', 'relationship', 'status', 'detail', 'happened_text'], date: ['happened_on'], most: 20 },
  { kind: 'order', object: 'clinical_order', name: 'Order', fields: ['type', 'status', 'summary', 'reason'], date: ['ordered_on'], most: 10 },
  { kind: 'result', object: 'lab_result', name: 'Result', fields: ['test_name', 'value', 'unit', 'flag', 'result_status'], date: ['resulted_on', 'collected_on'], most: 15 },
  { kind: 'authorization', object: 'authorization', name: 'Authorization', fields: ['type', 'status', 'service_code', 'start_date', 'end_date', 'units_authorized', 'units_used', 'denial_reason'], date: ['requested_on', 'created_at'], most: 8 },
  { kind: 'coverage', object: 'coverage', name: 'Coverage', fields: ['plan_name', 'status', 'effective_date', 'end_date'], date: ['effective_date'], most: 4 },
  { kind: 'plan', object: 'care_plan', name: 'Earlier care plan', fields: ['status', 'change_reason', 'summary', 'strengths', 'barriers', 'member_words', 'preferences', 'culture', 'graduation'], date: ['approved_at', 'created_at'], most: 4, path: (r) => `/care-plans/${r.id}` },
];
const NAMES: Record<string, string> = { note: 'notes', contact: 'contacts', task: 'tasks', visit: 'visits', stay: 'hospital stays', referral: 'referrals', need: 'needs', diagnosis: 'diagnoses', medication: 'medicines', allergy: 'allergies', history: 'health history', order: 'orders', result: 'results', authorization: 'authorizations', coverage: 'coverage', plan: 'care plans', goal: 'goals', assessment: 'assessment', transcript: 'transcripts' };

const longDay = (ctx: Ctx, v: unknown): string => { if (!v) return ''; const d = v instanceof Date ? v : new Date(String(v)); if (Number.isNaN(d.getTime())) return ''; const day = /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : dayIn(ctx.agency.timezone, d); return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T12:00:00Z`)); };
const words = (v: unknown): string => (v == null || v === false || v === '' || (Array.isArray(v) && !v.length) ? '' : v === true ? 'yes' : typeof v === 'string' ? (/^[a-z]+(_[a-z]+)+$/.test(v) ? v.replaceAll('_', ' ') : v) : v instanceof Date ? v.toISOString().slice(0, 10) : JSON.stringify(v));
/** What happened at a visit, said as a person would: a source quotes these words, so no stored code stands in them. */
const VISIT: Record<string, string> = { scheduled: 'Scheduled.', confirmed: 'Confirmed.', completed: 'The visit was held.', no_show: 'The member did not come.', cancelled: 'The visit was canceled.', canceled: 'The visit was canceled.' };
const EACH = 1_500; const ALL = 40_000;

/** Everything on file about the member that this person may open, newest first within its kind. `plan` leaves that plan itself out of the earlier ones. */
export async function memberPicture(ctx: Ctx, memberId: string, o: { plan?: string | null; assessment?: { label: string; path: string | null; text: string } | null } = {}): Promise<{ entries: Entry[]; made_from: string }> {
  readAbout(memberId); const out: Entry[] = []; const push = (kind: string, label: string, path: string | null, text: string) => { if (text.trim()) out.push({ key: `R${out.length + 1}`, kind, label, path, text: text.slice(0, kind === 'assessment' || kind === 'transcript' ? 12_000 : EACH) }); };
  if (o.assessment) push('assessment', o.assessment.label, o.assessment.path, o.assessment.text);
  const { sessionWords } = await import('../visits/recordings.js');
  for (const t of await sessionWords(ctx, memberId, 3)) push('transcript', `Transcript of ${longDay(ctx, t.started_at)}`, null, t.text);
  const lists = new Map((await agencyPicklists(ctx.agency.id)).map((l) => [l.key, new Map(l.options.map((o) => [o.value, o.label]))]));
  for (const s of SOURCES) {
    const fields = new Map((getObject(s.object)?.fields ?? []).map((f) => [f.key, f])); const said = (f: string, v: unknown): unknown => { const names = lists.get(fields.get(f)?.picklist ?? ''); return names && typeof v === 'string' ? names.get(v) ?? v : names && Array.isArray(v) ? v.map((x) => names.get(String(x)) ?? x).join(', ') : v; };
    if (!ctx.can(`${s.object}.view`)) continue;
    const found = await listRecords(ctx, s.object, { filters: [{ field: 'member_id', op: 'eq', value: memberId }, ...(s.object === 'note' ? [{ field: 'status', op: 'in' as const, value: ['signed', 'amended'] }] : [])], pageSize: s.most * 3 }).catch(ifRefused({ records: [] as Row[] }));
    const when = (r: Row) => s.date.map((d) => r[d]).find(Boolean);
    const rows = (found.records as Row[]).filter((r) => !(s.object === 'care_plan' && r.id === o.plan)).sort((a, b) => new Date(String(when(b) ?? 0)).getTime() - new Date(String(when(a) ?? 0)).getTime()).slice(0, s.most);
    for (const r of rows) {
      const line = ([f, v]: readonly [string, string]) => `${f.charAt(0).toUpperCase()}${f.slice(1).replaceAll('_', ' ')}: ${v}`;
      // A task the app made carries instructions for staff and notes about how the app is set up: none of that is a fact about the member.
      const pairs = s.fields.filter((f) => !(s.object === 'task' && f === 'description' && r.source && r.source !== 'manual')).map((f) => [f, words(r._labels?.[f] ?? said(f, r[f]))] as const).filter(([, v]) => v);
      const text = s.kind === 'visit' ? [r.title, VISIT[String(r.status)], ...pairs.filter(([f]) => f !== 'title' && f !== 'status').map(line)].filter(Boolean).join('\n') : pairs.map(line).join('\n');
      const day = longDay(ctx, when(r)); push(s.kind, day ? `${s.name}${s.kind === 'task' ? '' : ' of'} ${day}` : s.name, s.path?.(r) ?? null, text);
      if (s.kind === 'task' && r.source && r.source !== 'manual') { const last = out.at(-1); if (last) last.staff = true; }
      if (s.kind === 'visit' && ['scheduled', 'confirmed'].includes(String(r.status))) { const last = out.at(-1); const at = when(r); if (last && at) last.booked = { on: /^\d{4}-\d{2}-\d{2}$/.test(String(at)) ? String(at) : dayIn(ctx.agency.timezone, new Date(at as string)), title: String(r.title ?? '') }; }
    }
  }
  // Secure messages and texts with the member, as far as this person may open the conversation.
  if (ctx.can('conversation.view')) {
    const talks = (await listRecords(ctx, 'conversation', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], pageSize: 5 }).catch(ifRefused({ records: [] as Row[] }))).records as Row[];
    const lines = talks.length ? await query<Row>(`select direction, channel, body, created_at from msg_message where agency_id = $1 and thread_id::text = any($2::text[]) and deleted_at is null and channel <> 'note' order by created_at desc limit 20`, [ctx.agency.id, talks.map((t) => t.id)]) : [];
    for (const m of lines) push('contact', `Message of ${longDay(ctx, m.created_at)}`, null, `${m.direction === 'in' ? 'From the member' : 'From staff'}, ${m.channel === 'secure' ? 'secure message' : m.channel === 'sms' ? 'text message' : m.channel}: ${m.body}`);
  }
  let size = 0; const kept = out.filter((e) => (size += e.text.length) <= ALL);
  const kinds = [...new Set(kept.map((e) => e.kind))];
  return { entries: kept, made_from: kinds.map((k) => NAMES[k] ?? k).join(', ') };
}
