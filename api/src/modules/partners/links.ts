// The secure link of a referral: how it is made and taken back, what the receiving organization sees through it, and what it answers. The page shows this one referral, only while the member's consent, the agreement
// (or counsel's written answer) and the link are good, and every opening is kept. Precedent: Unite Us (a receiver without an account opens, accepts, declines or sends back a referral).
import { button, mailIn, small } from '../messaging/mail.js';
import { z } from 'zod';
import { env } from '../../env.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { agencyToday, dayIn } from '../../lib/agency-date.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, fieldError, HttpError, notFound } from '../../lib/errors.js';
import { phoneText, usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord, picklistOptions } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { createTask, notify, sysUpdate, todayOf, said, type Said } from '../clinical/common.js';
import { canDiscloseMany } from '../clinical/consents.js';
import { toDay, type DisclosureCategory, type ShareDecision } from '../clinical/rules.js';
import { part2Statement } from '../compliance/disclosures.js';
import { memberReach } from '../members/contact-use.js';
import { queueOutbox } from '../scheduling/tables.js';
import { systemCtxFor } from '../workflow/store.js';
import { hashOf, newToken, type LinkRow, type Session } from './access.js';
import { electronicProblem, routesOf } from './agreements.js';
import { referralSettings } from './settings.js';

type Decision = Pick<ShareDecision, 'allowed' | 'consent_id'> & { category: string };
/** What a secure link rests on: an agreement, or, where counsel said so in writing, a consent of the member for everything shared (EXCH-199). */
export async function linkBasis(ctx: Ctx, organizationId: string | null, decisions: Decision[]): Promise<{ basis: 'agreement' | 'consent' } | { problem: string }> {
  const problem = await electronicProblem(ctx, organizationId, agencyToday(ctx)); if (!problem) return { basis: 'agreement' };
  if (!organizationId || referralSettings(ctx.agency.settings).without_agreement.answer !== 'allowed') return { problem };
  return decisions.length && decisions.every((d) => d.allowed && d.consent_id) ? { basis: 'consent' } : { problem: 'No agreement with this organization is on file, and the member’s consent does not name all of this information. Add the agreement, or refer by phone or in person.' };
}
const kindsOf = (r: RecordRow) => ((r.shared_kinds ?? []) as DisclosureCategory[]);
const checkOf = (ctx: Ctx, r: RecordRow) => canDiscloseMany(ctx, { memberId: String(r.member_id), categories: kindsOf(r), recipientName: (r.organization_name as string | null) ?? null, recipientOrganizationId: (r.organization_id as string | null) ?? null, purpose: 'care_coordination' });

