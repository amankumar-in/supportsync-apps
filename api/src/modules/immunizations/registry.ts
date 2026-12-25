// Reporting vaccines to the state immunization registry: which doses, what is missing, sending, and the answer kept on the dose.
// Off until the agency records its enrollment. Law and message rules: Health and Safety Code 120440, AB 1797, and the
// CAIR implementation guide named in vxu.ts. Transport: the CDC web service (submitSingleMessage), which CAIR uses.
import { textFile } from '../../db/files.js';
import { count } from '../../lib/words.js';
import { writeDisclosure } from '../compliance/disclosures.js';
import { beforeLeaving } from '../platform-console/outside.js';
import { sendGate } from '../platform-console/send-gate.js';
import { moduleOpen } from '../platform-console/holdings.js';
import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, HttpError, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, invalidateAgencySetup, onRecordEvent, updateRecord, visibleIds } from '../../platform/engine.js';
import { systemCtx } from '../workflow/store.js';
import { VACCINES } from './vaccines.js';
import { buildVxu, outcomeOf, problemsOf, readAck, suffixOf, type Dose, type Patient, type Problem, type StaffName } from './vxu.js';
import { every, type Job } from '../../lib/jobs.js';

registerDdl(
  `create table if not exists immunization_report (immunization_id uuid primary key, agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, state text not null, action text not null default 'A', known boolean not null default false, messages jsonb not null default '[]', dose jsonb, changed_at timestamptz not null, sent_at timestamptz, message_id uuid)`,
  `create index if not exists immunization_report_state on immunization_report (agency_id, state)`,
  `create table if not exists immunization_message (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, control_id text not null, body text not null, answer text, code text, problem text, sent_by text, sent_at timestamptz not null)`,
);

export interface RegistrySettings { on: boolean; facility: string | null; enrolled_on: string | null; endpoint: string | null; credential: string | null; orgs: Record<string, string>; auto: boolean; historical: boolean }
const DEFAULTS: RegistrySettings = { on: false, facility: null, enrolled_on: null, endpoint: null, credential: null, orgs: {}, auto: true, historical: false };
export const registrySettings = (agency: Pick<Ctx['agency'], 'settings'>): RegistrySettings => ({ ...DEFAULTS, ...((agency.settings as { immunization_registry?: Partial<RegistrySettings> } | null)?.immunization_registry ?? {}) });
/** The sign-in is a server setting named by the agency, never stored with its settings. */
const signIn = (s: RegistrySettings) => { const key = (s.credential ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '_'); const username = process.env[`IIS_${key}_USERNAME`]; const password = process.env[`IIS_${key}_PASSWORD`]; return key && username && password ? { username, password } : null; };
export const connected = (s: RegistrySettings) => Boolean(s.on && s.endpoint && s.facility && signIn(s));

