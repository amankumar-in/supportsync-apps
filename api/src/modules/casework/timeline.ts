// The member's story in one list: every create, change, signature and decision on the member and on every
// record linked to them (referrals, eligibility checks, coverage, episodes, outreach, visits, notes, forms,
// care plans, tasks, authorizations, documents, consents, outgoing referrals, transitions, charges and claims),
// plus messages sent to them. Built from the audit trail, so it is complete and never edited. Each entry is
// shown only if the viewer may see that kind of record; restricted notes need the sensitive-information right.
import { hiddenTasks } from '../tasks/plain-view.js';
import { withWords } from '../../platform/audit-words.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { agencyObjects, restrictedSql } from '../../platform/engine.js';
import { changeLines, lineWords, type ChangeLine } from '../../platform/readable.js';
import { getObject } from '../../platform/registry.js';

const LINKED = ['referral', 'eligibility_check', 'coverage', 'episode', 'outreach_attempt', 'calendar_event', 'note', 'form_response', 'care_plan', 'task', 'authorization', 'document', 'consent', 'disclosure',
  'referral_out', 'transition_event', 'service_line', 'claim', 'signature_request', 'diagnosis', 'medication', 'allergy', 'waitlist_entry', 'member_contact', 'review_item', 'work_item', 'plan_form', 'resource_share',
  // Each keeps its own circle of readers: the same row filter as its list, so a person without the right sees nothing of it (MEMB-213).
  'grievance', 'clinical_order', 'med_order'];

export interface TimelineFilters { before?: string | null; limit?: number; objects?: string[]; episodeId?: string | null; from?: string | null; to?: string | null; staff?: string | null; q?: string | null }

export interface TimelineEntry { id: string; at: string; object: string; objectLabel: string; recordId: string; recordLabel: string | null; action: string; summary: string | null; reason: string | null; userName: string | null; source: string | null }