/** Makes the link and sends it to the confirmed address. Earlier links of the referral stop working. The email names the agency and says nothing about the member. */
export async function issueLink(ctx: Ctx, r: RecordRow, basis: LinkRow['basis']): Promise<{ to: string; expires_at: string }> {
  const route = (await routesOf(ctx.agency.id, String(r.organization_id))).find((x) => x.id === r.route_id && x.kind === 'secure_link'); if (!route) throw badRequest('The address of the secure link is no longer a confirmed route. Confirm an address with the organization first.');
  const at = now(); const days = referralSettings(ctx.agency.settings).link_days; const until = new Date(at.getTime() + days * 86_400_000); const token = newToken();
  await query(`update partner_link set revoked_at = $3, revoked_by = $4 where agency_id = $1 and referral_out_id = $2 and revoked_at is null`, [ctx.agency.id, r.id, at, ctx.user.name]);
  await query(`insert into partner_link (agency_id, referral_out_id, organization_id, route_id, to_address, basis, token_hash, expires_at, created_by, created_at) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, [ctx.agency.id, r.id, r.organization_id, route.id, route.value.trim(), basis, hashOf(token), until, ctx.user.name, at]);
  await queueOutbox({ agencyId: ctx.agency.id, channel: 'email', to: route.value.trim(), kind: 'partner_link', at, subject: `A referral from ${ctx.agency.name}`,
    body: mailIn('en', `A referral from ${ctx.agency.name}`, `${ctx.agency.name} sent your organization a referral.`, { kind: 'facts', facts: [{ label: 'Referral', value: String(r.number) }, { label: 'Open until', value: usDay(dayIn(ctx.agency.timezone, until)) }] }, button('View referral', `${env.WEB_ORIGINS[0] ?? ''}/referral/${token}`, true),
      small('To keep the referral private, we’ll email a code to this address when you open it.'), ctx.agency.phone ? small(`Questions? Please call ${ctx.agency.name} at ${phoneText(ctx.agency.phone)}.`) : null) });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'referral_out', recordId: r.id, recordLabel: String(r.number), summary: 'Secure link sent to the receiving organization', ip: ctx.ip });
  return { to: route.value.trim(), expires_at: until.toISOString() };
}

const referral = { referral_id: z.uuid().describe('The outgoing referral.') };
defineAction({
  name: 'get_partner_links', title: 'Get the secure link of a referral', effect: 'read', permission: ['referral_out.view'], description: 'Where the secure link of an outgoing referral was sent, until when it works, and who opened it.', input: z.object(referral),
  run: async (ctx, i) => {
    await getRecord(ctx, 'referral_out', i.referral_id); const at = now();
    const links = await query<{ id: string; to_address: string; basis: string; expires_at: Date; created_by: string; created_at: Date; revoked_at: Date | null; revoked_by: string | null }>(`select id, to_address, basis, expires_at, created_by, created_at, revoked_at, revoked_by from partner_link where agency_id = $1 and referral_out_id = $2 order by created_at desc`, [ctx.agency.id, i.referral_id]);
    const openings = await query<{ id: string; by_name: string; by_email: string; opened_at: Date; shown: boolean }>(`select id, by_name, by_email, opened_at, shown from partner_opening where agency_id = $1 and referral_out_id = $2 order by opened_at desc limit 200`, [ctx.agency.id, i.referral_id]);
    return { links: links.map((l) => ({ ...l, state: l.revoked_at ? 'revoked' : l.expires_at <= at ? 'expired' : 'open' })), openings };
  },
});
defineAction({
  name: 'send_partner_link', title: 'Send a new secure link', effect: 'final', permission: ['referral_out.edit'], description: 'Sends the receiving organization a new secure link to an outgoing referral, after the consent and agreement checks. The earlier link stops working.', input: z.object(referral),
  run: async (ctx, i) => {
    const r = await getRecord(ctx, 'referral_out', i.referral_id); if (!r.sent_on || r.route !== 'secure_link') throw badRequest('This referral was not sent by secure link.'); if (r.closed_on) throw badRequest('This referral is closed.');
    const check = await checkOf(ctx, r); const no = check.decisions.filter((d) => !d.allowed); if (no.length) throw badRequest(`The member’s consent no longer covers this information. ${no.map((d) => d.reason).join(' ')}`);
    const on = await linkBasis(ctx, r.organization_id as string | null, check.decisions as Decision[]); if ('problem' in on) throw badRequest(on.problem); return issueLink(ctx, r, on.basis);
  },
});
defineAction({
  name: 'revoke_partner_link', title: 'Revoke a secure link', effect: 'change', permission: ['referral_out.edit'], description: 'Ends the receiving organization’s access to an outgoing referral at once. A new link can be sent later.', input: z.object(referral),
  run: async (ctx, i) => {
    const r = await getRecord(ctx, 'referral_out', i.referral_id); const done = await query(`update partner_link set revoked_at = $3, revoked_by = $4 where agency_id = $1 and referral_out_id = $2 and revoked_at is null returning id`, [ctx.agency.id, r.id, now(), ctx.user.name]); if (!done.length) throw badRequest('This referral has no open link.');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'referral_out', recordId: r.id, recordLabel: String(r.number), summary: 'Secure link revoked', ip: ctx.ip }); return { ok: true };
  },
});

// ----- The receiving organization's side -----

const partnerName = async (agencyId: string, organizationId: string) => (await query<{ name: string }>(`select name from o_organization where agency_id = $1 and id = $2`, [agencyId, organizationId]))[0]?.name ?? 'Receiving organization';
interface History { status: string; on: string; by_name: string; source?: string; outcome?: string | null; note?: string | null }
const NO = () => new HttpError(404, 'not_found', 'This referral is not available. Call the agency.');

/** The one referral this session may see. Read with its tags open, because the receiver has opened nothing; what leaves this function is only what the checks below allow. */
async function referralOf(ctx: Ctx, s: Session, id: string): Promise<{ r: RecordRow; link: LinkRow }> {
  if (s.link && s.link.referral_out_id !== id) throw NO();
  const [link] = await query<LinkRow>(`select * from partner_link where agency_id = $1 and referral_out_id = $2 and organization_id = $3 order by created_at desc limit 1`, [ctx.agency.id, id, s.organization_id]); if (!link || link.revoked_at) throw NO();
  const r = await getRecord(ctx, 'referral_out', id, { system: true }).catch(() => { throw NO(); });
  if (r.organization_id !== s.organization_id || !r.sent_on) throw NO();
  // A restricted referral is open only as long as its own link; a partner user reaches any other of theirs until staff revoke it.
  if (((r.sensitive_tags ?? []) as string[]).length && new Date(link.expires_at) <= now()) throw NO(); return { r, link };
}
async function mayShow(ctx: Ctx, r: RecordRow): Promise<{ ok: boolean; decisions: Decision[] }> {
  if (!kindsOf(r).length) return { ok: false, decisions: [] }; const check = await checkOf(ctx, r); if (!check.allowed) return { ok: false, decisions: [] };
  const decisions = check.decisions as Decision[]; return { ok: !('problem' in (await linkBasis(ctx, r.organization_id as string | null, decisions))), decisions };
}

const steps = async (ctx: Ctx) => { const list = (await picklistOptions(ctx.agency.id, 'referral_out_status')).filter((o) => o.active !== false); const has = (v: string) => list.find((o) => o.value === v)?.value; return { list, accepted: has('accepted') ?? list.find((o) => !o.closed && o.value !== 'draft')!.value, declined: has('declined') ?? 'declined', back: has('needs_action') ?? list.find((o) => !o.closed && o.value !== 'draft')!.value }; };
type Can = 'accept' | 'decline' | 'forward' | 'outcome';
async function stateOf(ctx: Ctx, r: RecordRow): Promise<{ state: 'new' | 'accepted' | 'declined' | 'returned' | 'closed'; can: Can[] }> {
  if (r.closed_on) return { state: 'closed', can: [] }; if (r.forwarded) return { state: 'returned', can: [] }; const s = await steps(ctx); const history = (r.status_history ?? []) as History[];
  if (r.status === s.declined) return { state: 'declined', can: [] }; if (r.status === s.accepted || history.some((h) => h.status === s.accepted)) return { state: 'accepted', can: ['outcome', 'forward'] };
  return { state: 'new', can: ['accept', 'decline', 'forward'] };
}

const label = async (ctx: Ctx, list: string, value: unknown) => (value ? (await picklistOptions(ctx.agency.id, list)).find((o) => o.value === value)?.label ?? null : null);
/** One referral as the receiving organization sees it. Every call is an opening and is kept. */
export async function showReferral(agency: AgencyRow, s: Session, id: string, ip: string) {
  const ctx = systemCtxFor(agency);
  return openTags('partner', async () => {
    const { r } = await referralOf(ctx, s, id); const closed = Boolean(r.closed_on); const may = closed ? { ok: false, decisions: [] } : await mayShow(ctx, r); const who = `${s.name}, ${await partnerName(agency.id, s.organization_id)}`;
    await query(`insert into partner_opening (agency_id, referral_out_id, session_id, by_name, by_email, opened_at, shown) values ($1, $2, $3, $4, $5, $6, $7)`, [agency.id, r.id, s.id, s.name, s.email, now(), may.ok]);
    await audit({ agencyId: agency.id, userId: null, userName: who, action: 'view', object: 'referral_out', recordId: r.id, recordLabel: String(r.number), summary: may.ok ? 'Opened by the receiving organization' : 'The receiving organization opened the page; no member information was shown', ip });
    const base = { id: r.id, number: String(r.number), sent_on: toDay(r.sent_on), ...(await stateOf(ctx, r)), outcome: closed ? await label(ctx, 'referral_out_outcome', r.outcome) : null };
    if (closed) return { ...base, shown: false as const };
    if (!may.ok) {
      await createTask(ctx, { subject: 'Check consent and agreement: the organization cannot open the referral', short: 'Check consent and agreement', lines: [['Referral', String(r.number)]], assignee_id: (r.follow_up_owner_id ?? r.sent_by) as string | null, due_date: todayOf(ctx), member_id: String(r.member_id), source: 'Referral out', source_key: `referral_out:${r.id}:closed_to_partner` });
      return { ...base, can: [] as Can[], shown: false as const };
    }
    const m = await getRecord(ctx, 'member', String(r.member_id), { system: true }); const reach = memberReach(m, 'print'); const part2 = may.decisions.find((d) => d.category === 'sud_part2' && d.consent_id);
    const own = ((r.status_history ?? []) as History[]).filter((h) => h.source === 'receiver');
    return {
      ...base, shown: true as const, service: await label(ctx, 'referral_out_service', r.service), service_detail: (r.service_detail as string | null) ?? null, priority: await label(ctx, 'priority', r.priority), reason: String(r.reason ?? ''), screening: (r.screening_summary as string | null) ?? null, sent_with: (r.what_was_sent as string | null) ?? null,
      person: { name: [m.first_name, m.last_name].filter(Boolean).join(' '), date_of_birth: toDay(m.date_of_birth), phone: reach.phone, language: await label(ctx, 'language', m.spoken_language) },
      // Why there is no number is not told: a safety hold is nobody's business outside.
      call_agency: !reach.phone, notice: part2 ? await part2Statement(ctx, String(r.member_id), part2.consent_id!) : null, answers: await Promise.all(own.map(async (h) => ({ status: h.status === 'needs_action' ? 'Sent back' : await label(ctx, 'referral_out_status', h.status), on: h.on, by: h.by_name, note: h.note ?? null }))),
    };
  });
}

export const answerInput = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('accept'), note: z.string().trim().max(1000).nullish() }),
  z.object({ kind: z.literal('decline'), reason: z.string().trim().min(1, 'Reason is required.').max(500) }),
  z.object({ kind: z.literal('forward'), organization: z.string().trim().min(1, 'Organization is required.').max(200), phone: z.string().trim().max(40).nullish(), reason: z.string().trim().min(1, 'Reason is required.').max(500) }),
  z.object({ kind: z.literal('outcome'), outcome: z.enum(['connected', 'declined_by_member', 'unable_to_reach', 'no_longer_needed']), on: z.string().regex(/^\d{4}-\d\d-\d\d$/, 'Date is required.'), note: z.string().trim().max(1000).nullish() }),
]);
/** The receiver's answer stands on the referral as theirs, with the person's name, and reaches whoever follows it up. */
export async function answerReferral(agency: AgencyRow, s: Session, id: string, a: z.infer<typeof answerInput>) {
  const ctx = systemCtxFor(agency); const { ownStatus } = await import('../clinical/referrals.js');
  return openTags('partner', async () => {
    const { r } = await referralOf(ctx, s, id); const at = await stateOf(ctx, r); if (!at.can.includes(a.kind)) throw badRequest(r.closed_on ? 'This referral is closed.' : 'This referral was answered already.'); if (!(await mayShow(ctx, r)).ok) throw NO();
    const step = await steps(ctx); const byName = `${s.name}, ${await partnerName(agency.id, s.organization_id)}`; const as = { source: 'receiver' as const, byName }; const no = String(r.number); const owner = (r.follow_up_owner_id ?? r.sent_by) as string | null; const link = `/referrals-out/${r.id}`;
    const next = (words: Said) => createTask(ctx, { ...said(words), lines: [['Referral', no]], assignee_id: owner, due_date: todayOf(ctx), member_id: String(r.member_id), episode_id: r.episode_id as string | null, type: 'follow_up', source: 'Referral out', source_key: `referral_out:${r.id}:answer` });
    if (a.kind === 'accept') { await ownStatus(ctx, r, { ...as, status: step.accepted, note: a.note ?? null }); await notify(ctx, owner, `Referral ${no} was accepted`, 'The receiving organization accepted it.', link); }
    if (a.kind === 'decline') { await ownStatus(ctx, r, { ...as, status: step.declined, reason: a.reason }); await next(['Find another organization: this one declined the referral', 'Find another organization']); }
    if (a.kind === 'forward') {
      // Nothing goes on by itself: the referral comes back with a name, and staff decide after a consent check for the new organization.
      await ownStatus(ctx, r, { ...as, status: step.back, note: `Suggests ${a.organization}: ${a.reason}` }); await sysUpdate(ctx, 'referral_out', r.id, { forwarded: { organization: a.organization, phone: a.phone ?? null, reason: a.reason, by_name: byName, on: todayOf(ctx) } }); await next(['Review the organization suggested for the referral', 'Review the suggestion']);
    }
    if (a.kind === 'outcome') {
      const sent = toDay(r.sent_on); if (sent && a.on < sent) throw fieldError('on', 'Date cannot be before the referral was sent.'); const good = a.outcome === 'connected'; const usual = good ? 'closed_resolved' : 'closed_unresolved';
      const to = step.list.find((o) => o.value === usual) ?? step.list.find((o) => o.closed && (o.outcome === (good ? 'won' : 'lost') || !o.outcome)); if (!to) throw notFound('Status');
      await ownStatus(ctx, r, { ...as, status: to.value, on: a.on, outcome: a.outcome, note: a.note ?? null }); await notify(ctx, owner, `Referral ${no} is closed`, 'The receiving organization recorded the outcome.', link);
    }
    return { ok: true };
  });
}

/** What a partner user finds on the partner page: the referrals their organization was sent by secure link. A name stands only where the referral itself may be shown. */
export async function receivedBy(agency: AgencyRow, s: Session) {
  const ctx = systemCtxFor(agency); if (s.link) return [];
  return openTags('partner', async () => {
    const ids = await query<{ id: string }>(`select r.id from o_referral_out r where r.agency_id = $1 and r.organization_id = $2 and r.deleted_at is null and r.sent_on is not null
        and exists (select 1 from partner_link l where l.referral_out_id = r.id and l.organization_id = $2 and l.revoked_at is null) order by r.closed_on is not null, r.sent_on desc, r.number desc limit 200`, [agency.id, s.organization_id]);
    const out = [];
    for (const { id } of ids) {
      const found = await referralOf(ctx, s, id).catch((e: unknown) => { if (e instanceof HttpError && e.statusCode === 404) return null; throw e; }); if (!found) continue; const { r } = found; const may = !r.closed_on && (await mayShow(ctx, r)).ok;
      const m = may ? await getRecord(ctx, 'member', String(r.member_id), { system: true }) : null;
      out.push({ id: r.id, number: String(r.number), sent_on: toDay(r.sent_on), state: (await stateOf(ctx, r)).state, service: may ? await label(ctx, 'referral_out_service', r.service) : null, person: m ? [m.first_name, m.last_name].filter(Boolean).join(' ') : null });
    }
    return out;
  });
}