const day = (v: unknown) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null); const str = (v: unknown) => (v === null || v === undefined || v === '' ? null : String(v));
async function staff(agencyId: string, id: unknown): Promise<StaffName | null> {
  if (!id) return null; const [u] = await query<{ name: string; npi: string | null; credentials: string | null }>(`select u.name, s.npi, s.credentials from "user" u left join staff_account s on s.user_id = u.id and s.agency_id = $2 where u.id = $1`, [id, agencyId]); if (!u) return null;
  const parts = u.name.replace(/,.*$/, '').trim().split(/\s+/); return { first: parts[0] ?? '', last: parts.length > 1 ? parts.at(-1)! : '', npi: u.npi, suffix: suffixOf(u.credentials) };
}
export async function doseOf(agencyId: string, r: Record<string, unknown>, action: Dose['action']): Promise<Dose> {
  return { id: String(r.id), vaccine: String(r.vaccine ?? ''), cvx: str(r.cvx_code), ndc: str(r.ndc_code), given_on: day(r.given_on), amount: r.amount === null || r.amount === undefined ? null : Number(r.amount), unit: str(r.amount_unit), lot: str(r.lot_number), expires_on: day(r.expires_on), maker: str(r.maker_code), route: str(r.route), site: str(r.body_site), eligibility: str(r.eligibility), given_by: await staff(agencyId, r.given_by), ordered_by: await staff(agencyId, r.ordered_by), historical: r.status === 'reported' || (r.status === 'given' && r.source === 'outside_record'), refused_by_parent: r.status === 'declined', action };
}
async function patientOf(m: Record<string, unknown>): Promise<Patient> {
  const kin = await query<Record<string, unknown>>(`select first_name, last_name, relationship, phone from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null and revoked_on is null and (is_guardian or is_emergency) order by is_guardian desc nulls last, created_at limit 3`, [m.agency_id, m.id]); const hide = m.confidential_address === true || m.safety_hold === true; const hidePhone = hide || m.confidential_phone === true;
  // A confidential address and the phone kept with it do not leave the agency.
  return { number: String(m.number), first: String(m.first_name ?? ''), middle: str(m.middle_name), last: String(m.last_name ?? ''), suffix: str(m.suffix), dob: day(m.date_of_birth), dod: day(m.date_of_death), sex: str(m.sex_at_birth), race: (m.race as string[] | null) ?? [], ethnicity: str(m.ethnicity),
    street: hide || m.no_fixed_address ? null : str(m.street), unit: hide ? null : str(m.unit), city: hide ? null : str(m.city), state: str(m.state), zip: hide ? null : str(m.zip), home: hidePhone ? null : str(m.phone_alt), mobile: hidePhone ? null : str(m.phone), email: hide ? null : str(m.email), language: str(m.spoken_language),
    share: m.registry_sharing === 'share' ? true : m.registry_sharing === 'lock' ? false : null, share_asked_on: day(m.registry_asked_on), next_of_kin: kin.map((k) => ({ first: String(k.first_name ?? ''), last: String(k.last_name ?? ''), relationship: String(k.relationship ?? ''), phone: hidePhone ? null : str(k.phone) })) };
}
const memberRow = async (agencyId: string, id: string) => (await query<Record<string, unknown>>(`select * from o_member where agency_id = $1 and id = $2`, [agencyId, id]))[0]!;
const orgOf = (s: RegistrySettings, site: unknown) => s.orgs[String(site ?? '')] ?? s.orgs.default ?? null;

