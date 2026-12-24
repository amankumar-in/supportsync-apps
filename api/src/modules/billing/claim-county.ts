// Classes on a county invoice. How many units a class used and whether it goes on the invoice is decided on the county referral, class by class
// (programs/county.ts, county_session), with the program's own rule for a missed class. Billing reads that decision and never makes one of its own: a claim
// whose charges say something else does not go out until one of the two is corrected.
import { openTags } from '../../db/scope.js';
import { titleFor } from '../scheduling/access.js';
import type { Ctx } from '../../lib/context.js';
import { mine } from './access.js';
import { count, usDay } from '../../lib/words.js';
import { DV } from '../programs/services-list.js';
import { query } from '../../db/client.js';
import type { ScrubIssue } from './claim-scrub.js';
import type { Row } from './store.js';

const OPEN = ['draft', 'approved'];
const CAME = (a: string | null) => Boolean(a) && a !== 'absent' && a !== 'excused';

export interface CountyClass { event_id: string; /** The referral that decides on the class. */ county_id: string; on: string; title: string; attendance: string | null; units: number | null; invoice: boolean | null; staff: string | null; at: string }
/** The member's classes under a referral of this payer in the months of the claim, with what was decided for each. */
async function classesOf(ctx: Ctx, claim: Row, from: string, to: string): Promise<CountyClass[]> {
  if (!claim.member_id || !claim.payer_id || !from || !to) return [];
  const found = await openTags('billing', () => query<CountyClass & { sensitive_tags: string[] | null; kind: string }>(
    `select e.sensitive_tags, e.kind, e.id::text as event_id, coalesce(s.county_id, r.id)::text as county_id, agency_day(e.agency_id, e.start_at)::text as on, e.title, x->>'attendance' as attendance, s.units::float as units, s.invoice, u.name as staff, to_char(e.start_at at time zone $6, 'HH24:MI') as at
       from o_calendar_event e cross join lateral jsonb_array_elements(coalesce(e.roster, '[]'::jsonb)) x left join "user" u on u.id = e.staff_id
       left join lateral (select k.units, k.invoice, c.id as county_id from county_session k join o_county_authorization c on c.id = k.county_authorization_id and c.agency_id = k.agency_id where k.agency_id = e.agency_id and k.event_id = e.id and k.member_id = $2 and c.payer_id = $3 order by k.set_at desc limit 1) s on true
       join lateral (select c.id from o_county_authorization c where c.agency_id = e.agency_id and c.member_id = $2 and c.payer_id = $3 and c.deleted_at is null and c.status in ('active', 'closed', 'superseded') and (e.program_id is null or e.program_id = c.program_id) order by (c.status = 'active') desc, c.start_date desc limit 1) r on true
      where e.agency_id = $1 and e.deleted_at is null and e.is_group is true and e.rrule is null and x->>'member_id' = $2::text and x->>'status' = 'enrolled'
        and agency_day(e.agency_id, e.start_at) between date_trunc('month', $4::date)::date and (date_trunc('month', $5::date) + interval '1 month - 1 day')::date
      order by e.start_at`,
    [ctx.agency.id, claim.member_id, claim.payer_id, from, to, ctx.agency.timezone]));
  return found.map(({ sensitive_tags, kind, ...x }) => ({ ...x, title: titleFor({ title: x.title, sensitive_tags, kind, member_id: String(claim.member_id), id: x.event_id }) }));
}

/** The claim that a class without a charge belongs to: the first open one that reaches its day, else the last open one of the months. A class inside the days of a claim that was already sent is not listed twice. */
async function belongsHere(ctx: Ctx, claim: Row, from: string, to: string): Promise<(on: string) => boolean> {
  const others = await query<{ id: string; status: string; f: string; t: string }>(
    `select c.id::text, c.status, min(l.service_date)::text as f, max(l.service_date)::text as t from o_claim c join o_service_line l on l.claim_id = c.id and l.deleted_at is null
      where c.agency_id = $1 and c.deleted_at is null and c.member_id = $2 and c.payer_id = $3 and c.contract_id is not distinct from $4 and c.status not in ('voided', 'superseded') and c.id <> $5 and c.id is distinct from $6
      group by c.id, c.status having max(l.service_date) >= date_trunc('month', $7::date) and min(l.service_date) < date_trunc('month', $8::date) + interval '1 month'`,
    [ctx.agency.id, claim.member_id, claim.payer_id, claim.contract_id ?? null, claim.id, claim.original_claim_id ?? null, from, to]);
  const sent = others.filter((c) => !OPEN.includes(c.status));
  const open = [...others.filter((c) => OPEN.includes(c.status)), { id: String(claim.id), status: '', f: from, t: to }].sort((a, b) => a.t.localeCompare(b.t) || a.id.localeCompare(b.id));
  return (on) => !sent.some((c) => c.f <= on && on <= c.t) && (open.find((c) => c.t >= on) ?? open.at(-1)!).id === String(claim.id);
}

