// What a template needs beside its words: the message as it would arrive (with a made-up person), a test to oneself, the checks of its wording, the places that use it, and the day from which new wording counts.
// Precedent: "Send test" and "Where is this used" of the template pages of email and texting products.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, notFound, needs } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord, normalizePhone } from '../../platform/engine.js';
import { queueOutbox } from '../scheduling/tables.js';
import { emailHtml, withHeader, withNotice } from './email-html.js';
import { mergeData, type Person } from './people.js';
import { pushConfigured, sendPush } from './notify.js';
import { composeOutside, detectDetails, langOf, pickVariant, type Purpose, renderTemplate, smsSegments } from './rules.js';
import { publicApiUrl } from './service.js';
import { loadAgency, messagingSettings, userSetting } from './settings.js';
import { lengthProblem, longestText } from './wording.js';

// ---------- Places that use a template ----------

export interface TemplateUse { kind: string; name: string; to: string | null }
/** Setup that names a template by its ID. `$2` is the ID. */
const PLACES: Array<{ kind: string; to: (id: string) => string | null; sql: string }> = [
  { kind: 'Automation rule', to: () => '/setup/automation', sql: `select id::text, name from auto_rule where agency_id = $1 and deleted_at is null and position($2 in body::text) > 0` },
  { kind: 'Approval', to: () => '/setup/approvals', sql: `select id::text, name from approval_process where agency_id = $1 and position($2 in body::text) > 0` },
  { kind: 'Workflow', to: () => '/setup/workflows', sql: `select distinct d.id::text, d.name from wf_definition d join wf_definition_version v on v.definition_id = d.id where d.agency_id = $1 and d.status <> 'archived' and v.version >= coalesce(d.published_version, 0) and position($2 in v.body::text) > 0` },
  { kind: 'Broadcast', to: () => '/messages/broadcasts', sql: `select id::text, name from o_broadcast where agency_id = $1 and deleted_at is null and status in ('draft', 'scheduled', 'sending') and template_id::text = $2` },
  { kind: 'Team inbox', to: () => '/setup/messaging', sql: `select id::text, name from o_message_queue where agency_id = $1 and deleted_at is null and after_hours_template_id::text = $2` },
  { kind: 'Appointment type', to: () => '/setup/calendar', sql: `select id::text, name from o_appointment_type t where agency_id = $1 and deleted_at is null and position($2 in to_jsonb(t)::text) > 0` },
  { kind: 'Packet', to: (id) => `/documents/templates/${id}`, sql: `select id::text, name from o_document_template t where agency_id = $1 and deleted_at is null and id::text <> $2 and position($2 in to_jsonb(t)::text) > 0` },
  { kind: 'Agency settings', to: () => '/setup/messaging', sql: `select id::text, 'Settings of the agency' as name from agency where id = $1 and position($2 in settings::text) > 0` },
];
export async function templateUses(agencyId: string, id: string): Promise<TemplateUse[]> {
  const found = await Promise.all(PLACES.map(async (p) => (await query<{ id: string; name: string }>(`${p.sql} order by 2 limit 50`, [agencyId, id])).map((r) => ({ kind: p.kind, name: r.name, to: p.to(r.id) }))));
  return found.flat();
}

