// Broadcasts: one templated message to a filtered list of members, contacts or leads. The list comes
// from the record engine's filters (so the sender only reaches records their role can see), every
// person is checked against the sending rules, and the report before sending says how many will be
// skipped and why. Sending is throttled and each person's result is kept.
import { moduleOn } from '../platform-console/holdings.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { assertFilterValues, createRecord, listRecords, type ListOptions } from '../../platform/engine.js';
import { channelOf } from './channel.js';
import { notify } from './notify.js';
import { loadPerson, type PersonObject } from './people.js';
import type { Purpose } from './rules.js';
import { decide, logBlocked, missingText, renderFor, templatesFor, type TemplateRow } from './service.js';
import { loadAgency, messagingSettings } from './settings.js';

/** Who a broadcast can go to. Partners are always possible; members and prospective members only after the agency turned it on in Setup. */
export const AUDIENCES = ['contact', 'organization', 'lead', 'member'] as const;
export type Audience = (typeof AUDIENCES)[number];
/** What a list of members or leads may be chosen by. Clinical, coverage and case details are left out: a message must not depend on them, and its list must not reveal them. */
export const LIST_FIELDS: Partial<Record<Audience, string[]>> = {
  member: ['member_group', 'status', 'spoken_language', 'written_language', 'city', 'zip', 'county', 'site_id', 'care_manager_id', 'backup_care_manager_id', 'portal_enabled'],
  lead: ['member_group', 'campaign_member', 'campaign_id', 'type', 'status', 'source', 'rating', 'language', 'city', 'zip', 'county', 'owner_id', 'created_at'],
};
export interface BroadcastInput { name?: string; audience: Audience; channel: 'sms' | 'email'; templateId: string; filters?: ListOptions['filters']; match?: 'and' | 'or'; q?: string; throttlePerMinute?: number; scheduledAt?: string | null; /** The outreach campaign it counts for. */ campaignId?: string | null }
export const BROADCAST_LIMIT = 5000;

/** Refuses an audience the agency has not turned on, and a list chosen by details that a message must not depend on. */
async function checkAudience(ctx: Ctx, input: BroadcastInput): Promise<void> {
  if ((input.audience === 'member' || input.audience === 'lead') && !messagingSettings(ctx.agency).broadcastTo.includes(input.audience)) throw badRequest(`Broadcasts to ${input.audience === 'member' ? 'members' : 'leads'} are off for your agency. An administrator can turn them on under Texting and email.`);
  const allowed = LIST_FIELDS[input.audience]; if (!allowed) return; if (input.q?.trim()) throw badRequest('Select recipients with filters, not search.'); const filters = input.filters ?? [];
  // Rows ticked in a list may come from a list of a diagnosis or a plan, and nobody could tell.
  if (filters.some((f) => f.field === 'id')) throw badRequest(`${input.audience === 'member' ? 'Members' : 'Leads'} selected from a list can’t receive a broadcast, because the list may be based on health or coverage. Use the broadcast filters instead.`);
  if (filters.some((f) => !allowed.includes(f.field))) throw badRequest(`A broadcast to ${input.audience === 'member' ? 'members' : 'leads'} cannot be filtered by health, coverage or case details. Take that filter out.`);
  const groups = filters.filter((f) => f.field === 'member_group').flatMap((f) => [f.value].flat()).filter((v): v is string => typeof v === 'string');
  const byRules = groups.length ? await query<{ name: string; filters: Array<{ field: string }> | null }>(`select name, filters from o_member_group where agency_id = $1 and id = any($2::uuid[]) and kind = 'rules'`, [ctx.agency.id, groups]) : [];
  const wrong = byRules.find((g) => (g.filters ?? []).some((f) => !allowed.includes(f.field))); if (wrong) throw badRequest(`The group “${wrong.name}” is chosen by health, coverage or case details. A broadcast cannot use it.`);
}