/** Which doses go to the registry: given here, refused by a parent for a child, and told to us when the agency chose so. */
function belongs(r: Record<string, unknown>, s: RegistrySettings, m: Record<string, unknown>): boolean {
  if (r.status === 'given' && r.source !== 'outside_record') return true; if (r.status === 'reported' || r.status === 'given') return s.historical && Boolean(r.given_on);
  if (r.status !== 'declined' || !r.given_on || r.declined_by !== 'parent') return false; const dob = day(m.date_of_birth); return Boolean(dob && Number(day(r.given_on)!.slice(0, 4)) - Number(dob.slice(0, 4)) <= 18);
}
interface ReportRow { immunization_id: string; member_id: string; state: string; action: 'A' | 'U' | 'D'; known: boolean; messages: string[]; dose: Dose | null; org?: string | null }
/** Puts one dose in line, or takes it out. Runs after each save, and again when the member or the settings change. */
export async function lineUp(agency: Ctx['agency'], id: string, change: 'saved' | 'deleted' | 'recheck'): Promise<void> {
  const s = registrySettings(agency); const [report] = await query<ReportRow>(`select * from immunization_report where immunization_id = $1`, [id]); if (!s.on && !report) return;
  const [r] = await query<Record<string, unknown>>(`select * from o_immunization where id = $1 and agency_id = $2`, [id, agency.id]); if (!r) return; const m = await memberRow(agency.id, String(r.member_id));
  const wanted = !r.deleted_at && belongs(r, s, m); if (!wanted && !report?.known) { if (report) await query(`delete from immunization_report where immunization_id = $1`, [id]); return; }
  if (change === 'recheck' && report && !['needs', 'ready'].includes(report.state)) return;
  const action: Dose['action'] = !wanted ? 'D' : report?.known ? 'U' : 'A'; const dose = action === 'D' && report?.dose ? { ...report.dose, action } : await doseOf(agency.id, r, action);
  const problems = problemsOf(await patientOf(m), dose, { facility: s.facility, org: orgOf(s, r.site_id ?? m.site_id) }); const state = problems.some((p) => p.level === 'needed') ? 'needs' : 'ready';
  await query(`insert into immunization_report (immunization_id, agency_id, member_id, state, action, known, messages, dose, changed_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)
    on conflict (immunization_id) do update set state = excluded.state, action = excluded.action, messages = excluded.messages, dose = excluded.dose, changed_at = excluded.changed_at`, [id, agency.id, r.member_id, state, action, report?.known ?? false, JSON.stringify(problems), JSON.stringify(dose), now()]);
}
const REPORTED = ['vaccine', 'cvx_code', 'ndc_code', 'given_on', 'status', 'amount', 'amount_unit', 'lot_number', 'expires_on', 'maker_code', 'route', 'body_site', 'eligibility', 'given_by', 'ordered_by', 'site_id', 'declined_by'];
const ABOUT_MEMBER = ['first_name', 'middle_name', 'last_name', 'suffix', 'date_of_birth', 'sex_at_birth', 'race', 'ethnicity', 'street', 'city', 'zip', 'phone', 'phone_alt', 'email', 'registry_sharing', 'registry_asked_on', 'site_id', 'confidential_address', 'confidential_phone', 'safety_hold'];
let installed = false;
export function installImmunizations(): void {
  if (installed) return; installed = true;
  onRecordEvent(async ({ type, object, record, ctx, changes }) => {
    if (object === 'immunization' && (type !== 'updated' || REPORTED.some((k) => changes[k]))) await lineUp(ctx.agency, record.id, type === 'deleted' ? 'deleted' : 'saved');
    if (object === 'member' && type === 'updated' && ABOUT_MEMBER.some((k) => changes[k])) for (const x of await query<{ immunization_id: string }>(`select immunization_id from immunization_report where agency_id = $1 and member_id = $2`, [ctx.agency.id, record.id])) await lineUp(ctx.agency, x.immunization_id, changes.registry_sharing ? 'saved' : 'recheck');
  });
}

