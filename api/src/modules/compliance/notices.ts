// Who must hear of a privacy incident, by when and why: the members, their health plans, the regulators, the media and the owner of the data.
// The rules and their sources are in rules.ts, what each plan wants in plans.ts. A named person sends each notice; the product keeps the proof.
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { count, phoneText, usDay } from '../../lib/words.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { sysUpdate } from '../clinical/common.js';
import { csvCell } from '../export/agency-export.js';
import { agencySetup } from '../workflow/store.js';
import { affectedOf, type Affected } from './affected.js';
import { endTask, fileLetter, giveTask, logRead, manages } from './flow.js';
import { plansOf, planRequirements } from './plans.js';
import { breachClocks, breachLines, identifierIn, memberNoticeDue, noticeProblem, type BreachClock, type OutsideLine } from './rules.js';
import { settingsFor } from './settings.js';

const PI = 'privacy_incident';
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
const LABEL: Record<string, string> = { hhs: 'Federal regulator (HHS)', ag: 'California Attorney General', state: 'State agency', plan: 'Health plan', media: 'Media', owner: 'Owner of the data', other: 'Other' };
export const lineName = (n: Pick<OutsideLine, 'to' | 'name'>) => (n.name && ['plan', 'owner', 'state', 'other'].includes(n.to) ? n.name : LABEL[n.to] ?? n.to);
async function facts(ctx: Ctx, r: RecordRow) {
  const s = await settingsFor(ctx.agency.id); const setup = await agencySetup(ctx.agency.id); const discovered = day(r.discovered_on); const affected = await affectedOf(ctx, r.id);
  const clocks = r.phi_involved === 'no' ? [] : breachClocks({ discovered, delay: r.delay_until ? { until: day(r.delay_until), written: r.delay_form !== 'oral', stated_on: day(r.delay_stated_on) } : null, california: r.california as string | null, vendor: Boolean(r.vendor_id), vendor_discovered: day(r.vendor_discovered_on), owner: Boolean(r.data_owner_id) }, s, setup.calendar, agencyToday(ctx));
  return { s, discovered, affected, clocks, total: Math.max(affected.length, Number(r.affected_count ?? 0)) };
}
export const incidentClocks = async (ctx: Ctx, r: RecordRow): Promise<BreachClock[]> => (r.stage === 'reported' && !r.discovered_on ? [] : (await facts(ctx, r)).clocks);