interface Recipient { object: PersonObject; id: string; name: string }
/** The people on the list. An organization is reached through its primary contacts; `none` counts those without one. */
async function audience(ctx: Ctx, input: BroadcastInput): Promise<{ people: Recipient[]; none: number }> {
  await checkAudience(ctx, input);
  await assertFilterValues(ctx, input.audience, input.filters ?? []);
  const result = await listRecords(ctx, input.audience, { filters: input.filters ?? [], match: input.match ?? 'and', q: input.q, pageSize: BROADCAST_LIMIT + 1 });
  if (result.total > BROADCAST_LIMIT) throw badRequest(`This list has ${result.total.toLocaleString('en-US')} ${input.audience === 'organization' ? 'organizations' : 'people'}. A broadcast can reach at most ${BROADCAST_LIMIT.toLocaleString('en-US')}; add a filter to narrow it.`);
  const nameOf = (r: unknown) => String((r as Record<string, unknown>)._name ?? '');
  if (input.audience !== 'organization') { const object = input.audience; return { people: result.records.map((r) => ({ object, id: r.id, name: nameOf(r) })), none: 0 }; }
  if (!result.records.length) return { people: [], none: 0 };
  const named = new Map(result.records.map((r) => [r.id, nameOf(r)])); const contacts = await listRecords(ctx, 'contact', { filters: [{ field: 'organization_id', op: 'in', value: [...named.keys()] }, { field: 'is_primary', op: 'eq', value: true }], pageSize: BROADCAST_LIMIT + 1 });
  const reached = new Set(contacts.records.map((c) => String(c.organization_id))); return { people: contacts.records.map((c) => ({ object: 'contact', id: c.id, name: `${nameOf(c)}, ${named.get(String(c.organization_id)) ?? ''}` })), none: named.size - reached.size };
}

interface Evaluated { personId: string; name: string; address: string | null; language: string | null; outcome: 'send' | 'hold' | 'skip'; reasons: string[]; body: string; subject: string | null; sendAt: Date | null; fallback: boolean }

async function evaluateOne(agency: AgencyRow, templates: TemplateRow[], object: PersonObject, id: string, input: { channel: 'sms' | 'email'; templateId: string; total: number; at?: Date }, me: { name: string; title?: string | null } | null, excludeOutboxId?: string | null): Promise<Evaluated & { purpose: Purpose; approved: boolean; checks: unknown[]; person: Awaited<ReturnType<typeof loadPerson>>; rawBody: string; rawSubject: string | null }> {
  const person = await loadPerson(agency.id, object, id);
  if (!person) return { personId: id, name: 'Removed record', address: null, language: null, outcome: 'skip', reasons: ['This record no longer exists.'], body: '', subject: null, sendAt: null, fallback: false, purpose: 'operational', approved: false, checks: [], person: null, rawBody: '', rawSubject: null };
  const rendered = await renderFor(agency, templates, input.templateId, person, me);
  const purpose = rendered.template.purpose;
  const built = await decide(agency, { person, channel: input.channel, purpose, topic: 'notices', notice: true, bulk: true, body: rendered.body, subject: rendered.subject, fromApprovedTemplate: rendered.template.approved === true, recipients: input.total, excludeOutboxId, ...(input.at ? { at: input.at } : {}) });
  const reasons = [...built.decision.reasons, ...(built.connectionReason ? [built.connectionReason] : []), ...(rendered.missing.length ? [missingText(rendered.missing)] : [])];
  const skip = built.decision.outcome === 'block' || Boolean(built.connectionReason) || rendered.missing.length > 0;
  return {
    personId: id, name: person.name, address: built.address, language: rendered.template.language ?? null, outcome: skip ? 'skip' : built.decision.outcome === 'hold' ? 'hold' : 'send', reasons,
    body: built.outside?.body ?? rendered.body, subject: built.outside?.subject ?? rendered.subject, sendAt: built.decision.sendAt, fallback: rendered.usedFallback, purpose, approved: rendered.template.approved === true, checks: built.decision.checks, person, rawBody: rendered.body, rawSubject: rendered.subject,
  };
}

const maskAddress = (address: string | null) => (!address ? null : address.includes('@') ? address.replace(/^(.).*(@.*)$/, '$1•••$2') : address.replace(/^(\+1\d{3})\d{4}(\d{3})$/, '$1••••$2'));