/** Setup that names a form, by its ID or by its key in quotes. `$2` is the ID, `$3` the key. */
const FORM_PLACES: Array<{ kind: string; to: (id: string) => string; sql: string }> = [
  { kind: 'Packet', to: () => '/setup/forms?tab=packets', sql: `select id::text, name from o_form_packet t where agency_id = $1 and deleted_at is null and status = 'active' and position($2 in items::text) > 0` },
  { kind: 'Automation rule', to: () => '/setup/automation', sql: `select id::text, name from auto_rule where agency_id = $1 and deleted_at is null and (position($2 in body::text) > 0 or position('"' || $3 || '"' in body::text) > 0)` },
  { kind: 'Workflow', to: () => '/setup/workflows', sql: `select distinct d.id::text, d.name from wf_definition d join wf_definition_version v on v.definition_id = d.id where d.agency_id = $1 and d.status <> 'archived' and v.version >= coalesce(d.published_version, 0) and (position($2 in v.body::text) > 0 or position('"' || $3 || '"' in v.body::text) > 0)` },
  { kind: 'Appointment type', to: () => '/setup/calendar', sql: `select id::text, name from o_appointment_type t where agency_id = $1 and deleted_at is null and position($2 in to_jsonb(t)::text) > 0` },
  { kind: 'Program', to: (id) => `/programs/${id}`, sql: `select id::text, name from o_program t where agency_id = $1 and deleted_at is null and position($2 in to_jsonb(t)::text) > 0` },
];
defineAction({
  name: 'list_form_uses', title: 'Where a form is used', effect: 'read', permission: ['form_definition.view'], input: z.object({ form_id: z.uuid().describe('The form or note template.') }),
  description: 'Lists the packets, rules, workflows, appointment types and programs that use a form or note template.',
  run: async (ctx, i) => {
    const form = await getRecord(ctx, 'form_definition', i.form_id);
    const found = await Promise.all(FORM_PLACES.map(async (p) => (await query<{ id: string; name: string }>(`${p.sql} and $3::text is not null order by 2 limit 50`, [ctx.agency.id, i.form_id, String(form.key)])).map((r): TemplateUse => ({ kind: p.kind, name: r.name, to: p.to(r.id) }))));
    return { uses: found.flat() };
  },
});

// ---------- Checks of the wording ----------

export interface WordingCheck { key: 'agency' | 'opt_out' | 'tier' | 'length'; label: string; ok: boolean; why: string | null }
const WAY_OUT = /\bopt[- ]?out\b|\bunsubscribe\b|\bstop (?:getting|receiving)\b|\bno recibir\b|\bdarse de baja\b/i;
/** What a text or email has to hold, asked of the words as they would leave. A failed check refuses the approval, so such a template never goes out (CUST-151). */
export function wordingChecks(t: { channel: string; language: string | null }, words: { subject: string | null; body: string; purpose: Purpose }, agency: AgencyRow): WordingCheck[] {
  const s = messagingSettings(agency); const lang = langOf(t.language); const texts = ['sms', 'any'].includes(t.channel); const out: WordingCheck[] = [];
  if (!texts && t.channel !== 'email') return out;
  const fixed = words.purpose === 'secure_prompt' || words.purpose === 'sensitive';
  const leaves = composeOutside(texts ? 'sms' : 'email', words.purpose, words.body, { agencyName: s.displayName, link: s.secureLink, lang, subject: words.subject });
  out.push({ key: 'agency', label: 'Names the agency', ok: leaves.body.includes(s.displayName), why: null });
  if (texts) {
    const misled = !fixed && WAY_OUT.test(words.body) && !/\bSTOP\b/.test(words.body);
    out.push({ key: 'opt_out', label: 'Says how to stop texts', ok: !misled && /\bSTOP\b/.test(leaves.body), why: misled ? 'The words name another way to stop than replying STOP. Take that sentence out: the right one is added to every text.' : null });
  }
  const details = fixed ? [] : detectDetails(`${words.subject ?? ''}\n${words.body}`);
  out.push({ key: 'tier', label: 'Fits its purpose', ok: !details.length, why: details.length ? `The words seem to hold ${details.join(' and ')}. Say that something waits, and let the person read it after signing in.` : null });
  if (t.channel === 'sms') { const long = lengthProblem(longestText(words.body, words.purpose, { name: s.displayName, phone: s.helpPhone, link: s.secureLink }, lang).length, s.maxSmsLength); out.push({ key: 'length', label: 'Short enough', ok: !long, why: long }); }
  return out;
}
/** The first check that refuses an approval, as a sentence. */
export const wordingRefusal = (...args: Parameters<typeof wordingChecks>): string | null => { const bad = wordingChecks(...args).find((c) => !c.ok); return bad ? bad.why ?? `Check failed: ${bad.label.toLowerCase()}.` : null; };

