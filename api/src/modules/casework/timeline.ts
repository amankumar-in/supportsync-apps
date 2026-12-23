// The member's story in one list: every create, change, signature and decision on the member and on every
// record linked to them (referrals, eligibility checks, coverage, episodes, outreach, visits, notes, forms,
// care plans, tasks, authorizations, documents, consents, outgoing referrals, transitions, charges and claims),
// plus messages sent to them. Built from the audit trail, so it is complete and never edited. Each entry is
// shown only if the viewer may see that kind of record; restricted notes need the sensitive-information right.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { agencyObjects, type ResolvedObject } from '../../platform/engine.js';
import { changesFor } from '../../platform/fields.js';
import { getObject } from '../../platform/registry.js';

const LINKED = ['referral', 'eligibility_check', 'coverage', 'episode', 'outreach_attempt', 'calendar_event', 'note', 'form_response', 'care_plan', 'task', 'authorization', 'document', 'consent', 'disclosure',
  'referral_out', 'transition_event', 'service_line', 'claim', 'signature_request', 'diagnosis', 'medication', 'allergy', 'waitlist_entry', 'member_contact', 'review_item', 'work_item'];

export interface TimelineEntry { id: string; at: string; object: string; objectLabel: string; recordId: string; recordLabel: string | null; action: string; summary: string | null; reason: string | null; userName: string | null }

export async function memberTimeline(ctx: Ctx, memberId: string, options: { before?: string | null; limit?: number; objects?: string[] } = {}): Promise<{ entries: TimelineEntry[]; more: boolean }> {
  if (!ctx.can('member.view')) throw forbidden();
  const limit = Math.min(Math.max(options.limit ?? 100, 1), 300);
  const wanted = (options.objects?.length ? options.objects : ['member', ...LINKED]).filter((o) => o === 'member' || LINKED.includes(o));
  const allowed = wanted.filter((o) => getObject(o) && ctx.can(`${o}.view`));
  const parts: string[] = [];
  const params: unknown[] = [ctx.agency.id, memberId]; if (allowed.includes('note') && !ctx.can('phi.sensitive')) params.push(ctx.user.id);
  for (const object of allowed) {
    if (object === 'member') { parts.push(`select a.*, 'member' as obj from audit_log a where a.agency_id = $1 and a.object = 'member' and a.record_id = $2::text`); continue; }
    const restricted = object === 'note' && !ctx.can('phi.sensitive') ? ` and (coalesce(r.sensitive, false) = false or r.created_by = $3)` : '';
    parts.push(`select a.*, '${object}' as obj from audit_log a join o_${object} r on r.id::text = a.record_id where a.agency_id = $1 and a.object = '${object}' and r.member_id = $2::uuid and r.agency_id = $1${restricted}`);
  }
  if (!parts.length) return { entries: [], more: false };
  let where = `action <> 'view'`;
  if (options.before) { params.push(options.before); where += ` and at < $${params.length}::timestamptz`; }
  params.push(limit + 1);
  const rows = await query<{ id: string; at: Date; obj: string; record_id: string; record_label: string | null; action: string; summary: string | null; reason: string | null; user_name: string | null; changes: Record<string, { from: unknown; to: unknown }> | null }>(
    `select id, at, obj, record_id, record_label, action, summary, reason, user_name, changes from (${parts.join(' union all ')}) t where ${where} order by at desc, id desc limit $${params.length}`, params);
  // Messages sent to the member (texts and emails), without their content.
  const messages = ctx.can('conversation.view') ? await query<{ id: string; at: Date; channel: string; kind: string | null; status: string }>(
    `select id, coalesce(sent_at, created_at) as at, channel, kind, status from outbox_message where agency_id = $1 and member_id = $2 ${options.before ? 'and coalesce(sent_at, created_at) < $3::timestamptz' : ''} order by 2 desc limit 50`,
    options.before ? [ctx.agency.id, memberId, options.before] : [ctx.agency.id, memberId]) : [];
  const types = new Map((await agencyObjects(ctx.agency.id)).map((o) => [o.key, o]));
  const entries: TimelineEntry[] = rows.slice(0, limit).map((r) => ({
    id: String(r.id), at: new Date(r.at).toISOString(), object: r.obj, objectLabel: getObject(r.obj)?.label ?? r.obj, recordId: r.record_id, recordLabel: r.record_label, action: r.action, summary: r.summary ?? describe(types.get(r.obj), r.obj, r.action, changesFor(ctx, types.get(r.obj), r.changes) as typeof r.changes), reason: r.reason, userName: r.user_name,
  }));
  for (const m of messages) {
    entries.push({ id: `msg-${m.id}`, at: new Date(m.at).toISOString(), object: 'message', objectLabel: m.channel === 'sms' ? 'Text message' : m.channel === 'email' ? 'Email' : 'Message', recordId: m.id, recordLabel: null, action: m.status, summary: `${m.channel === 'sms' ? 'Text' : m.channel === 'email' ? 'Email' : 'Message'} ${m.status === 'sent' || m.status === 'delivered' ? 'sent' : m.status}${m.kind ? ` (${m.kind.replace(/_/g, ' ')})` : ''}`, reason: null, userName: null });
  }
  entries.sort((a, b) => b.at.localeCompare(a.at));
  const oldestAudit = rows.length > limit ? entries.filter((e) => e.object !== 'message').at(-1)?.at : null;
  return { entries: oldestAudit ? entries.filter((e) => e.at >= oldestAudit) : entries, more: rows.length > limit };
}

const shown = (v: unknown) => {
  if (v === null || v === undefined || v === '') return 'empty';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  if (Array.isArray(v)) return v.length ? `${v.length} item${v.length === 1 ? '' : 's'}` : 'empty';
  if (typeof v === 'object') return 'updated';
  const text = String(v);
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-/.test(text)) return 'set';
  if (/^\d{4}-\d{2}-\d{2}T/.test(text)) return text.slice(0, 10);
  return text.replace(/_/g, ' ').slice(0, 60);
};

/** "Created", or the changed fields in words: "Stage: referral → outreach; Care manager: set". */
function describe(def: ResolvedObject | undefined, object: string, action: string, changes: Record<string, { from: unknown; to: unknown }> | null): string {
  if (action === 'create') return `${def?.label ?? object} created`;
  if (action === 'delete') return `${def?.label ?? object} deleted`;
  if (action === 'restore') return `${def?.label ?? object} restored`;
  const keys = Object.keys(changes ?? {}).filter((k) => !['updated_at', 'updated_by', 'autosaved_at', 'draft_version', 'position', 'content_hash', 'body'].includes(k));
  if (!keys.length) return `${def?.label ?? object} ${action}`;
  const label = (k: string) => def?.fieldMap.get(k)?.label ?? k.replace(/_id$/, '').replace(/_/g, ' ');
  const parts = keys.slice(0, 3).map((k) => `${label(k)}: ${shown(changes![k]!.from)} → ${shown(changes![k]!.to)}`);
  return parts.join('; ') + (keys.length > 3 ? ` and ${keys.length - 3} more` : '');
}