/** Every outside notice of this incident: what is required now, and what was sent. */
export async function outsideLines(ctx: Ctx, r: RecordRow): Promise<OutsideLine[]> {
  const saved = ((r.outside_notices as OutsideLine[] | null) ?? []).filter((x) => x.sent_on).map((x) => ({ ...x, key: x.key ?? x.to }));
  if (r.phi_involved === 'no' || r.stage === 'reported' || !r.discovered_on) return saved;
  const f = await facts(ctx, r); const need: OutsideLine[] = []; const found = r.discovered_at ? new Date(String(r.discovered_at)) : null;
  // Health plans want to hear of a suspected incident too, long before the breach decision.
  const payers = [...new Set([...((r.payer_ids as string[] | null) ?? []), ...(await plansOf(ctx, f.affected.map((a) => a.member_id), f.discovered!))])];
  const rules = new Map((await planRequirements(ctx, payers)).map((p) => [p.payer_id, p]));
  for (const y of payers.length ? await query<{ id: string; name: string }>(`select id, name from o_payer where agency_id = $1 and id = any($2::uuid[]) order by name`, [ctx.agency.id, payers]) : []) {
    const p = rules.get(y.id); const hours = p?.incident_hours ?? null; const at = hours && found ? new Date(found.getTime() + hours * 3600_000) : null;
    need.push({
      key: `plan:${y.id}`, to: 'plan', name: y.name, required: Boolean(hours), at: at?.toISOString() ?? null, due: at ? dayIn(ctx.agency.timezone, at) : hours ? addDays(f.discovered!, Math.floor(hours / 24)) : null, source: 'plan', confirmed: p?.confirmed ?? false,
      basis: hours ? [`${count(hours, 'hour')} from discovery`, [[p!.source, p!.source_edition].filter(Boolean).join(' '), p!.incident_source].filter(Boolean).join(', '), p!.contract_reference && `contract ${p!.contract_reference}`].filter(Boolean).join(', ') : 'No reporting time on file for this plan',
      contact: p ? [p.incident_phone && { label: 'Phone', value: phoneText(p.incident_phone), href: `tel:${p.incident_phone}` }, p.incident_web && { label: 'Report page', value: new URL(p.incident_web).host, href: p.incident_web }, p.incident_email && { label: 'Email', value: p.incident_email, href: `mailto:${p.incident_email}` }, p.incident_fax && { label: 'Fax', value: p.incident_fax }, p.incident_address && { label: 'Mail', value: p.incident_address }].filter((x): x is { label: string; value: string } => Boolean(x)) : [],
    });
  }
  const owner = f.clocks.find((c) => c.key === 'owner');
  if (owner) { const [o] = await query<{ name: string }>(`select name from o_organization where agency_id = $1 and id = $2`, [ctx.agency.id, r.data_owner_id]); need.push({ key: 'owner', to: 'owner', name: o?.name ?? null, due: owner.due, basis: owner.basis, required: true, source: 'law', confirmed: owner.confirmed }); }
  if (r.decision === 'breach') need.push(...breachLines({
    affected: f.total, discovered: f.discovered!, notice_due: day(r.notice_due) ?? memberNoticeDue(f.clocks), first_sent: f.affected.map((a) => a.sent_on).filter((x): x is string => Boolean(x)).sort()[0] ?? null, california: r.california === 'yes', licensed: f.clocks.find((c) => c.key === 'facility')?.due ?? null, substitutes: f.affected.filter((a) => a.substitute).length,
  }));
  // A notice that was sent keeps what was true then.
  const rest = need.filter((n) => !saved.some((x) => x.key === n.key)); return [...rest, ...saved];
}

/** Above this many members one task stands for all their notices: a mailing of that size is one job. */
const ONE_BY_ONE = 500;
/** Works out again what is due after a step or a change of the list, and gives or closes the tasks. Safe to run twice. */
export async function syncNotices(ctx: Ctx, id: string): Promise<void> {
  let r = await getRecord(ctx, PI, id, { system: true }); if (r.stage === 'closed') return;
  const f = await facts(ctx, r); const due = f.clocks.length && !['low_probability', 'exception', 'not_breach'].includes(String(r.decision)) ? memberNoticeDue(f.clocks) : null;
  if (due !== day(r.notice_due)) r = await sysUpdate(ctx, PI, id, { notice_due: due }, 'Deadline recalculated');
  const who = (r.assigned_to as string | null) ?? (ctx.user.id.startsWith('system') ? null : ctx.user.id);
  const lines = (await outsideLines(ctx, r)).filter((n) => !n.sent_on && n.required && r.practice !== true); const keep = new Set(lines.map((n) => `${PI}:${id}:notify:${n.key}`));
  for (const n of lines) await giveTask(ctx, PI, r, `notify:${n.key}`, [`Notify ${n.key === 'website' ? 'the public' : lineName(n)} about the privacy incident`, 'Send an outside notice'], who, n.due, n.to === 'plan' || n.to === 'owner' ? 'urgent' : 'high');
  if (r.decision === 'breach') {
    const open = f.affected.filter((a) => !a.sent_on);
    if (open.length > ONE_BY_ONE) { await giveTask(ctx, PI, r, 'notices', [`Send ${open.length} member notices about the privacy incident`, `Send ${open.length} member notices`], who, r.notice_due as string | null, 'high'); keep.add(`${PI}:${id}:notices`); }
    else for (const [i, a] of f.affected.entries()) if (!a.sent_on) { keep.add(`${PI}:${id}:notice:${a.id}`); await giveTask(ctx, PI, r, `notice:${a.id}`, a.safe ? [`Arrange safe delivery of member notice ${i + 1} of ${f.affected.length} about the privacy incident`, 'Deliver a notice safely'] : [`Send member notice ${i + 1} of ${f.affected.length} about the privacy incident`, 'Send a member notice'], who, r.notice_due as string | null, a.safe ? 'urgent' : 'high'); }
  }
  for (const t of await query<{ source_key: string }>(`select source_key from o_task where agency_id = $1 and deleted_at is null and status not in ('done','cancelled') and (starts_with(source_key, $2) or starts_with(source_key, $3))`, [ctx.agency.id, `${PI}:${id}:notify:`, `${PI}:${id}:notice`])) if (!keep.has(t.source_key)) await endTask(ctx, PI, id, t.source_key.slice(`${PI}:${id}:`.length));
}