// ---------- The message as it would arrive ----------

/** Nobody: the name says so, and there is no number or address to send to. */
const SAMPLE: Person = { object: 'member', id: '00000000-0000-4000-8000-000000000000', kind: 'member', name: 'ZZTEST Rosa Sample', firstName: 'Rosa', lastName: 'Sample', preferredName: 'Rosa', phone: null, email: null, language: null, okText: true, okEmail: true, quietStart: null, quietEnd: null, timeZone: null, appAccess: true, memberId: null, memberName: null, safetyHold: false, deceased: false, helper: undefined } as Person;
/** A made-up appointment three days from now. */
const sampleAppointment = (agency: AgencyRow, lang: 'en' | 'es', me: string) => { const at = new Date(now().getTime() + 3 * 86_400_000); const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { timeZone: agency.timezone, ...o }).format(at); return { date: f({ weekday: 'long', month: 'long', day: 'numeric' }), time: lang === 'es' ? '10:00 a. m.' : '10:00 AM', staff: me, location: '100 Example Street' }; };

/** A notice carries its subject as a title, a letter from a person to another does not. The same as in sender.ts, so that the preview and the test look like the email. */
const titled = (usedFor: unknown, purpose: Purpose) => Boolean(usedFor) || purpose === 'secure_prompt' || purpose === 'sensitive';

export interface Shown { subject: string | null; body: string; html: string | null; segments: number | null; characters: number | null }
export async function sampleOf(ctx: Ctx, templateId: string, draft: boolean): Promise<{ shown: Shown; name: string; channel: string; language: string; /** An email before its head is added, which the last door does itself. */ leaves?: { body: string; title: string | null } }> {
  const t = await getRecord(ctx, 'message_template', templateId); const agency = (await loadAgency(ctx.agency.id)) ?? ctx.agency; const s = messagingSettings(agency); const lang = langOf(t.language as string | null);
  const [waiting] = draft ? await query<{ subject: string | null; body: string; purpose: Purpose }>(`select subject, body, purpose from msg_template_version where agency_id = $1 and template_id = $2 and state = 'waiting' order by number desc limit 1`, [ctx.agency.id, t.id]) : [];
  const words = waiting ?? { subject: (t.subject as string | null) ?? null, body: String(t.body), purpose: (t.purpose ?? 'operational') as Purpose }; const link = s.secureLink ?? `${publicApiUrl()}/my`;
  const data = { ...mergeData(SAMPLE, { agency: { name: s.displayName, phone: s.helpPhone }, me: { name: ctx.user.name, title: ctx.membership.title }, link }), appointment: sampleAppointment(agency, lang, ctx.user.name), date: { today: new Intl.DateTimeFormat(lang === 'es' ? 'es-US' : 'en-US', { timeZone: agency.timezone, dateStyle: 'long' }).format(now()) } } as Parameters<typeof renderTemplate>[1];
  Object.assign((data as Record<string, Record<string, unknown>>).link!, { appointment: `${publicApiUrl()}/appointment/sample`, video: `${publicApiUrl()}/visit/sample` });
  const body = renderTemplate(words.body, data).text; const subject = words.subject ? renderTemplate(words.subject, data).text : null; const channel = String(t.channel);
  const about = { name: String(t.name), channel, language: String(t.language ?? 'english') };
  if (channel === 'push') return { ...about, shown: { subject, body, html: null, segments: null, characters: null } };
  if (channel !== 'email' && channel !== 'sms' && channel !== 'any') return { ...about, shown: { subject, body, html: null, segments: null, characters: null } };
  if (channel === 'email') { const out = composeOutside('email', words.purpose, body, { agencyName: s.displayName, link, lang, subject, notice: s.emailNotice }); const title = titled(t.used_for, words.purpose) ? out.subject : null; return { ...about, leaves: { body: out.body, title }, shown: { subject: out.subject, body: withHeader(agency, out.body), html: emailHtml(agency, withNotice(agency, out.body), publicApiUrl(), { title }), segments: null, characters: null } }; }
  const out = composeOutside('sms', words.purpose, body, { agencyName: s.displayName, link, lang }); return { ...about, shown: { subject: null, body: out.body, html: null, segments: smsSegments(out.body).segments, characters: out.body.length } };
}

