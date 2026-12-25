// Every wording a message template has had: who wrote it, who approved it, who translated it. New wording of an approved template waits beside the approved one, which stays in use until a
// person decides, so that reminders and rules never stop because somebody corrected a word. Nothing here is changed afterwards: a version is approved, returned, replaced or retired.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { usDay } from '../../lib/words.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import type { HookContext, RecordRow } from '../../platform/types.js';
import { APPOINTMENT_WORDS, USE_KEY, type AppointmentUse } from '../scheduling/member-words.js';
import { notify } from './notify.js';
import { langOf, type Purpose, moneyIn } from './rules.js';
import { messagingSettings } from './settings.js';
import { wordingRefusal } from './template-tools.js';
import { lengthProblem, longestText, offersIn } from './wording.js';

export type VersionState = 'waiting' | 'scheduled' | 'approved' | 'returned' | 'replaced' | 'retired';
export interface VersionRow {
  id: string; template_id: string; number: number; state: VersionState; subject: string | null; body: string; purpose: Purpose; written_by: string | null; written_by_name: string | null; written_at: string;
  decided_by: string | null; decided_by_name: string | null; decided_at: string | null; note: string | null; translator_name: string | null; translator_qualification: string | null; counsel_name: string | null; offers_checked: string[]; longest: number | null; /** The first day of wording approved for later. */ starts_on: string | null;
}
type Sql = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;
/** Wording that leaves by text or email, and every translation, needs a named person's approval. A saved reply inside the secure inbox does not. */
export const needsApproval = (t: Record<string, unknown>): boolean => Boolean(t.variant_of_id) || (['sms', 'email', 'any', 'push'].includes(String(t.channel)));

const COLUMNS = `v.*, to_char(v.starts_on, 'YYYY-MM-DD') as starts_on, w.name as written_by_name, d.name as decided_by_name`;
const FROM = `msg_template_version v left join "user" w on w.id = v.written_by left join "user" d on d.id = v.decided_by`;
export const versionsOf = (agencyId: string, templateId: string) => query<VersionRow>(`select ${COLUMNS} from ${FROM} where v.agency_id = $1 and v.template_id = $2 order by v.number desc`, [agencyId, templateId]);

/** Templates from before versions were kept: the approved wording becomes the first version, so that it is not lost when it is replaced. */
async function keepCurrent(q: Sql, agencyId: string, t: RecordRow): Promise<void> {
  await q(`insert into msg_template_version (agency_id, template_id, number, state, subject, body, purpose, written_by, written_at, decided_by, decided_at)
    select $1,$2,1,'approved',$3,$4,$5,$6,$7,$8,$7 where not exists (select 1 from msg_template_version where template_id = $2)`, [agencyId, t.id, t.subject ?? null, t.body, t.purpose ?? 'operational', t.created_by ?? null, t.updated_at, t.approved_by ?? null]);
}
async function propose(q: Sql, agencyId: string, templateId: string, words: { subject: string | null; body: string; purpose: string }, by: string | null): Promise<void> {
  await q(`update msg_template_version set state = 'replaced', decided_at = $2 where template_id = $1 and state = 'waiting'`, [templateId, now()]);
  await q(`insert into msg_template_version (agency_id, template_id, number, state, subject, body, purpose, written_by, written_at) select $1,$2,coalesce(max(number), 0) + 1,'waiting',$3,$4,$5,$6,$7 from msg_template_version where template_id = $2`, [agencyId, templateId, words.subject, words.body, words.purpose, by, now()]);
}

/** Before a save: new wording of an approved template is taken out of the save and waits as its next version. A setup step of the software withdraws the approval instead, because nobody is there to decide. */
export async function holdNewWording(ctx: HookContext, next: Record<string, unknown>, existing: RecordRow | null): Promise<void> {
  if (!existing || existing.approved !== true || next.approved === true) return;
  const value = (k: 'subject' | 'body' | 'purpose') => (next[k] === undefined ? existing[k] ?? null : next[k] || null);
  if ((['subject', 'body', 'purpose'] as const).every((k) => value(k) === (existing[k] ?? null))) return;
  if (ctx.system) { next.approved = false; next.approved_by = null; return; }
  await keepCurrent(ctx.query, ctx.agencyId, existing); await propose(ctx.query, ctx.agencyId, existing.id, { subject: value('subject') as string | null, body: String(value('body') ?? ''), purpose: String(value('purpose') ?? 'operational') }, ctx.userId || null);
  for (const k of ['subject', 'body', 'purpose']) delete next[k];
}
/** After a save: wording that nobody approved yet waits for a decision too. */
export async function noteWording(ctx: HookContext, saved: RecordRow, existing: RecordRow | null): Promise<void> {
  if (saved.approved === true || !needsApproval(saved)) return;
  const same = existing && existing.approved !== true && saved.body === existing.body && (saved.subject ?? null) === (existing.subject ?? null) && saved.purpose === existing.purpose; if (same) return;
  await propose(ctx.query, ctx.agencyId, saved.id, { subject: (saved.subject as string | null) ?? null, body: String(saved.body), purpose: String(saved.purpose ?? 'operational') }, ctx.userId || null);
}