// ---------- The notice to a member ----------
export const NAME = '[Member name]';
/** A letter with everything both laws ask for. The parts only a person can know stand in square brackets, and a letter is not saved while one is left. */
export function noticeDraft(ctx: Ctx, r: RecordRow, name = NAME): string {
  const a = ctx.agency.address; const contact = [ctx.agency.phone ? `Phone: ${phoneText(ctx.agency.phone)}` : '[A toll-free phone number, an email address, a website or a postal address]', a?.street && `Address: ${[a.street, a.city, a.state, a.zip].filter(Boolean).join(', ')}`].filter(Boolean);
  const when = day(r.occurred_on); const found = day(r.discovered_on);
  return [
    `Date: ${usDay(agencyToday(ctx))}`, '', `Dear ${name},`, '', 'We are writing to tell you about something that happened with your information.', '',
    '## What happened', `${when ? `On ${usDay(when)}, ` : ''}[describe what happened${when ? '' : ' and on what date'}]. ${found ? `We found out on ${usDay(found)}.` : '[The date we found out.]'}${r.delay_until ? ' This notice was delayed because of a law enforcement investigation.' : ''}`.replace('[describe', '[Describe'), '',
    '## What information was involved', '[List the kinds of information, such as name, date of birth, address or diagnosis.]', '',
    '## What we are doing', '[What the agency is doing to look into it, to reduce harm and to stop it from happening again.]', '',
    '## What you can do', '[Steps the member can take to protect themselves.]', ...(r.california !== 'no' ? ['', '[If a Social Security, driver’s license or California ID number was exposed: offer at least 12 months of identity theft services at no cost and give the toll-free numbers and addresses of the credit reporting agencies. Otherwise delete this paragraph.]'] : []), '',
    '## For more information', ...contact,
  ].join('\n');
}