/** The tester's own work phone and sign-in email. A test never goes to anybody else. */
async function ownReach(ctx: Ctx): Promise<{ email: string; phone: string | null }> {
  const [row] = await query<{ email: string; phone: string | null }>(`select u.email, p.work_phone as phone from "user" u left join o_staff_profile p on p.agency_id = $1 and p.user_id = u.id and p.deleted_at is null where u.id = $2 limit 1`, [ctx.agency.id, ctx.user.id]);
  if (!row) throw notFound('Your account'); return { email: row.email, phone: row.phone ? normalizePhone(row.phone) : null };
}

const template_id = z.uuid().describe('The message template.'); const draft = z.boolean().default(false).describe('Show the wording that waits for approval, not the one in use.');
defineAction({
  name: 'preview_message_template', title: 'Preview a message template', effect: 'read', permission: ['message_template.view'], input: z.object({ template_id, draft }),
  description: 'Shows a message template exactly as it would arrive, filled in for a made-up person, with the agency’s head and foot, the way to stop texts, and the checks of its wording.',
  run: async (ctx, i) => {
    const { shown, channel } = await sampleOf(ctx, i.template_id, i.draft); const t = await getRecord(ctx, 'message_template', i.template_id); const agency = (await loadAgency(ctx.agency.id)) ?? ctx.agency; const me = await ownReach(ctx);
    const [waiting] = await query<{ subject: string | null; body: string; purpose: Purpose }>(`select subject, body, purpose from msg_template_version where agency_id = $1 and template_id = $2 and state = 'waiting' order by number desc limit 1`, [ctx.agency.id, t.id]);
    const checks = wordingChecks({ channel, language: t.language as string | null }, waiting ?? { subject: (t.subject as string | null) ?? null, body: String(t.body), purpose: (t.purpose ?? 'operational') as Purpose }, agency);
    return { shown, checks, uses: await templateUses(ctx.agency.id, String(t.variant_of_id ?? t.id)), test_to: channel === 'email' ? me.email : channel === 'sms' || channel === 'any' ? me.phone : null };
  },
});
defineAction({
  name: 'send_template_test', title: 'Send yourself a test', effect: 'final', permission: ['message_template.edit'], input: z.object({ template_id, draft }),
  description: 'Sends one message template, filled in for a made-up person, to the person’s own email address, work phone or browsers, to see how it arrives. It never goes to anybody else.',
  run: async (ctx, i) => {
    const { shown, name, channel, language, leaves } = await sampleOf(ctx, i.template_id, i.draft); const at = now(); const say = (to: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'message_template', recordId: i.template_id, recordLabel: name, summary: `Sent a test to ${to}`, ip: ctx.ip });
    const [{ n }] = await query<{ n: number }>(`select count(*)::int as n from outbox_message where agency_id = $1 and user_id = $2 and kind = 'template_test' and created_at > $3`, [ctx.agency.id, ctx.user.id, new Date(at.getTime() - 3_600_000)]) as [{ n: number }];
    if (n >= 20) throw badRequest('You sent 20 tests in the last hour. Wait before you send another.');
    if (channel === 'push') {
      const { push_subscriptions: mine } = await userSetting(ctx.agency.id, ctx.user.id); if (!pushConfigured()) throw badRequest('Browser notifications are not set up for this site yet.'); if (!mine.length) throw needs('Turn on browser notifications for yourself first: open your settings, and then Notifications.', { to: '/settings/notifications', label: 'Open Notifications' });
      const went = (await Promise.all(mine.map((s) => sendPush(s.endpoint)))).filter(Boolean).length; if (!went) throw badRequest('No browser of yours could be reached.'); await say('their own browsers'); return { sent_to: count(went, 'browser') };
    }
    const me = await ownReach(ctx);
    if (channel === 'email') { await queueOutbox({ agencyId: ctx.agency.id, channel: 'email', to: me.email, subject: `Test: ${shown.subject ?? name}`, body: leaves?.body ?? shown.body, userId: ctx.user.id, kind: 'template_test', meta: { staff: true, test: true, title: leaves?.title ?? null }, at }); await say('their own email address'); return { sent_to: me.email }; }
    if (channel === 'sms' || channel === 'any') {
      if (!me.phone) throw needs('Add a work phone to your staff profile first.', { to: '/settings/profile', label: 'Open my profile' }, 'phone');
      await queueOutbox({ agencyId: ctx.agency.id, channel: 'sms', to: me.phone, body: shown.body, language: langOf(language), userId: ctx.user.id, kind: 'template_test', meta: { staff: true, test: true }, at }); await say('their own phone'); return { sent_to: me.phone };
    }
    throw badRequest('This kind of message stays in the member website. Use the preview.');
  },
});