// ---------- Sending ----------
const xml = (v: string) => v.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' })[c]!);
export const soapOf = (message: string, who: { username: string; password: string }, facility: string) => `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:urn="urn:cdc:iisb:2011"><soap:Header/><soap:Body><urn:submitSingleMessage><urn:username>${xml(who.username)}</urn:username><urn:password>${xml(who.password)}</urn:password><urn:facilityID>${xml(facility)}</urn:facilityID><urn:hl7Message>${xml(message).replace(/\r/g, '&#13;')}</urn:hl7Message></urn:submitSingleMessage></soap:Body></soap:Envelope>`;
export function soapAnswer(text: string): { message: string | null; fault: string | null } {
  const plain = (v: string) => v.replace(/^<!\[CDATA\[|\]\]>$/g, '').replace(/&#(?:13|x0?d);/gi, '\r').replace(/&#(?:10|x0?a);/gi, '\n').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();
  const got = /<(?:\w+:)?return[^>]*>([\s\S]*?)<\/(?:\w+:)?return>/.exec(text); if (got) return { message: plain(got[1]!), fault: null };
  const why = /<(?:\w+:)?(?:Text|Reason|faultstring)[^>]*>([^<]+)</.exec(text); return { message: null, fault: why ? plain(why[1]!) : 'The registry returned an unexpected response.' };
}
type Post = (url: string, body: string) => Promise<{ status: number; text: string }>;
const post: Post = async (url, body) => { const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/soap+xml; charset=utf-8' }, body, signal: AbortSignal.timeout(60_000) }); return { status: r.status, text: await r.text() }; };
const stamp = (at: Date) => `${at.toISOString().replace(/[-:T]/g, '').slice(0, 14)}+0000`;

async function messageFor(agency: Ctx['agency'], memberId: string, org: string, reports: ReportRow[], controlId: string): Promise<string> {
  const s = registrySettings(agency); return buildVxu(await patientOf(await memberRow(agency.id, memberId)), reports.map((r) => r.dose!), { facility: s.facility ?? '', org, controlId, sentAt: stamp(now()), system: 'SupportSync' });
}
/** Sends every ready dose, one message for each member and site. Safe to run twice: a dose is claimed before it is sent. */
/** The registry did not take the message, so nothing was disclosed. */
class NotTaken extends Error {}
export async function sendReady(ctx: Ctx, only: { memberId?: string } = {}, via: Post = post): Promise<{ sent: number; rejected: number; failed: number }> {
  const s = registrySettings(ctx.agency); const who = signIn(s); if (!connected(s) || !who) throw badRequest('The registry is not connected. Add the web address and the sign-in name in Settings.'); const out = { sent: 0, rejected: 0, failed: 0 };
  // Nothing leaves: every waiting dose keeps its place and says why.
  const gate = await sendGate(ctx.agency, { what: 'immunizations' }); if (gate.go !== 'real') { const held = await query(`update immunization_report set messages = $2 where agency_id = $1 and state = 'ready' and ($3::uuid is null or member_id = $3) returning 1`, [ctx.agency.id, JSON.stringify([{ level: 'warning', about: 'settings', message: gate.message }]), only.memberId ?? null]); return { ...out, failed: held.length }; }
  const rows = await query<ReportRow & { site_id: string | null }>(`update immunization_report r set state = 'sending', changed_at = $3 from o_immunization i, o_member m where i.id = r.immunization_id and m.id = r.member_id and r.agency_id = $1 and r.state = 'ready' and ($2::uuid is null or r.member_id = $2) returning r.*, coalesce(i.site_id, m.site_id) as site_id`, [ctx.agency.id, only.memberId ?? null, now()]);
  const groups = new Map<string, ReportRow[]>(); for (const r of rows) { const org = orgOf(s, r.site_id)!; groups.set(`${r.member_id}|${org}`, [...(groups.get(`${r.member_id}|${org}`) ?? []), r]); }
  for (const [key, reports] of groups) {
    const [memberId, org] = key.split('|') as [string, string]; const ids = reports.map((r) => r.immunization_id); const controlId = `SS${randomBytes(8).toString('hex').toUpperCase()}`.slice(0, 20); const body = await messageFor(ctx.agency, memberId, org, reports, controlId);
    let answer: string | null = null; let problem: string | null = null;
    // Providers must report vaccines to the registry (Health and Safety Code 120440(c)). A report required by law is on the accounting a member asks for.
    // The entry is written first and stands only when the registry took the message: a report that cannot be logged is not sent.
    let ack = null as ReturnType<typeof readAck> | null; let logged = false;
    try {
      await beforeLeaving(ctx.agency.id, 'registry');
      await atOnce(async () => {
        await writeDisclosure(ctx, { memberId, recipientName: 'California Immunization Registry (CAIR2)', recipientState: 'CA', purpose: 'legal', purposeDetail: 'Immunization registry report', categories: ['general_medical'], description: `${count(ids.length, 'vaccine')} given: name, dates, lot, and who administered ${ids.length === 1 ? 'it' : 'them'}`, route: 'other', documentRef: controlId, legalBasis: 'required_by_law', basisDetail: 'Required by law: Health and Safety Code 120440(c)', by: ctx.user.id.startsWith('system') ? null : ctx.user.id }); logged = true;
        const r = await via(s.endpoint!, soapOf(body, who, s.facility!)); const a = soapAnswer(r.text); answer = a.message; problem = a.fault; ack = answer ? readAck(answer) : null;
        if (ack && ack.controlId && ack.controlId !== controlId) problem = 'The registry’s response is for a different message.';
        if (problem || !ack) throw new NotTaken();
      });
    } catch (e) { if (!(e instanceof NotTaken)) problem = logged ? `The registry could not be reached (${(e as Error).message}).` : 'Nothing was sent, because the disclosure log could not be written.'; }
    const [saved] = await query<{ id: string }>(`insert into immunization_message (agency_id, member_id, control_id, body, answer, code, problem, sent_by, sent_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [ctx.agency.id, memberId, controlId, textFile(ctx.agency.id, body), textFile(ctx.agency.id, answer), ack?.code ?? null, problem, ctx.user.id.startsWith('system') ? null : ctx.user.id, now()]);
    if (problem || !ack) { await query(`update immunization_report set state = 'ready', messages = $2, message_id = $3 where immunization_id = any($1::uuid[]) and state = 'sending'`, [ids, JSON.stringify([{ level: 'warning', about: 'settings', message: problem }]), saved!.id]); out.failed += ids.length; continue; }
    for (const [i, r] of reports.entries()) {
      const o = outcomeOf(ack, i + 1); const list: Problem[] = o.messages.map((message) => ({ level: o.outcome === 'rejected' ? 'needed' : 'warning', about: 'dose', message })); if (o.outcome === 'rejected') out.rejected += 1; else out.sent += 1;
      if (o.outcome !== 'rejected' && r.action === 'D') { await query(`delete from immunization_report where immunization_id = $1`, [r.immunization_id]); continue; }
      await query(`update immunization_report set state = case when state = 'sending' then $2 else state end, known = known or $3, messages = $4, sent_at = $5, message_id = $6 where immunization_id = $1`, [r.immunization_id, o.outcome, o.outcome !== 'rejected', JSON.stringify(list), now(), saved!.id]);
    }
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id.startsWith('system') ? null : ctx.user.id, userName: ctx.user.name, action: 'disclosure', object: 'member', recordId: memberId, summary: `Reported ${ids.length} ${ids.length === 1 ? 'vaccine' : 'vaccines'} to the immunization registry`, ip: ctx.ip });
  }
  return out;
}
/** The registry's own connection test: it echoes a word back. The sign-in is not part of it in the CDC web service, so the answer only says that the address works. */
export async function testRegistry(ctx: Ctx, via: Post = post): Promise<{ ok: boolean; message: string }> {
  const s = registrySettings(ctx.agency); if (!s.endpoint) return { ok: false, message: 'The web service address is missing.' }; const word = randomBytes(6).toString('hex');
  try {
    await beforeLeaving(ctx.agency.id, 'registry'); const r = await via(s.endpoint, `<?xml version="1.0" encoding="UTF-8"?><soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope" xmlns:urn="urn:cdc:iisb:2011"><soap:Header/><soap:Body><urn:connectivityTest><urn:echoBack>${word}</urn:echoBack></urn:connectivityTest></soap:Body></soap:Envelope>`);
    const a = soapAnswer(r.text); return a.message?.includes(word) ? { ok: true, message: 'The registry answered.' } : { ok: false, message: a.fault ?? 'The registry returned an unexpected response.' };
  } catch (e) { return { ok: false, message: e instanceof HttpError ? e.message : 'The registry could not be reached.' }; }
}
let timer: Job | null = null;
export function startImmunizationJobs(log: { error: (o: object, m: string) => void }): void {
  if (timer) return;
  timer = every(() => void (async () => {
    for (const a of await query<{ id: string }>(`select id from agency where ${moduleOpen('id', 'clinical')} and settings -> 'immunization_registry' ->> 'on' = 'true'`)) await inAgency(a.id, async () => {
      // A send cut off by a restart goes back in line; the registry treats a repeated dose as the same dose.
      await query(`update immunization_report set state = 'ready' where agency_id = $1 and state = 'sending' and changed_at < $2`, [a.id, new Date(now().getTime() - 15 * 60_000)]);
      const ctx = await systemCtx(a.id); const s = registrySettings(ctx.agency); if (s.auto && connected(s)) await sendReady(ctx);
    });
  })().catch((e: Error) => log.error({ error: e.message }, 'Immunization registry job failed')), 5 * 60_000);
}

// ---------- Actions ----------
const STATES = ['needs', 'ready', 'rejected', 'warning', 'accepted'] as const;
defineAction({
  name: 'list_registry_reports', title: 'List vaccines for the registry', effect: 'read', permission: ['immunization.view'], description: 'Vaccines to report to the state registry with where each stands: needs (something is missing), ready, rejected, warning (saved with something missing), accepted.',
  input: z.object({ state: z.enum(STATES).optional().describe('Only this state.'), member_id: z.uuid().optional().describe('Only this member.') }),
  run: async (ctx, i) => {
    const rows = await query<Record<string, unknown> & { member_id: string; state: string }>(`select r.immunization_id as id, r.member_id, case when r.state = 'sending' then 'ready' else r.state end as state, r.action, r.messages, r.sent_at, r.message_id, r.dose ->> 'vaccine' as vaccine, r.dose ->> 'given_on' as given_on, concat_ws(', ', m.last_name, m.first_name) as member_name, m.number from immunization_report r join o_member m on m.id = r.member_id where r.agency_id = $1 and ($2::uuid is null or r.member_id = $2) order by r.changed_at desc limit 1000`, [ctx.agency.id, i.member_id ?? null]);
    const seen = await visibleIds(ctx, 'member', [...new Set(rows.map((r) => r.member_id))]); const mine = rows.filter((r) => seen.has(r.member_id)); const s = registrySettings(ctx.agency);
    return { on: s.on, connected: connected(s), auto: s.auto, can_send: ctx.can('immunization.edit'), can_set: ctx.can('setup.integrations'), counts: Object.fromEntries(STATES.map((k) => [k, mine.filter((r) => r.state === k).length])), reports: i.state ? mine.filter((r) => r.state === i.state) : mine };
  },
});
defineAction({
  name: 'get_registry_message', title: 'See a registry message', effect: 'read', permission: ['immunization.view'], description: 'The message for one vaccine as it was sent, with the registry’s answer, or as it would be sent now.', input: z.object({ immunization_id: z.uuid('Vaccine is required.').describe('The immunization record.') }),
  run: async (ctx, i) => {
    const [r] = await query<ReportRow & { message_id: string | null }>(`select * from immunization_report where immunization_id = $1 and agency_id = $2`, [i.immunization_id, ctx.agency.id]); if (!r) throw notFound('Registry report'); await getRecord(ctx, 'member', r.member_id, { audit: true });
    const [sent] = r.message_id && !['needs', 'ready'].includes(r.state) ? await query<{ body: string; answer: string | null; sent_at: Date }>(`select body, answer, sent_at from immunization_message where id = $1`, [r.message_id]) : []; if (sent) return { sent: true, message: sent.body, answer: sent.answer, sent_at: sent.sent_at };
    const m = await memberRow(ctx.agency.id, r.member_id); const [im] = await query<{ site_id: string | null }>(`select site_id from o_immunization where id = $1`, [r.immunization_id]); return { sent: false, message: await messageFor(ctx.agency, r.member_id, orgOf(registrySettings(ctx.agency), im?.site_id ?? m.site_id) ?? '', [r], 'PREVIEW'), answer: null, sent_at: null };
  },
});
defineAction({
  name: 'send_registry_reports', title: 'Send vaccines to the registry', effect: 'final', permission: ['immunization.edit'], description: 'Sends every vaccine that is ready to the state immunization registry, or only one member’s.', input: z.object({ member_id: z.uuid().optional().describe('Only this member.') }),
  run: async (ctx, i) => { if (i.member_id) await getRecord(ctx, 'member', i.member_id); return sendReady(ctx, { memberId: i.member_id }); },
});
defineAction({
  name: 'retry_registry_report', title: 'Check a vaccine again', effect: 'change', permission: ['immunization.edit'], description: 'Puts a refused vaccine, or one saved with a warning, back in line with the record as it is now.', input: z.object({ immunization_id: z.uuid('Vaccine is required.').describe('The immunization record.') }),
  run: async (ctx, i) => { const [r] = await query<ReportRow>(`select * from immunization_report where immunization_id = $1 and agency_id = $2`, [i.immunization_id, ctx.agency.id]); if (!r) throw notFound('Registry report'); await getRecord(ctx, 'member', r.member_id); if (r.state === 'sending') throw conflict('This vaccine is being sent.'); await lineUp(ctx.agency, i.immunization_id, 'saved'); return { ok: true }; },
});
defineAction({
  name: 'record_registry_choice', title: 'Record the registry sharing choice', effect: 'change', permission: ['member.edit'], description: 'Records that the member, or the parent or guardian, was told vaccines go to the state registry, and whether other clinicians there may see them. The law requires telling them first. A locked record is still reported.',
  input: z.object({ member_id: z.uuid('Member is required.').describe('The member.'), choice: z.enum(['share', 'lock'], { error: 'Choice is required.' }).describe('share: other clinicians may see it. lock: only the agency that gave it may.'), told_on: z.iso.date('Date is required.').describe('The day they were told.') }),
  run: async (ctx, i) => { if (i.told_on > agencyToday(ctx)) throw fieldError('told_on', 'The date cannot be in the future.'); await getRecord(ctx, 'member', i.member_id); return { member: await updateRecord(ctx, 'member', i.member_id, { registry_sharing: i.choice, registry_asked_on: i.told_on }, { system: true }) }; },
});
defineAction({ name: 'find_vaccines', title: 'Find a vaccine code', effect: 'read', permission: ['immunization.view'], description: 'Common vaccines with their CVX code, by name or code. The list is a starter; any CVX code can be typed.', input: z.object({ q: z.string().max(60).optional().describe('Part of the name or the code.') }), run: async (_ctx, i) => { const q = (i.q ?? '').toLowerCase().trim(); return { vaccines: VACCINES.filter((v) => !q || v.cvx === q || `${v.name} ${v.group}`.toLowerCase().includes(q)) }; } });
defineAction({
  name: 'get_registry_settings', title: 'See registry settings', effect: 'read', permission: ['immunization.view'], description: 'How the agency reports to the state immunization registry.', input: z.object({}),
  run: async (ctx) => { const s = registrySettings(ctx.agency); return { settings: s, connected: connected(s), signed_in: Boolean(signIn(s)), sites: await query(`select id, name from o_site where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]) }; },
});
defineAction({
  name: 'save_registry_settings', title: 'Save registry settings', effect: 'change', permission: ['setup.integrations'], description: 'Turns reporting on after enrollment, with the IDs the registry gave the agency.',
  input: z.object({ on: z.boolean().describe('Report vaccines.'), enrolled_on: z.iso.date().nullable().describe('Day the registry confirmed enrollment. Needed to turn reporting on.'), facility: z.string().trim().max(60).nullable().describe('Sending facility ID from the registry.'), endpoint: z.url({ protocol: /^https$/, error: 'Enter an address that starts with https://.' }).nullable().describe('Web service address from the registry.'), credential: z.string().trim().max(40).nullable().describe('Name of the sign-in kept on the server. Never the password itself.'), orgs: z.record(z.string(), z.string().trim().max(60)).describe('Registry code for each site id, and one under "default".'), auto: z.boolean().describe('Send by itself every few minutes.'), historical: z.boolean().describe('Also report vaccines the member told us about.') }),
  run: async (ctx, i) => {
    if (i.on && !i.enrolled_on) throw fieldError('enrolled_on', 'Enrollment date is required.'); if (i.on && !i.facility) throw fieldError('facility', 'Sending facility ID is required.'); const next: RegistrySettings = { ...i, facility: i.facility || null, credential: i.credential || null, orgs: Object.fromEntries(Object.entries(i.orgs).filter(([, v]) => v)) }; if (i.on && !Object.keys(next.orgs).length) throw fieldError('orgs', 'Enter the registry code of at least one site.');
    const before = registrySettings(ctx.agency); await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{immunization_registry}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]); ctx.agency.settings = { ...ctx.agency.settings, immunization_registry: next }; invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed immunization registry settings', changes: { immunization_registry: { from: before, to: next } }, ip: ctx.ip });
    // Doses given since enrollment that are not in line yet, and those that were waiting for a setting.
    if (next.on) for (const r of await query<{ id: string }>(`select i.id from o_immunization i left join immunization_report r on r.immunization_id = i.id where i.agency_id = $1 and i.deleted_at is null and (r.state in ('needs', 'ready') or (r.immunization_id is null and i.given_on >= $2::date))`, [ctx.agency.id, next.enrolled_on])) await lineUp(ctx.agency, r.id, 'recheck');
    return { settings: next, connected: connected(next) };
  },
});