export interface NoticeInput { row_ids: string[]; method: string; sent_on: string; letter?: string | null; document_id?: string | null; safe_note?: string | null; agreed_to_email?: boolean | null; substitute?: boolean | null }
/** Records the notices a person sent, each with its own letter. All or none: what is wrong is said before anything is saved. */
export async function sendMemberNotices(ctx: Ctx, incidentId: string, i: NoticeInput): Promise<{ recorded: number }> {
  if (!manages(ctx)) throw forbidden('Your role cannot send member notices.');
  const r = await getRecord(ctx, PI, incidentId); if (r.decision !== 'breach' || r.stage === 'closed') throw badRequest('Record the breach decision first.');
  if (i.sent_on > agencyToday(ctx)) throw badRequest('Date sent cannot be in the future.'); if (r.discovered_on && i.sent_on < day(r.discovered_on)!) throw badRequest('Date sent is before the discovery date.');
  const all = await affectedOf(ctx, incidentId); const rows = i.row_ids.map((x) => all.find((a) => a.id === x)); if (rows.some((a) => !a)) throw badRequest('A member is not on the list.');
  const people = rows as Affected[]; if (people.some((a) => a.sent_on)) throw badRequest('A notice is already recorded for one of these members.');
  const spoken = ['phone_call', 'in_person', 'other', 'through_a_helper'].includes(i.method) && !i.letter && !i.document_id;
  if (spoken && !i.substitute) throw badRequest('The notice must be in writing. Add the letter, or mark that no usable address is on file (45 CFR 164.404(d)).');
  if (i.method === 'email' && !i.agreed_to_email) throw badRequest('A notice may go by email only when the member agreed to electronic notices (45 CFR 164.404(d)(1)).');
  if (i.letter) { const problem = noticeProblem(i.letter.replaceAll(NAME, 'Name')); if (problem) throw badRequest(problem); const id = identifierIn(i.letter); if (id) throw badRequest(`Remove the ${id} from the letter. A letter can be opened by someone else.`); }
  if (i.letter && people.length > 1 && !i.letter.includes(NAME)) throw badRequest(`Keep ${NAME} in the letter, so that each member gets their own name.`);
  const unsafe = people.filter((a) => a.safe); if (unsafe.length && (people.length > 1 || !i.safe_note?.trim())) throw badRequest(people.length > 1 ? 'Record the notices of members who need safe delivery one at a time.' : 'Enter how the notice was delivered safely.');
  for (const a of people) {
    const doc = i.letter ? await fileLetter(ctx, PI, r, 'Notice of Data Breach', i.letter.replaceAll(NAME, a.name)) : i.document_id ?? null;
    await query(`update privacy_affected set method = $4, sent_on = $5, sent_by = $6, sent_by_name = $7, document_id = $8, safe_note = $9, substitute = $10 where id = $1 and incident_id = $2 and agency_id = $3`, [a.id, incidentId, ctx.agency.id, i.method, i.sent_on, ctx.user.id, ctx.user.name, doc, i.safe_note?.trim() || null, i.substitute === true]);
  }
  await syncNotices(ctx, incidentId); return { recorded: people.length };
}

/** The list of the people affected, for the Privacy Officer after their password was checked. A sensitive category is never named. */
export async function affectedReport(ctx: Ctx, id: string): Promise<{ name: string; csv: string }> {
  if (!manages(ctx)) throw forbidden('Your role cannot download this report.');
  const r = await getRecord(ctx, PI, id); const rows = await affectedOf(ctx, id); const on = day(r.discovered_on) ?? agencyToday(ctx);
  const plans = await query<{ member_id: string; payer: string; ident: string | null }>(`select distinct on (c.member_id) c.member_id, y.name as payer, c.member_number_text as ident from o_coverage c join o_payer y on y.id = c.payer_id where c.agency_id = $1 and c.deleted_at is null and c.member_id = any($2::uuid[]) and (c.effective_date is null or c.effective_date <= $3::date) and (c.end_date is null or c.end_date >= $3::date) order by c.member_id, c.rank nulls last`, [ctx.agency.id, rows.map((a) => a.member_id), on]);
  const plan = new Map(plans.map((p) => [p.member_id, p])); const from: Record<string, string> = { chosen: 'Added manually', audit_trail: 'Audit log', reported: 'Report', detected: 'Detected' };
  const lines = [['Incident', 'Member number', 'Member', 'Health plan', 'Member ID', 'Mail to', 'Added from', 'Notice method', 'Notice date', 'Sent by'], ...rows.map((a) => [r.number, a.number, a.name, plan.get(a.member_id)?.payer, plan.get(a.member_id)?.ident, a.mail_to ?? 'Ask the Privacy Officer', from[a.found_by] ?? a.found_by, a.method?.replaceAll('_', ' '), a.sent_on, a.sent_by_name])];
  await logRead(ctx, PI, r, `Downloaded the list of members affected (${count(rows.length, 'member')})`);
  return { name: `Members affected ${String(r.number)} ${dayIn(ctx.agency.timezone, now())}.csv`, csv: `\uFEFF${lines.map((l) => l.map(csvCell).join(',')).join('\r\n')}\r\n` };
}