export interface CountyWork { /** The class behind each charge, by charge. */ byLine: Map<string, CountyClass>; /** Classes on the invoice that use no unit and have no charge: listed with no amount. */ listed: CountyClass[]; problems: ScrubIssue[] }
/** What the county referral says about the classes of a claim, and where the charges say something else. */
export async function countyWork(ctx: Ctx, claim: Row, lines: Row[], from: string, to: string): Promise<CountyWork> {
  const out: CountyWork = { byLine: new Map(), listed: [], problems: [] }; const classes = await classesOf(ctx, claim, from, to); if (!classes.length) return out;
  const charged = new Set((await query<{ id: string }>(`select distinct l.calendar_event_id::text as id from o_service_line l join o_claim c on c.id = l.claim_id and c.deleted_at is null and c.status not in ('voided', 'superseded') where l.agency_id = $1 and l.member_id = $2 and l.deleted_at is null and l.voided_at is null and l.calendar_event_id is not null and c.id <> $3 and c.id is distinct from $4`, [ctx.agency.id, claim.member_id, claim.id, claim.original_claim_id ?? null])).map((r) => r.id));
  for (const [i, line] of lines.entries()) {
    const c = classes.find((x) => x.event_id === String(line.calendar_event_id ?? '')); if (!c) continue; out.byLine.set(String(line.id), c); const of = `The class on ${usDay(c.on)}`;
    if (c.invoice === null || c.units === null) out.problems.push({ code: 'county_undecided', line: i + 1, county_id: c.county_id, message: `${of} has no decision on units and invoice. Record it on the county referral.` });
    else if (!c.invoice) out.problems.push({ code: 'county_not_invoiced', line: i + 1, county_id: c.county_id, message: `${of} isn't billed on the county invoice. Remove charge ${String(line.number)} from this claim, or change the county referral.` });
    else if (c.units !== Number(line.units ?? 0)) out.problems.push({ code: 'county_units', line: i + 1, county_id: c.county_id, message: `${of} used ${count(c.units, 'unit')} on the county referral and has ${count(Number(line.units ?? 0), 'unit')} on charge ${String(line.number)}.` });
  }
  const here = await belongsHere(ctx, claim, from, to); const onLines = new Set([...out.byLine.values()].map((c) => c.event_id));
  for (const c of classes) {
    if (c.invoice !== true || onLines.has(c.event_id) || charged.has(c.event_id) || !here(c.on)) continue;
    // An amount comes only from a charge. A class that the county pays, also a missed one, needs one.
    if (Number(c.units) > 0) out.problems.push({ code: 'county_no_charge', county_id: c.county_id, message: `The class on ${usDay(c.on)} goes on the invoice with ${count(Number(c.units), 'unit')} and has no charge on this claim.` }); else out.listed.push(c);
  }
  return out;
}

export const attendanceWord = (c: CountyClass | undefined): string => (!c || CAME(c.attendance) ? 'Attended' : c.attendance === 'excused' ? 'Excused' : c.attendance === 'absent' ? 'Absent' : 'Not marked');

/** Classes that the county pays by unit and that have no charge yet, also missed ones. Who is in a domestic violence group is named only to people with that permission; for others they are counted. */
export async function classesWithoutCharge(ctx: Ctx, from: string, to: string): Promise<{ classes: Row[]; classes_hidden: number }> {
  const params: unknown[] = [ctx.agency.id, from, to]; const open = mine(ctx, 'member', 's.member_id', params);
  const all = await openTags('billing', () => query<Row & { service: string }>(
    `select e.sensitive_tags, e.kind, s.id, s.event_id, s.on_date::text as date, s.member_id, concat_ws(', ', m.last_name, m.first_name) as member, coalesce(e.title, s.title) as title, s.units::float as units, c.service, c.program_id, c.payer_id, c.episode_id, e.staff_id, u.name as staff, x->>'attendance' as attendance
       from county_session s join o_county_authorization c on c.id = s.county_authorization_id and c.agency_id = s.agency_id join o_member m on m.id = s.member_id and m.deleted_at is null join o_calendar_event e on e.id = s.event_id and e.deleted_at is null left join "user" u on u.id = e.staff_id
       left join lateral (select r.value as x from jsonb_array_elements(coalesce(e.roster, '[]'::jsonb)) r where r.value->>'member_id' = s.member_id::text limit 1) r on true
      where s.agency_id = $1 and s.invoice is true and s.units > 0 and s.on_date between $2::date and $3::date
        and not exists (select 1 from o_service_line l where l.agency_id = s.agency_id and l.member_id = s.member_id and l.calendar_event_id = s.event_id and l.deleted_at is null and l.voided_at is null) and ${open}
      order by s.on_date limit 500`, params));
  const classes = ctx.can('dv.roster') ? all : all.filter((x) => !DV.includes(x.service)); return { classes: classes.map(({ sensitive_tags, kind, ...x }) => ({ ...x, title: titleFor({ title: x.title, sensitive_tags, kind, member_id: x.member_id, id: x.event_id }), attendance: attendanceWord(x as unknown as CountyClass) })), classes_hidden: all.length - classes.length };
}

/** The invoice each class of a member went on, for the county's evidence report: class to invoice number. */
export async function countyInvoiceNumbers(agencyId: string, memberIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>(); if (!memberIds.length) return out;
  const sent = await query<{ member_id: string; file_content: string | null }>(`select c.member_id::text, s.file_content from o_claim_submission s join o_claim c on c.id = s.claim_id and c.deleted_at is null where s.agency_id = $1 and s.deleted_at is null and s.route = 'invoice' and s.status <> 'withdrawn' and c.status not in ('voided', 'superseded') and c.member_id = any($2::uuid[]) order by s.created_at`, [agencyId, memberIds]);
  for (const s of sent) { if (!s.file_content) continue; const kept = JSON.parse(s.file_content) as { classes?: string[]; administrative?: Record<string, unknown> }; for (const id of kept.classes ?? []) out.set(`${s.member_id}:${id}`, String(kept.administrative?.['Invoice Number'] ?? '')); }
  return out;
}