export async function memberTimeline(ctx: Ctx, memberId: string, options: TimelineFilters = {}): Promise<{ entries: TimelineEntry[]; more: boolean }> {
  if (!ctx.can('member.view')) throw forbidden();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 300);
  const wanted = (options.objects?.length ? options.objects : ['member', ...LINKED]).filter((o) => o === 'member' || LINKED.includes(o));
  const allowed = wanted.filter((o) => getObject(o) && ctx.can(`${o}.view`));
  const parts: string[] = [];
  const params: unknown[] = [ctx.agency.id, memberId];
  const sql = { p: (value: unknown) => `$${params.push(value)}` };
  // One case only: the records that belong to it.
  const inCase = options.episodeId ? (params.push(options.episodeId), params.length) : null;
  for (const object of allowed) {
    if (inCase && object !== 'episode' && !getObject(object)!.fields.some((f) => f.key === 'episode_id')) continue;
    if (object === 'member') { if (inCase) continue; parts.push(`select a.*, 'member' as obj from audit_log a where a.agency_id = $1 and a.object = 'member' and a.record_id = $2::text`); continue; }
    // What the list of that kind of record would keep back is kept out here too, without a gap or a count that tells (MEMB-215).
    const hidden = restrictedSql(ctx, getObject(object)!, sql);
    parts.push(`select a.*, '${object}' as obj from audit_log a join o_${object} t on t.id::text = a.record_id where a.agency_id = $1 and a.object = '${object}' and t.member_id = $2::uuid and t.agency_id = $1${hidden ? ` and (${hidden})` : ''}${inCase ? ` and t.${object === 'episode' ? 'id' : 'episode_id'} = $${inCase}::uuid` : ''}`);
  }
  if (!parts.length) return { entries: [], more: false };
  // A try that was refused happened to nobody: it stands in the audit log of the privacy officer only.
  let where = `action not in ('view', 'refused')`;
  if (options.before) { params.push(options.before); where += ` and at < $${params.length}::timestamptz`; }
  // Days are the agency's days.
  if (options.from) { params.push(options.from); where += ` and agency_day($1, at) >= $${params.length}::date`; }
  if (options.to) { params.push(options.to); where += ` and agency_day($1, at) <= $${params.length}::date`; }
  if (options.staff) { params.push(options.staff); where += ` and user_name = $${params.length}`; }
  if (options.q?.trim()) { params.push(`%${options.q.trim().replace(/[\\%_]/g, '\\$&')}%`); where += ` and concat_ws(' ', record_label, summary, reason, user_name) ilike $${params.length}`; }
  params.push(limit + 1);
  const rows = await query<{ id: string; at: Date; obj: string; record_id: string; record_label: string | null; action: string; summary: string | null; reason: string | null; user_name: string | null; user_agent: string | null; changes: Record<string, { from: unknown; to: unknown }> | null }>(
    `select id, at, obj, record_id, record_label, action, summary, reason, user_name, user_agent, changes from (${parts.join(' union all ')}) t where ${where} order by at desc, id desc limit $${params.length}`, params);
  // Messages sent to the member (texts and emails), without their content.
  // Messages have no case, staff name or words to search here, so those filters leave them out.
  const narrowed = Boolean(inCase || options.staff || options.q?.trim() || options.from || options.to);
  const messages = ctx.can('conversation.view') && !narrowed ? await query<{ id: string; at: Date; channel: string; kind: string | null; status: string }>(
    `select id, coalesce(sent_at, created_at) as at, channel, kind, status from outbox_message where agency_id = $1 and member_id = $2 ${options.before ? 'and coalesce(sent_at, created_at) < $3::timestamptz' : ''} order by 2 desc limit 50`,
    options.before ? [ctx.agency.id, memberId, options.before] : [ctx.agency.id, memberId]) : [];
  const types = new Map((await agencyObjects(ctx.agency.id)).map((o) => [o.key, o]));
  const top = await withWords(ctx.agency.id, rows.slice(0, limit)); const lines = await changeLines(ctx, top.map((r) => ({ object: r.obj, record_id: r.record_id, changes: r.summary || r.action !== 'update' ? null : r.changes })));
  // A task whose words this person does not read is named here as it is on the list, and is not found by those words.
  const hidden = await hiddenTasks(ctx, top.filter((r) => r.obj === 'task').map((r) => r.record_id));
  for (const r of top) if (r.obj === 'task' && hidden.has(r.record_id)) { r.record_label = hidden.get(r.record_id)!; r.summary = r.summary && null; r.reason = null; }
  const shown = options.q?.trim() ? top.filter((r) => !(r.obj === 'task' && hidden.has(r.record_id))) : top;
  const entries: TimelineEntry[] = shown.map((r, i) => ({
    id: String(r.id), at: new Date(r.at).toISOString(), object: r.obj, objectLabel: getObject(r.obj)?.label ?? r.obj, recordId: r.record_id, recordLabel: r.record_label, action: r.action, summary: r.summary ?? describe(types.get(r.obj)?.label ?? r.obj, r.action, lines[top.indexOf(r)]!), reason: r.reason, userName: r.user_name, source: sourceOf(r.user_agent),
  }));
  for (const m of messages) {
    entries.push({ id: `msg-${m.id}`, source: 'Message', at: new Date(m.at).toISOString(), object: 'message', objectLabel: m.channel === 'sms' ? 'Text message' : m.channel === 'email' ? 'Email' : 'Message', recordId: m.id, recordLabel: null, action: m.status, summary: `${m.channel === 'sms' ? 'Text' : m.channel === 'email' ? 'Email' : 'Message'} ${m.status === 'sent' || m.status === 'delivered' ? 'sent' : m.status}${m.kind ? ` (${m.kind.replace(/_/g, ' ')})` : ''}`, reason: null, userName: null });
  }
  entries.sort((a, b) => b.at.localeCompare(a.at));
  const oldestAudit = rows.length > limit ? entries.filter((e) => e.object !== 'message').at(-1)?.at : null;
  return { entries: oldestAudit ? entries.filter((e) => e.at >= oldestAudit) : entries, more: rows.length > limit };
}

/** Where an entry came from (MEMB-214). */
const sourceOf = (agent: string | null): string => (agent === 'member website' ? 'Member app' : agent === 'SupportSync import' ? 'Import' : agent === 'calendar-sync' ? 'Connected calendar'
  : agent && ['automation', 'system', 'server start', 'seed', 'eligibility-job'].includes(agent) ? 'Automatic step' : 'Staff entry');

/** "Note created", or the changed fields in words. */
function describe(label: string, action: string, lines: ChangeLine[]): string {
  if (action === 'create') return `${label} created`;
  if (action === 'delete') return `${label} deleted`;
  if (action === 'restore') return `${label} restored`;
  const said = lines.filter((l) => l.field !== 'body'); return said.length ? lineWords(said) : `${label} ${action === 'update' ? 'changed' : action}`;
}