const MAY = ['setup.customize', 'compliance.manage'];
export const mayApprove = (ctx: Ctx): boolean => MAY.some((p) => ctx.can(p));
const others = (agencyId: string, not: string) => query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and m.user_id <> $2 and held_permissions(m.agency_id, m.user_id) && $3::text[] order by m.created_at limit 20`, [agencyId, not, MAY]);

export interface Decision { template_id: string; decision: 'approve' | 'return' | 'withdraw'; note?: string | null; offers_checked?: boolean; translator_name?: string | null; translator_qualification?: string | null; counsel_name?: string | null; /** The first day of the new wording; empty for now. */ starts_on?: string | null }
/** Approved wording becomes the wording in use; what was in use before stays in the history. */
export async function putInUse(ctx: Ctx, versionId: string): Promise<void> {
  const [v] = await query<VersionRow>(`select * from msg_template_version where id = $1 and agency_id = $2 and state in ('waiting', 'scheduled')`, [versionId, ctx.agency.id]); if (!v) return;
  await query(`update msg_template_version set state = 'replaced' where template_id = $1 and state in ('approved', 'scheduled') and id <> $2`, [v.template_id, v.id]);
  await query(`update msg_template_version set state = 'approved' where id = $1`, [v.id]);
  await updateRecord(ctx, 'message_template', v.template_id, { subject: v.subject, body: v.body, purpose: v.purpose, approved: true, approved_by: v.decided_by }, { system: true, reason: v.note ?? undefined });
}
export async function decideTemplate(ctx: Ctx, i: Decision): Promise<{ ok: true }> {
  if (!mayApprove(ctx)) throw forbidden('Only an administrator or the privacy officer may approve message templates.');
  const t = await getRecord(ctx, 'message_template', i.template_id, { system: true }); if (!t) throw notFound('Template');
  const [waiting] = await query<VersionRow>(`select ${COLUMNS} from ${FROM} where v.template_id = $1 and v.state = 'waiting' order by v.number desc limit 1`, [t.id]); const at = now(); const note = i.note?.trim() || null;
  const log = (summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'message_template', recordId: t.id, recordLabel: String(t.name), summary, reason: note, ip: ctx.ip });
  if (i.decision === 'withdraw') {
    if (t.approved !== true) throw conflict('This template is not approved.'); await keepCurrent(query, ctx.agency.id, t);
    await query(`update msg_template_version set state = 'retired', note = coalesce($2, note) where template_id = $1 and state in ('approved', 'scheduled')`, [t.id, note]);
    await query(`update o_message_template set approved = false, approved_by = null, updated_at = $2 where id = $1`, [t.id, at]); await log('Withdrew approval of the template'); return { ok: true };
  }
  if (i.decision === 'return') {
    if (!waiting) throw conflict('No wording is pending approval.'); if (!note) throw fieldError('note', 'Comments on what to change are required.');
    await query(`update msg_template_version set state = 'returned', decided_by = $2, decided_at = $3, note = $4 where id = $1`, [waiting.id, ctx.user.id, at, note]); await log('Returned the wording of a template');
    if (waiting.written_by && waiting.written_by !== ctx.user.id) await notify(ctx.agency.id, waiting.written_by, { event: 'template.decided', title: `Your wording for “${t.name}” was returned`, body: note, link: `/messages/templates?t=${t.id}`, kind: 'message' });
    return { ok: true };
  }
  const words = waiting ?? { subject: (t.subject as string | null) ?? null, body: String(t.body), purpose: t.purpose as Purpose, written_by: (t.updated_by ?? t.created_by) as string | null };
  if (!waiting && t.approved === true) throw conflict('This wording is already approved.');
  // Two people wherever there are two. An agency with one administrator is not locked out of its own reminders; the history shows that one person did both.
  if (words.written_by === ctx.user.id && (await others(ctx.agency.id, ctx.user.id)).length) throw badRequest('Another person must approve wording that you wrote.');
  const settings = messagingSettings(ctx.agency); const language = String(t.language ?? 'english'); const lang = langOf(language);
  const offers = offersIn(`${words.subject ?? ''}\n${words.body}`); if (offers.length && !i.offers_checked) throw fieldError('offers_checked', `This offers something of value (“${offers.join('”, “')}”). Check it against the rules on gifts to Medi-Cal members first.`);
  const money = String(t.used_for ?? '').startsWith('appointment') ? moneyIn(`${words.subject ?? ''}\n${words.body}`) : null; if (money) throw fieldError('body', `Messages about appointments may not be about bills or payments (“${money}”). Take it out.`);
  const translator = i.translator_name?.trim() || null; const qualification = i.translator_qualification?.trim() || null;
  if (language !== 'english') { if (!translator) throw fieldError('translator_name', 'Translator is required.'); if (!qualification) throw fieldError('translator_qualification', 'Qualification is required.'); }
  const counsel = i.counsel_name?.trim() || null; if (t.used_for === 'text_warning' && !counsel) throw fieldError('counsel_name', 'Counsel reviewer is required.');
  const longest = ['sms', 'any'].includes(String(t.channel)) ? longestText(words.body, words.purpose, { name: settings.displayName, phone: settings.helpPhone, link: settings.secureLink }, lang).length : null;
  const long = longest !== null && t.channel === 'sms' ? lengthProblem(longest, settings.maxSmsLength) : null; if (long) throw fieldError('body', long);
  const refused = wordingRefusal({ channel: String(t.channel), language }, { subject: words.subject, body: words.body, purpose: words.purpose as Purpose }, ctx.agency); if (refused) throw fieldError('body', refused);
  const later = i.starts_on && i.starts_on > agencyToday(ctx) ? i.starts_on : null;
  if (!waiting) await propose(query, ctx.agency.id, t.id, { subject: words.subject, body: words.body, purpose: words.purpose }, words.written_by);
  const [set] = await query<{ id: string }>(`update msg_template_version set decided_by = $2, decided_at = $3, note = $4, translator_name = $5, translator_qualification = $6, counsel_name = $7, offers_checked = $8, longest = $9, starts_on = $10 where template_id = $1 and state = 'waiting' returning id`, [t.id, ctx.user.id, at, note, translator, qualification, counsel, JSON.stringify(offers), longest, later ?? agencyToday(ctx)]);
  if (later) { await query(`update msg_template_version set state = 'replaced' where template_id = $1 and state = 'scheduled'`, [t.id]); await query(`update msg_template_version set state = 'scheduled' where id = $1`, [set!.id]); await log(`Approved the wording of the template from ${usDay(later)}`); }
  else { await putInUse(ctx, set!.id); await log('Approved the wording of the template'); }
  if (words.written_by && words.written_by !== ctx.user.id) await notify(ctx.agency.id, words.written_by, { event: 'template.decided', title: `Your wording for “${t.name}” was approved`, link: `/messages/templates?t=${t.id}`, kind: 'message' });
  return { ok: true };
}

/** Tells the people who may approve that wording waits, once for each version and a few minutes after it was written, because the writer often corrects it once more. */
export async function askApprovals(): Promise<void> {
  const waiting = await query<{ id: string; agency_id: string; template_id: string; written_by: string | null; name: string }>(
    `update msg_template_version v set told_at = $1 from o_message_template t where t.id = v.template_id and v.state = 'waiting' and v.told_at is null and v.written_at < $2 and t.deleted_at is null and coalesce(t.active, true) and coalesce(t.scope, 'team') = 'team' returning v.id, v.agency_id, v.template_id, v.written_by, t.name`, [now(), new Date(now().getTime() - 5 * 60_000)]);
  for (const v of waiting) if (v.written_by) for (const p of await others(v.agency_id, v.written_by)) await notify(v.agency_id, p.user_id, { event: 'template.waiting', title: `Wording awaiting approval: ${v.name}`, link: `/messages/templates?t=${v.template_id}`, kind: 'approval' });
}

const template_id = z.uuid().describe('The message template.');
defineAction({
  name: 'list_template_versions', title: 'Message template history', effect: 'read', permission: ['message_template.view'], description: 'Lists every wording of a message template with its author, translator and approval, and what an approver should check.', input: z.object({ template_id }),
  run: async (ctx, i) => {
    const t = await getRecord(ctx, 'message_template', i.template_id); const versions = await versionsOf(ctx.agency.id, t.id); const words = versions.find((v) => v.state === 'waiting') ?? { subject: t.subject as string | null, body: String(t.body), purpose: t.purpose as Purpose, written_by: null };
    const settings = messagingSettings(ctx.agency); const s = longestText(words.body, words.purpose, { name: settings.displayName, phone: settings.helpPhone, link: settings.secureLink }, langOf(t.language as string | null));
    return { versions, offers: offersIn(`${words.subject ?? ''}\n${words.body}`), longest: t.channel === 'sms' || t.channel === 'any' ? { ...s, limit: settings.maxSmsLength } : null, may_approve: mayApprove(ctx), written_by_me: words.written_by === ctx.user.id && (await others(ctx.agency.id, ctx.user.id)).length > 0 };
  },
});
/** The template and its languages count as one, as on the page Message templates: approved when none of its languages still waits, was returned or was never approved. Wording for appointments has a list of its own. */
export async function templateCounts(ctx: Ctx): Promise<{ templates: number; approved: number }> {
  const [r] = await query<{ templates: number; approved: number }>(`with last as (select distinct on (template_id) template_id, state from msg_template_version where agency_id = $1 order by template_id, number desc),
      words as (select t.id, coalesce(t.variant_of_id, t.id) as root, t.active is not false and (l.state = 'waiting' or not coalesce(t.approved, false) and (l.state = 'returned' or t.variant_of_id is not null or t.channel in ('sms', 'email', 'any', 'push'))) as open
        from o_message_template t left join last l on l.template_id = t.id where t.agency_id = $1 and t.deleted_at is null)
    select count(*)::int as templates, count(*) filter (where r.active is not false and not exists (select 1 from words w where w.root = r.id and w.open))::int as approved
      from o_message_template r where r.agency_id = $1 and r.deleted_at is null and r.variant_of_id is null and r.used_for is null and (coalesce(r.scope, 'team') <> 'personal' or $2 in (r.owner_id, r.created_by))`, [ctx.agency.id, ctx.user.id]); return r!;
}
defineAction({
  name: 'get_template_overview', title: 'Message templates and pending approvals', effect: 'read', permission: ['message_template.view'], description: 'Which message templates have wording that waits for approval or was returned, and the words SupportSync uses for appointment messages without a template of the agency.', input: z.object({}),
  run: async (ctx) => {
    const last = await query<{ template_id: string; state: VersionState; written_by_name: string | null; written_at: string; note: string | null }>(`select distinct on (v.template_id) v.template_id, v.state, w.name as written_by_name, v.written_at, v.note from msg_template_version v left join "user" w on w.id = v.written_by where v.agency_id = $1 order by v.template_id, v.number desc`, [ctx.agency.id]);
    return { last: last.filter((v) => v.state === 'waiting' || v.state === 'returned'), may_approve: mayApprove(ctx), standard: Object.entries(APPOINTMENT_WORDS).map(([use, words]) => ({ used_for: USE_KEY[use as AppointmentUse], ...words })) };
  },
});
defineAction({
  name: 'decide_message_template', title: 'Approve a message template', effect: 'final', permission: ['message_template.view'], description: 'Approves the waiting wording of a message template, returns it with a reason, or withdraws an approval. Needs an administrator or the privacy officer, and not the person who wrote it.',
  input: z.object({
    template_id, decision: z.enum(['approve', 'return', 'withdraw']).describe('approve, return to the writer, or withdraw the approval.'), note: z.string().max(1000).nullable().optional().describe('What has to change, or why.'),
    offers_checked: z.boolean().optional().describe('The approver checked wording that offers something of value against the rules on gifts to Medi-Cal members.'), translator_name: z.string().max(160).nullable().optional().describe('Name of the person who translated it. Needed for every language other than English.'),
    translator_qualification: z.string().max(200).nullable().optional().describe('Their qualification, for example ATA certified.'), counsel_name: z.string().max(160).nullable().optional().describe('The lawyer who approved the words. Needed for the warning about unencrypted texts.'),
    starts_on: z.iso.date().nullable().optional().describe('The first day of the new wording (YYYY-MM-DD). Until then the earlier wording stays in use. Leave empty for now.'),
  }),
  run: (ctx, i) => decideTemplate(ctx, i),
});