/** The report before sending: who would get it, who would be skipped and why, and what a few people would read. */
export async function previewBroadcast(ctx: Ctx, input: BroadcastInput) {
  if (!ctx.can('broadcast.create')) throw forbidden('Your role cannot send broadcasts.');
  const templates = await templatesFor(ctx.agency.id, ctx.user.id);
  const template = templates.find((t) => t.id === input.templateId);
  if (!template) throw badRequest('Choose a template.');
  if (template.purpose !== 'operational') throw badRequest('Only operational notices can be sent to a list. This template is for one person at a time.');
  if (template.channel !== 'any' && template.channel !== input.channel) throw badRequest(`This template is for ${template.channel === 'sms' ? 'text messages' : template.channel === 'email' ? 'email' : 'secure messages'}. Choose another template or channel.`);
  const { people, none } = await audience(ctx, input);
  const reasons = new Map<string, number>();
  const sample: Array<Omit<Evaluated, 'address' | 'sendAt'> & { address: string | null; sendAt: Date | null }> = [];
  let send = 0; let hold = 0; let skip = 0; let fallback = 0;
  for (const p of people) {
    const e = await evaluateOne(ctx.agency, templates, p.object, p.id, { channel: input.channel, templateId: input.templateId, total: Math.max(2, people.length), ...(input.scheduledAt ? { at: new Date(input.scheduledAt) } : {}) }, { name: ctx.user.name, title: ctx.membership.title });
    if (e.outcome === 'send') send += 1; else if (e.outcome === 'hold') hold += 1; else skip += 1;
    if (e.fallback) fallback += 1;
    // Each person once, under the reason the table shows.
    if (e.outcome !== 'send' && e.reasons[0]) reasons.set(e.reasons[0], (reasons.get(e.reasons[0]) ?? 0) + 1);
    if (sample.length < 25 || (e.outcome === 'skip' && sample.filter((s) => s.outcome === 'skip').length < 10)) sample.push({ personId: e.personId, name: p.name || e.name, address: maskAddress(e.address), language: e.language, outcome: e.outcome, reasons: e.reasons, body: e.body, subject: e.subject, sendAt: e.sendAt, fallback: e.fallback });
  }
  const link = await channelOf(ctx.agency.id, input.channel);
  return {
    total: people.length, noContact: none, send, hold, skip, languageFallback: fallback, connected: link.connected, simulated: link.mode === 'simulator',
    reasons: [...reasons.entries()].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count), sample, template: { id: template.id, name: template.name, approved: template.approved === true },
  };
}

export async function startBroadcast(ctx: Ctx, input: BroadcastInput) {
  const report = await previewBroadcast(ctx, input);
  if (!report.total) throw badRequest(report.noContact ? 'None of these organizations has a primary contact. Mark one of its contacts as the primary contact first.' : 'No one matches these filters.');
  if (!report.send && !report.hold) throw badRequest('Everyone on this list would be skipped. Open the report to see why.');
  const at = now();
  const scheduled = input.scheduledAt ? new Date(input.scheduledAt) : null;
  if (scheduled && (Number.isNaN(scheduled.getTime()) || scheduled <= at)) throw badRequest('Choose a time in the future.');
  const { people } = await audience(ctx, input);
  const record = await createRecord(ctx, 'broadcast', {
    name: input.name?.trim() || `${report.template.name}, ${new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'medium' }).format(at)}`, status: scheduled ? 'scheduled' : 'sending', audience: input.audience, channel: input.channel,
    template_id: input.templateId, filters: { filters: input.filters ?? [], q: input.q ?? '' }, filter_match: input.match ?? 'and', throttle_per_minute: Math.min(600, Math.max(1, input.throttlePerMinute ?? 30)), scheduled_at: scheduled?.toISOString() ?? null, campaign_id: input.campaignId ?? null,
  });
  await query(`update o_broadcast set total_count = $2, sent_count = 0, skipped_count = 0, failed_count = 0, started_at = $3 where id = $1`, [record.id, people.length, scheduled ? null : at]);
  for (let i = 0; i < people.length; i += 500) {
    const chunk = people.slice(i, i + 500);
    await query(`insert into msg_broadcast_recipient (agency_id, broadcast_id, person_object, person_id, name) select $1, $2, x.object, x.id, x.name from unnest($3::text[], $4::uuid[], $5::text[]) as x(object, id, name) on conflict do nothing`,
      [ctx.agency.id, record.id, chunk.map((p) => p.object), chunk.map((p) => p.id), chunk.map((p) => p.name)]);
  }
  return { id: record.id, total: people.length, status: scheduled ? 'scheduled' : 'sending' };
}