// ---------- Notifications in the browser ----------

/** Which words a browser notice takes: by the kind of the newest notification. */
export const PUSH_USE: Record<string, string> = { message: 'push_message', chat: 'push_message', mention: 'push_message', approval: 'push_approval', task: 'push_task', reminder: 'push_calendar', arrival: 'push_calendar', calendar: 'push_calendar' };
export const USUAL_PUSH = { title: 'SupportSync', body: 'You have a new notification.' };
/** The words of a browser notice: the agency's approved template for that kind, then its template for every kind, then the product's. The push itself stays empty, so nothing passes through a browser vendor's servers; the browser asks for the words here (messaging-sw.js). */
export async function pushWords(agencyId: string, userId: string): Promise<{ title: string; body: string }> {
  const [newest] = await query<{ kind: string }>(`select kind from notification where agency_id = $1 and user_id = $2 and read_at is null order by created_at desc limit 1`, [agencyId, userId]); const agency = await loadAgency(agencyId); const own = agency?.branding?.appName || 'SupportSync';
  const rows = await query<{ id: string; language: string | null; variant_of_id: string | null; active: boolean | null; approved: boolean; subject: string | null; body: string; used_for: string | null }>(
    `select id, language, variant_of_id, active, approved, subject, body, used_for from o_message_template where agency_id = $1 and channel = 'push' and approved = true and coalesce(active, true) and deleted_at is null`, [agencyId]);
  const wanted = [PUSH_USE[newest?.kind ?? ''], 'push_any'].filter(Boolean); const root = wanted.map((u) => rows.find((r) => r.used_for === u && !r.variant_of_id)).find(Boolean); if (!root || !agency) return { title: own, body: 'You have a new notification.' };
  const t = pickVariant(rows, root.id, 'english').template ?? root; const data = mergeData(null, { agency: { name: messagingSettings(agency).displayName, phone: null } });
  return { title: renderTemplate(t.subject || own, data).text, body: renderTemplate(t.body, data).text };
}

// ---------- Wording that counts from a day ----------

/** Puts approved wording in use on its day. Runs with the housekeeping of the messages. */
export async function startDueWording(): Promise<void> {
  const due = await query<{ id: string; agency_id: string; timezone: string; starts_on: string }>(`select v.id, v.agency_id, a.timezone, to_char(v.starts_on, 'YYYY-MM-DD') as starts_on from msg_template_version v join agency a on a.id = v.agency_id where v.state = 'scheduled' and v.starts_on <= $1::date + 1`, [now().toISOString()]);
  const { putInUse } = await import('./template-versions.js');
  for (const v of due) if (v.starts_on <= dayIn(v.timezone)) await inAgency(v.agency_id, async () => { const { systemCtx } = await import('../workflow/store.js'); await putInUse(await systemCtx(v.agency_id), v.id); });
}