export async function cancelBroadcast(ctx: Ctx, id: string): Promise<{ stopped: number }> {
  if (!ctx.can('broadcast.edit')) throw forbidden('Your role cannot stop broadcasts.');
  const [b] = await query<{ status: string }>(`select status from o_broadcast where id = $1 and agency_id = $2 and deleted_at is null`, [id, ctx.agency.id]);
  if (!b) throw notFound('Broadcast');
  if (b.status === 'sent' || b.status === 'cancelled') throw badRequest('This broadcast has already finished.');
  const at = now();
  const stopped = await query(`update msg_broadcast_recipient set status = 'skipped', reasons = $2 where broadcast_id = $1 and status = 'pending' returning id`, [id, JSON.stringify(['The broadcast was stopped before this message was sent.'])]);
  await query(`update outbox_message set status = 'cancelled' where agency_id = $1 and status = 'queued' and meta->>'broadcast_id' = $2`, [ctx.agency.id, id]);
  const held = await query(`update msg_broadcast_recipient set status = 'skipped', reasons = $2, send_at = null where broadcast_id = $1 and status = 'queued' returning id`, [id, JSON.stringify(['The broadcast was stopped before this message was sent.'])]);
  await query(`update o_broadcast set status = 'cancelled', finished_at = $2, updated_at = $2 where id = $1`, [id, at]);
  await recount(id);
  return { stopped: stopped.length + held.length };
}

/** The numbers of a broadcast, from its recipients. A message that waits for its hour is not sent yet: it counts once it has left. */
export async function recount(broadcastId: string): Promise<void> {
  await query(
    `update o_broadcast b set delivered_count = s.delivered, sent_count = s.sent, simulated_count = s.simulated, skipped_count = s.skipped, failed_count = s.failed
       from (select count(*) filter (where status in ('sent','delivered') and exists (select 1 from outbox_message x where x.id = outbox_id and x.meta ->> 'simulated' = 'true'))::int as simulated, count(*) filter (where status in ('sent','delivered'))::int as sent, count(*) filter (where status = 'delivered')::int as delivered, count(*) filter (where status = 'skipped')::int as skipped, count(*) filter (where status = 'failed')::int as failed from msg_broadcast_recipient where broadcast_id = $1) s where b.id = $1`, [broadcastId]);
}

const UNCOUNTED = `b.status in ('sending', 'sent', 'cancelled') and (b.simulated_count is null or b.sent_count > (select count(*) from msg_broadcast_recipient r where r.broadcast_id = b.id and r.status in ('sent', 'delivered')))`;
/** At the start of the server: the numbers of a broadcast that was sent before they were counted from its recipients, before a simulated text was told apart from a real one, or while waiting messages counted as sent. */
export async function countBroadcasts(): Promise<void> {
  for (const a of await query<{ id: string }>(`select distinct agency_id as id from o_broadcast b where b.deleted_at is null and ${UNCOUNTED}`)) await inAgency(a.id, async () => {
    for (const b of await query<{ id: string }>(`select b.id from o_broadcast b where b.agency_id = $1 and b.deleted_at is null and ${UNCOUNTED}`, [a.id])) await recount(b.id);
  });
}

/** Called by the background loop. Sends the next few messages of every running broadcast, at each broadcast's own pace. */
export async function tickBroadcasts(tickSeconds: number): Promise<number> {
  const at = now();
  await query(`update o_broadcast set status = 'sending', started_at = $1 where status = 'scheduled' and scheduled_at <= $1 and deleted_at is null and ${moduleOn('agency_id', 'messaging')}`, [at]);
  const running = await query<{ id: string; agency_id: string; audience: Audience; channel: 'sms' | 'email'; template_id: string; throttle_per_minute: number | null; total_count: number | null; created_by: string | null; name: string }>(
    `select id, agency_id, audience, channel, template_id, throttle_per_minute, total_count, created_by, name from o_broadcast where status = 'sending' and deleted_at is null and ${moduleOn('agency_id', 'messaging')} limit 20`);
  let queued = 0;
  for (const b of running) await inAgency(b.agency_id, async () => {
    const agency = await loadAgency(b.agency_id);
    if (!agency) return;
    const budget = Math.max(1, Math.ceil((Number(b.throttle_per_minute ?? 30) * tickSeconds) / 60));
    const pending = await query<{ id: string; person_id: string; person_object: PersonObject }>(`select id, person_id, person_object from msg_broadcast_recipient where broadcast_id = $1 and status = 'pending' order by name nulls last, id limit ${budget}`, [b.id]);
    const templates = await templatesFor(b.agency_id, null);
    const [creator] = b.created_by ? await query<{ name: string; title: string | null }>(`select u.name, m.title from "user" u join staff_account m on m.user_id = u.id and m.agency_id = $1 where u.id = $2`, [b.agency_id, b.created_by]) : [];
    for (const r of pending) {
      let e: Awaited<ReturnType<typeof evaluateOne>>;
      try { e = await evaluateOne(agency, templates, r.person_object, r.person_id, { channel: b.channel, templateId: b.template_id, total: Math.max(2, Number(b.total_count ?? 2)) }, creator ?? null); }
      catch (error) { await query(`update msg_broadcast_recipient set status = 'skipped', reasons = $2 where id = $1`, [r.id, JSON.stringify([error instanceof Error ? error.message : 'Could not prepare this message.'])]); continue; }
      if (e.outcome === 'skip') {
        await query(`update msg_broadcast_recipient set status = 'skipped', reasons = $2, address = $3, language = $4 where id = $1`, [r.id, JSON.stringify(e.reasons), e.address, e.language]);
        await logBlocked({ agencyId: b.agency_id, channel: b.channel, address: e.address, person: e.person, broadcastId: b.id, purpose: e.purpose, outcome: 'blocked', reasons: e.reasons, checks: e.checks, userId: b.created_by });
        continue;
      }
      const [outbox] = await query<{ id: string }>(
        `insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, related_object, related_id, member_id, user_id, kind, meta, scheduled_at, next_attempt_at, created_by, created_at)
         values ($1,$2,$3,$3,$4,$5,'queued','broadcast',$6,$7,$8,'broadcast',$9,$10,$10,$8,$11) returning id`,
        [b.agency_id, b.channel, e.address, e.subject, e.body, b.id, e.person?.memberId ?? null, b.created_by,
          JSON.stringify({ broadcast_id: b.id, recipient_id: r.id, person_object: r.person_object, person_id: r.person_id, purpose: e.purpose, template_id: b.template_id, recipients: Number(b.total_count ?? 2), staff_body: e.rawBody, staff_subject: e.rawSubject, from_template: e.approved, recheck: true }), e.sendAt, at]);
      await query(`update msg_broadcast_recipient set status = 'queued', address = $2, language = $3, body = $4, outbox_id = $5, send_at = $6, reasons = $7 where id = $1`, [r.id, e.address, e.language, e.body, outbox!.id, e.sendAt, JSON.stringify(e.outcome === 'hold' ? e.reasons : [])]);
      queued += 1;
    }
    await recount(b.id);
    const left = await query<{ pending: number; queued: number }>(`select count(*) filter (where status = 'pending')::int as pending, count(*) filter (where status = 'queued')::int as queued from msg_broadcast_recipient where broadcast_id = $1`, [b.id]);
    if (!left[0]?.pending && !left[0]?.queued) {
      await query(`update o_broadcast set status = 'sent', finished_at = $2, updated_at = $2 where id = $1`, [b.id, at]);
      await notify(b.agency_id, b.created_by, { event: 'broadcast.finished', kind: 'broadcast', title: `Broadcast finished: ${b.name}`, link: `/messages/broadcasts?b=${b.id}` });
    }
  });
  return queued;
}
