// Files the agency sends to a plan: the ECM Return Transmission File, the Initial Outreach Tracker
// and the Community Supports Return Transmission File. Each is built for a period from what staff
// recorded (episodes, outreach attempts, notes, referral status, closure reasons), checked against
// DHCS's layout, reviewed and approved by people, then written in the plan's packaging, kept with
// its fingerprint and sent once. A change after sending is a new version linked to the one before.
import { matchKey } from '../../db/tags.js';
import { levelsOf } from './keys.js';
import { sealedJson } from '../../platform/sealed-tables.js';
import { REVEAL } from '../../platform/confidential-address.js';
import { notTakingPart } from '../casework/engagement.js';
import { memberReach } from '../members/contact-use.js';
import { closeTask } from '../clinical/common.js';
import { count, usDays } from '../../lib/words.js';
import { isEcmSql } from '../casework/program-rules.js';
import { entriesOf, entriesToReport, markReported, type StatusEntry } from '../intake/loop.js';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { enrollmentGaps } from '../casework/gates.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound, fits } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { BEGINS_ON, contactsOf, ecmCases } from './contacts.js';
import { checkProfile, fileNameFor, isoToStatewide, packagingOf, writePlanFile, type FilePackaging, type Profile } from './packaging.js';
import { editionToday, isPractice, profileWith, requireProfile, toProfile } from './profiles.js';
import { codesOf, col, columnsOf, FILE_NAMES, type FileKind } from './schema.js';
import { getSettings, logEvent, todayIn, type ExchangeSettings } from './settings.js';
import { flagsOf, UNKNOWN_FLAG } from './populations.js';
import { sameAsBefore, syncGapTasks, warningGroups, type AcceptedWarning } from './report.js';
import { assertPlanFilesOpen, dropSends, sendWhenMade } from './send.js';
import { keepFile } from './store.js';
import { validateRows, type Problem, type Row } from './validate.js';
import { createHash } from 'node:crypto';
import { limitsAbout, planLimitWords } from '../compliance/limits.js';

/** The file left the agency; what the plan said comes after. */
export const SENT = ['sent', 'acknowledged', 'accepted', 'rejected'];
export type OutboundKind = 'ECM_RTF' | 'OUTREACH' | 'CS_RTF';
export const isOutboundKind = (value: unknown): value is OutboundKind => value === 'ECM_RTF' || value === 'OUTREACH' || value === 'CS_RTF';

export interface Link { object: string; id: string; label: string }
export interface OutProblem extends Problem { fix?: Link | { path: string; label: string } | null }
export interface Hint { message: string; fix?: OutProblem['fix']; level?: 'error' | 'warning'; /** Several columns with one cause: said once, under this name. */ once?: string }
/** `held`: a changed address or phone that is not put in the file by itself, as a fingerprint, so that a decision about it ends when it changes again. */
interface Built { held?: string; entries?: string[]; key: string; memberId: string | null; memberLabel: string; values: Row; extras: Record<string, string>; links: Link[]; hints: Record<string, Hint>; notes: OutProblem[] }
export interface StoredRow {
  id: string; file_id: string; row_index: number; values: Row; extras: Record<string, string>; problems: OutProblem[]; row_key: string | null; member_id: string | null; member_label: string | null;
  overrides: Record<string, { value: string; reason: string; by: string; byName: string; at: string; fingerprint?: string }>; links: Link[]; excluded: boolean; excluded_reason: string | null; result: { hints?: Record<string, Hint>; notes?: OutProblem[]; entries?: string[]; held?: string | null } | null;
}

const R = (label: string) => col('ECM_RTF', label);
const O = (label: string) => col('OUTREACH', label);
const C = (label: string) => col('CS_RTF', label);
const digits = (value: unknown) => String(value ?? '').replace(/\D/g, '').replace(/^1(?=\d{10}$)/, '');
const day = (value: unknown): string => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').slice(0, 10));
const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : typeof value === 'string' && value.startsWith('{') ? value.slice(1, -1).split(',').filter(Boolean) : []);
const SETTINGS_FIX = { path: '/exchange?view=setup&tab=rules', label: 'File rules' };

interface BuildContext { ctx: Ctx; payer: RecordRow; profile: Profile; settings: ExchangeSettings; periodStart: string; periodEnd: string; today: string }

function ageOn(dob: string, on: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dob)) return null;
  let age = Number(on.slice(0, 4)) - Number(dob.slice(0, 4));
  if (on.slice(5) < dob.slice(5)) age -= 1;
  return age;
}

/** The latest row the plan sent about each member (by the key of the Medi-Cal ID), to tell what is new since then. */
async function latestMifRows(b: BuildContext): Promise<Map<string, Row>> {
  const rows = await query<{ row_key: string; values: Row }>(
    `select distinct on (r.row_key) r.row_key, r."values" from exchange_file_row r join o_exchange_file f on f.id = r.file_id
      where f.agency_id = $1 and f.kind = 'MIF' and f.payer_id = $2 and f.status = 'applied' and f.deleted_at is null and r.row_key is not null
      order by r.row_key, f.created_at desc`, [b.ctx.agency.id, b.payer.id]);
  return new Map(rows.map((r) => [r.row_key, r.values]));
}

function agencyColumns(b: BuildContext, ids: { name: string; npi: string; phone: string; produced: string; period: string }, hints: Record<string, Hint>): Row {
  const agency = b.ctx.agency;
  const fix = { path: '/setup', label: 'Agency profile' };
  if (!agency.npi) hints[ids.npi] = { message: 'The agency’s NPI is not filled in.', fix };
  if (!digits(agency.phone)) hints[ids.phone] = { message: 'The agency’s phone number is not filled in.', fix };
  return {
    [ids.produced]: isoToStatewide(b.today), [ids.period]: `${isoToStatewide(b.periodStart)}.${isoToStatewide(b.periodEnd)}`,
    [ids.name]: agency.legal_name || agency.name, [ids.npi]: agency.npi ?? '', [ids.phone]: digits(agency.phone),
  };
}

interface LoopIds { status: string; date: string; reason: string }
const STATUS_NAME: Record<string, string> = { pending: 'Pending', accepted: 'Accepted', declined: 'Declined', outreach_initiated: 'Outreach Initiated', loop_closed: 'Referral Loop Closed' };
const loopValues = (b: BuildContext, ids: LoopIds, e: StatusEntry): Row => ({ [ids.status]: (b.settings.crosswalks.referralStatus as Record<string, string>)[e.status] ?? '', [ids.date]: isoToStatewide(e.on_date), [ids.reason]: ['loop_closed', 'declined'].includes(e.status) ? e.closure_reason ?? '' : '' });

/** Declined may go without a reason, but the plan expects one: the check says so before the file leaves (EXCH-139). */
const reasonNotes = (ids: LoopIds, e: StatusEntry, referral: unknown): OutProblem[] => (e.status === 'declined' && !e.closure_reason ? [{ row: 0, column: ids.reason, label: null, level: 'warning', code: 'declined_without_reason', message: 'The referral was declined without a closure reason. Add the reason, or send it without one.', fix: { object: 'referral', id: String(referral), label: 'Referral' } }] : []);

/** The referral statuses staff recorded and the plan has not been told of. Nothing is assumed: with no entry the cells stay empty and say why. */
async function referralColumns(b: BuildContext, ids: LoopIds, e: Record<string, unknown>, entries: Map<string, StatusEntry[]>, episodeLink: Link, hints: Record<string, Hint>): Promise<{ values: Row; used: string[]; more: StatusEntry[]; notes: OutProblem[] }> {
  const empty = { [ids.status]: '', [ids.date]: '', [ids.reason]: '' }; const say = (hint: Hint) => { hints[ids.status] = hint; hints[ids.date] = hint; };
  if (!e.referral_id) { say({ level: 'warning', message: 'No referral is linked to this episode, so there is no referral status to report.', fix: episodeLink }); return { values: empty, used: [], more: [], notes: [] }; }
  const fix: Link = { object: 'referral', id: String(e.referral_id), label: 'Referral' }; const [first, ...more] = entries.get(String(e.referral_id)) ?? [];
  if (first) return { values: loopValues(b, ids, first), used: [first.id], more, notes: reasonNotes(ids, first, e.referral_id) };
  const past = (await entriesOf(b.ctx.agency.id, String(e.referral_id))).filter((x) => !x.replaced); const last = past.at(-1);
  if (last?.source === 'plan') say({ level: 'warning', message: 'The plan closed this referral when it denied the service, so no status is reported back.', fix });
  else if (last && b.settings.repeatReferralStatus[String(b.payer.id)]) return { values: loopValues(b, ids, last), used: [], more: [], notes: reasonNotes(ids, last, e.referral_id) };
  else if (last) say({ level: 'warning', message: `No new referral status in this period. The last one, ${STATUS_NAME[last.status]} on ${usDays(String(last.on_date))}, was already reported.`, fix });
  else say({ message: 'No referral status is recorded (Accepted, Declined, Pending, Outreach Initiated or Referral Loop Closed).', fix });
  return { values: empty, used: [], more: [], notes: [] };
}
/** Each further status of the period is a row of its own (guidance p. 32, Table 13). Contacts are counted on the first row only. */
const furtherRows = (b: BuildContext, ids: LoopIds, base: Built, more: StatusEntry[], counts: string[], referral: unknown): Built[] => more.map((e) => ({
  ...base, held: undefined, key: `${base.key}:status:${e.id}`, entries: [e.id], hints: Object.fromEntries(Object.entries(base.hints).filter(([c]) => c !== ids.status && c !== ids.date && c !== ids.reason)), notes: reasonNotes(ids, e, referral), values: { ...base.values, ...loopValues(b, ids, e), ...Object.fromEntries(counts.map((c) => [c, '0'])) },
}));

async function extrasFor(b: BuildContext, kind: OutboundKind, e: Record<string, unknown>): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const extra of packagingOf(b.profile, kind).extraColumns ?? []) {
    if (!extra.header) continue;
    const source = extra.source ?? '';
    out[extra.header] = source === 'member.cin' ? String(e.cin ?? e.plan_member_id ?? '') : source === 'member.first_name' ? String(e.first_name ?? '') : source === 'member.last_name' ? String(e.last_name ?? '')
      : source === 'member.date_of_birth' ? isoToStatewide(e.dob) : source === 'member.mrn' ? String(e.mrn ?? '') : source === 'authorization.plan_reference' ? String(e.auth_reference ?? '')
      : source === 'agency.tax_id' ? String(b.ctx.agency.tax_id ?? '') : source === 'agency.npi' ? String(b.ctx.agency.npi ?? '') : source === 'care_manager.email' ? String(e.cm_email ?? '') : '';
  }
  return out;
}

const EPISODE_SQL = (program: string) => `
  select e.id, ${BEGINS_ON} as begins_on, e.number, e.stage, e.engagement_status, e.engagement_status_date, e.populations_confirmed, e.population_flags, e.enrolled_on, e.benefit_start, e.benefit_end, e.closing_started_on, e.closed_on, e.closure_reason, e.not_enrolled_reason, e.cs_discontinue_code, e.tr_household_code, e.tr_pof_code,
         e.care_manager_id, e.referral_id, e.program_id, e.custom as e_custom, p.name as program_name,
         m.id as member_id, m.first_name, m.last_name, m.cin, m.plan_member_id, m.mrn, to_char(m.date_of_birth, 'YYYY-MM-DD') as dob, m.phone, m.street, m.unit, m.city, m.zip, m.state, m.safety_hold, m.confidential_address, m.confidential_phone, m.no_fixed_address, m.housing_status, m.household_size, m.custom as m_custom,
         u.name as cm_name, u.email as cm_email, (select sa.phone from staff_account sa where sa.agency_id = m.agency_id and sa.user_id = u.id limit 1) as cm_phone,
         (select a.plan_reference from o_authorization a where a.member_id = m.id and a.payer_id = e.payer_id and a.deleted_at is null and a.plan_reference is not null order by a.start_date desc nulls last limit 1) as auth_reference
    from o_episode e join o_member m on m.id = e.member_id join o_program p on p.id = e.program_id
    left join "user" u on u.id = e.care_manager_id
   where e.agency_id = $1 and e.deleted_at is null and m.deleted_at is null and ${program} and e.payer_id = $2
     and (e.closed_on is null or e.closed_on >= $3::date) and ${BEGINS_ON} <= $4::date
   order by m.last_name, m.first_name, e.created_at`;
/** The ECM cases a file of this period is about, one per row. */
export const ecmCasesFor = async (agencyId: string, payerId: string, from: string, to: string) => openTags('plan and state figures', async () => ecmCases(agencyId, await query<Record<string, unknown>>(EPISODE_SQL(isEcmSql('p')), [agencyId, payerId, from, to])));

/** Members the plan assigned in its member files who have no ECM episode yet: DHCS wants a row for every assigned
 *  member, including those still waiting for outreach (engagement 1) and those the plan marked Termed in the period. */
const ASSIGNED_SQL = `
  with files as (
    select f.id, f.created_at, f.period_start, f.period_end, coalesce(f.scope, 'full') as scope from o_exchange_file f
     where f.agency_id = $1 and f.payer_id = $2 and f.kind = 'MIF' and f.direction = 'inbound' and f.status = 'applied' and f.deleted_at is null
       and coalesce(f.period_start, agency_day(f.agency_id, f.created_at)) <= $4::date),
  -- The current roster: the latest full list, plus members added by additions files received after it.
  roster as (
    select * from files where created_at >= coalesce((select max(created_at) from files where scope = 'full'), '-infinity'::timestamptz)),
  latest as (
    select distinct on (r.member_id) r.member_id, r.record_type, f.period_start, f.period_end, r.file_id
      from exchange_file_row r join roster f on f.id = r.file_id
     where r.member_id is not null and r.applied_at is not null
     order by r.member_id, f.created_at desc, r.row_index)
  select null::uuid as id, null::text as number, 'referral' as stage, null::text as engagement_status, null::date as engagement_status_date, null::text[] as populations_confirmed,
         null::date as enrolled_on, null::date as benefit_start, null::date as benefit_end, null::date as closing_started_on, null::date as closed_on, null::text as closure_reason,
         m.care_manager_id, rf.id as referral_id, null::uuid as program_id, '{}'::jsonb as e_custom, null::text as program_name,
         m.id as member_id, m.first_name, m.last_name, m.cin, m.plan_member_id, m.mrn, to_char(m.date_of_birth, 'YYYY-MM-DD') as dob, m.phone, m.street, m.unit, m.city, m.zip, m.state, m.safety_hold, m.confidential_address, m.confidential_phone, m.no_fixed_address, m.housing_status, m.household_size, m.custom as m_custom,
         u.name as cm_name, u.email as cm_email, (select sa.phone from staff_account sa where sa.agency_id = m.agency_id and sa.user_id = u.id limit 1) as cm_phone,
         (select a.plan_reference from o_authorization a where a.member_id = m.id and a.payer_id = $2 and a.deleted_at is null and a.plan_reference is not null order by a.start_date desc nulls last limit 1) as auth_reference,
         l.record_type
    from latest l join o_member m on m.id = l.member_id and m.deleted_at is null
    left join lateral (select * from o_referral x where x.member_id = m.id and x.payer_id = $2 and x.deleted_at is null order by x.created_at desc limit 1) rf on true
    left join "user" u on u.id = m.care_manager_id
   -- A member Termed in this period gets their final row; one Termed before it is gone. (Someone the plan marks Termed who
   -- was never assigned here is not set up at all, so never appears.)
   where (l.record_type is distinct from 'Termed' or coalesce(l.period_end, $3::date) >= $3::date)
     and not exists (select 1 from o_episode e join o_program p on p.id = e.program_id where e.member_id = m.id and e.payer_id = $2 and e.deleted_at is null and ${isEcmSql('p')}
                       and (e.closed_on is null or e.closed_on >= $3::date))
   order by m.last_name, m.first_name`;

/** Members whose address or phone changed on their record in the period. */
async function changedContact(b: BuildContext, memberIds: string[]): Promise<{ address: Set<string>; phone: Set<string> }> {
  const rows = memberIds.length ? await query<{ id: string; address: boolean; phone: boolean }>(
    `select record_id as id, bool_or(changes ?| array['street','unit','city','zip']) as address, bool_or(changes ? 'phone') as phone from audit_log
      where agency_id = $1 and object = 'member' and record_id = any($2::text[]) and action = 'update' and agency_day($1, at) between $3::date and $4::date group by 1`, [b.ctx.agency.id, memberIds, b.periodStart, b.periodEnd]) : [];
  return { address: new Set(rows.filter((x) => x.address).map((x) => x.id)), phone: new Set(rows.filter((x) => x.phone).map((x) => x.id)) };
}

/** The key of a decision about protected contact details among a row's decisions. It is no column of the file. */
export const HELD = 'protected_contact';
const heldFingerprint = (m: Record<string, unknown>, address: boolean, phone: boolean) => createHash('sha256').update(JSON.stringify([String(m.member_id ?? m.id), address && [m.street, m.unit, m.city, m.zip], phone && digits(m.phone)])).digest('hex');

async function buildEcmRtf(b: BuildContext): Promise<Built[]> {
  const tzName = b.ctx.agency.timezone || 'America/Los_Angeles';
  const cases = await ecmCasesFor(b.ctx.agency.id, String(b.payer.id), b.periodStart, b.periodEnd); const caseOf = new Map(cases.map((c) => [String(c.episode.id), c]));
  const episodes = [
    ...cases.map((c) => c.episode),
    ...await query<Record<string, unknown>>(ASSIGNED_SQL, [b.ctx.agency.id, b.payer.id, b.periodStart, b.periodEnd]),
  ].sort((x, y) => `${String(x.last_name)} ${String(x.first_name)}`.localeCompare(`${String(y.last_name)} ${String(y.first_name)}`));
  const contacts = await contactsOf(b.ctx.agency.id, tzName, cases, b.periodStart, b.periodEnd);
  const mif = await latestMifRows(b);
  const referrals = episodes.flatMap((e) => { const all = caseOf.get(String(e.id))?.referrals ?? []; return all.length ? all : e.referral_id ? [String(e.referral_id)] : []; });
  const statuses = await entriesToReport(b.ctx.agency.id, [...new Set(referrals)], b.periodEnd, { kind: 'ECM_RTF', payerId: String(b.payer.id), periodStart: b.periodStart });
  // Two cases in one row bring the statuses of both referrals, in the order of their dates.
  for (const c of cases) if (c.referrals.length > 1) statuses.set(String(c.episode.referral_id), c.referrals.flatMap((id) => statuses.get(id) ?? []).sort((x, y) => x.on_date.localeCompare(y.on_date)));
  const moved = await changedContact(b, episodes.map((e) => String(e.member_id)));
  const x = b.settings.crosswalks;
  const out: Built[] = [];

  for (const e of episodes) {
    const hints: Record<string, Hint> = {};
    const extraNotes: OutProblem[] = [];
    const memberLink: Link = { object: 'member', id: String(e.member_id), label: 'Member' };
    const episodeLink: Link = e.id ? { object: 'episode', id: String(e.id), label: `Episode ${String(e.number ?? '')}`.trim() }
      : e.referral_id ? { object: 'referral', id: String(e.referral_id), label: 'Referral' } : memberLink;
    const cin = String(e.cin ?? e.plan_member_id ?? '').toUpperCase();
    const plan = cin ? mif.get(matchKey(b.ctx.agency.id, 'cin', cin)) ?? null : null;
    const values: Row = {};
    const homeless = e.no_fixed_address === true || (x.homelessHousingStatuses as string[]).includes(String(e.housing_status ?? ''));
    // "Unknown" is never sent as "no" (PROG-035): a person records the housing status, or enters the value with a reason that stays on the file.
    const status = String(e.housing_status ?? ''); const housingKnown = homeless || (status ? status !== 'unknown' : Boolean(e.street));
    values[R('Member Homelessness Indicator')] = homeless ? '1' : housingKnown ? '0' : '';
    hints[R('Member Homelessness Indicator')] = { message: 'It is not known whether the member is homeless. Record the housing status or an address, or enter the value here with a reason.', fix: memberLink };

    // New means the member's record changed in the period, and is not what the plan itself last sent.
    const street = [e.street, e.unit].filter(Boolean).join(' ').trim();
    const planStreet = plan?.[col('MIF', 'Member Residential Address')] ?? '';
    const addressChanged = Boolean(street && moved.address.has(String(e.member_id)) && street.toLowerCase() !== planStreet.toLowerCase());
    // What the shared rule keeps back (modules/members/contact-use.ts) never goes out by itself: a person decides what the plan gets.
    const phone = digits(e.phone);
    const planPhone = plan?.[col('MIF', 'Member Primary Phone Number')] ?? '';
    const phoneChanged = Boolean(phone && moved.phone.has(String(e.member_id)) && phone !== planPhone);
    const reach = memberReach(e, 'plan_file'); const holdAddress = addressChanged && !reach.address; const holdPhone = phoneChanged && !reach.phone;
    const held = holdAddress || holdPhone ? heldFingerprint(e, holdAddress, holdPhone) : undefined;
    if (held) extraNotes.push({ row: 0, column: HELD, label: null, level: 'error', code: 'protected_contact', message: `The protected ${[holdAddress && 'address', holdPhone && 'phone number'].filter(Boolean).join(' and ')} changed in this period (${e.safety_hold === true ? 'safety hold' : 'confidential'}) and was left out of the file. Decide whether to send it to the plan.`, fix: null });
    values[R('Member New Address Indicator')] = addressChanged && !holdAddress ? '1' : '0';
    if (addressChanged && !holdAddress) {
      values[R('Member Residential Address')] = street;
      values[R('Member Residential City')] = String(e.city ?? '');
      values[R('Member Residential Zip Code')] = String(e.zip ?? '').slice(0, 5);
      for (const label of ['Member Residential City', 'Member Residential Zip Code']) hints[R(label)] = { message: 'The member’s new address has no city or ZIP code.', fix: memberLink };
    }
    values[R('Member New Phone Number Indicator')] = phoneChanged && !holdPhone ? '1' : '0';
    if (phoneChanged && !holdPhone) values[R('Member Primary Phone Number')] = phone;

    // Populations of focus the agency found that the plan had not flagged. Before enrollment nothing has been assessed.
    const assessed = ['enrolled', 'closing', 'closed'].includes(String(e.stage)) && Boolean(e.enrolled_on);
    const age = ageOn(String(e.dob ?? ''), b.periodEnd);
    const map = (age !== null && age < 21 ? x.populationToRtf.child : x.populationToRtf.adult) as Record<string, string>;
    // Yes, no or not recorded, for each of the state's flags. What nobody recorded is never sent as No: the row waits for an answer (or an approved decision).
    const ours = flagsOf(e, age, map); const open: string[] = [];
    for (const [rtfColumn, mifColumn] of Object.entries(x.rtfPopulationFromMif as Record<string, string>)) {
      const answer = ours[rtfColumn]; values[rtfColumn] = !assessed ? 'NA' : plan?.[mifColumn] === '1' ? '0' : answer === 'yes' ? '1' : answer === 'no' ? '0' : ''; if (!values[rtfColumn]) open.push(rtfColumn);
    }
    for (const id of open) hints[id] = { message: `${open.length} not recorded as Yes or No on the episode.`, fix: episodeLink, once: 'Populations of focus' };

    const enrolled = Boolean(e.enrolled_on);
    // The first billable ECM service, from the signed record. A start date entered before this agency's records began is kept.
    const of = caseOf.get(String(e.id)); const start = of?.benefitStart ?? '';
    values[R('ECM Benefit Start Date (MM/DD/YYYY)')] = isoToStatewide(start);
    let engagement = '';
    if (e.stage === 'closed' || (e.stage === 'closing' && !enrolled)) {
      const closedRule = x.ecmEngagementWhenClosed as { enrolled: string; declinedReasons: string[]; declined: string };
      const why = notTakingPart(e);
      engagement = enrolled ? closedRule.enrolled : why === 'excluded' ? '5' : why === 'declined' || closedRule.declinedReasons.includes(String(e.closure_reason ?? '')) ? closedRule.declined : '';
      if (!engagement) hints[R('Status of Member Engagement')] = { message: 'This episode closed before enrollment, and the reason doesn’t show whether the member declined (4) or was excluded (5). Record why under Closure.', fix: episodeLink };
    } else if (!e.id) engagement = '1';
    else if (!enrolled && notTakingPart(e)) engagement = notTakingPart(e) === 'excluded' ? '5' : '4';
    else engagement = (x.ecmEngagementByStage as Record<string, string>)[String(e.stage)] ?? '';
    values[R('Status of Member Engagement')] = engagement;
    if (!start) {
      hints[R('ECM Benefit Start Date (MM/DD/YYYY)')] = engagement === '3'
        ? { level: 'warning', message: 'The member is enrolled but no billable ECM service is signed yet, so there is no start date.', fix: episodeLink }
        : { level: 'warning', message: 'DHCS lists the ECM benefit start date as required on every row, but this member has not started ECM, so there is no date. Ask the plan what it wants in this case; the cell is left blank.', fix: null };
    }
    const end = day(e.benefit_end) || (e.stage === 'closed' && enrolled ? day(e.closed_on) : '');
    values[R('ECM Benefit End Date (Disenrollment Date as MM/DD/YYYY)')] = isoToStatewide(end);

    values[R('ECM Lead Care Manager Name')] = String(e.cm_name ?? '');
    if (!e.cm_name) hints[R('ECM Lead Care Manager Name')] = { message: 'No lead care manager is assigned to this episode.', fix: episodeLink };
    const staffPhone = digits(e.cm_phone); const cmPhone = staffPhone || digits(b.ctx.agency.phone);
    values[R('ECM Lead Care Manager Phone Number')] = cmPhone.length === 10 ? cmPhone : '0000000000';
    if (!staffPhone && e.cm_name) extraNotes.push({ row: 0, column: R('ECM Lead Care Manager Phone Number'), label: 'ECM Lead Care Manager Phone Number', level: 'warning', code: 'agency_phone', message: cmPhone.length === 10 ? `No work phone is saved for ${String(e.cm_name)}, so the agency’s main number is used.` : `No work phone is saved for ${String(e.cm_name)} or the agency, so 0000000000 (not available) is used.`, fix: { path: '/workforce/staff', label: 'Staff' } });

    if (e.stage === 'closing' || e.stage === 'closed') {
      values[R('Recommendation for Discontinuation Date (MM/DD/YYYY)')] = isoToStatewide(day(e.closing_started_on) || day(e.closed_on));
      values[R('Discontinuation Reason Code')] = String(e.closure_reason ?? '');
      if (!e.closure_reason) hints[R('Discontinuation Reason Code')] = { message: 'Services are ending but no reason is recorded on the episode.', fix: episodeLink };
    }

    const interaction = x.interactionMethod as Record<string, string>;
    const outreach = x.outreachMethod as Record<string, string>;
    const mine = of ? contacts.filter((c) => of.ids.includes(c.episode_id)) : []; const counted = mine.filter((c) => !c.why);
    const noteCount = (kind: string) => String(counted.filter((c) => c.kind === 'note' && interaction[c.method ?? ''] === kind).length);
    const attemptCount = (kind: string) => String(counted.filter((c) => c.kind === 'attempt' && outreach[c.method ?? ''] === kind).length);
    values[R('Number of ECM interactions the Member received during the reporting period: ECM In Person')] = noteCount('in_person');
    values[R('Number of ECM interactions the Member received during the reporting period: ECM Phone/Telehealth')] = noteCount('remote');
    values[R('Number of ECM interactions the Member received during the reporting period: ECM Outreach In Person')] = attemptCount('In-Person');
    values[R('Number of ECM interactions the Member received during the reporting period: ECM Outreach Telephonic/Electronic')] = attemptCount('Telephonic/electronic');
    const uncounted = counted.filter((c) => !(c.kind === 'note' ? interaction : outreach)[c.method ?? '']).length;
    // Outreach is counted from the attempts. An outreach note without an attempt beside it is in no count: staff can still record the attempt.
    const early = mine.filter((c) => c.kind === 'note' && (c.why === 'outreach' || c.why === 'before_start') && !mine.some((o) => o.kind === 'attempt' && o.date === c.date)); const late = mine.filter((c) => c.why === 'after_end');
    const name = (cs: typeof mine) => cs.map((c) => (c.number ? `${c.number} on ${isoToStatewide(c.date)}` : isoToStatewide(c.date))).join(', ');
    if (early.length) extraNotes.push({ row: 0, column: null, label: null, level: 'warning', code: 'outreach_not_recorded', message: `${count(early.length, 'note')} (${name(early)}) ${early.length === 1 ? 'is outreach (the contact came before ECM started) and has' : 'are outreach (the contacts came before ECM started) and have'} no outreach attempt, so ${early.length === 1 ? 'it is' : 'they are'} not counted. Record the attempt on the case.`, fix: episodeLink });
    if (late.length) extraNotes.push({ row: 0, column: null, label: null, level: 'warning', code: 'after_end', message: `${count(late.length, 'contact')} (${name(late)}) ${late.length === 1 ? 'is' : 'are'} dated after ECM ended and not counted. Check the closing date or the date of the contact.`, fix: episodeLink });
    if (of?.alsoOpen.length) extraNotes.push({ row: 0, column: null, label: null, level: 'warning', code: 'two_cases', message: `This member has ${of.alsoOpen.length + 1} open ECM cases (${[e, ...of.alsoOpen].map((x) => String(x.number ?? '')).join(', ')}). The plan gets one row with the contacts of all. Close the case that is not needed.`, fix: { object: 'episode', id: String(of.alsoOpen[0]!.id), label: `Episode ${String(of.alsoOpen[0]!.number ?? '')}`.trim() } });
    // A member reported as enrolled must have what enrollment needs on file (the same gate as the episode's stage):
    // the file reflects verified facts only.
    if (['enrolled', 'closing'].includes(String(e.stage)) && e.id) {
      const gaps = await enrollmentGaps(query, b.ctx.agency.id, e, String(e.enrolled_on ?? b.periodEnd).slice(0, 10));
      for (const gap of gaps) extraNotes.push({ row: 0, column: null, label: null, level: 'error', code: 'enrollment_unsupported', message: `Reported as enrolled, but ${gap.replace(/ \(.*\)$/, '')}.`, fix: episodeLink });
    }
    if (uncounted) extraNotes.push({ row: 0, column: null, label: null, level: 'warning', code: 'uncounted', message: `${uncounted} contact${uncounted === 1 ? '' : 's'} in the period used a method the file has no column for (the state takes only in person or telephone and electronic contact, so mail is left out, as is a contact through a provider or family that does not say how it took place) and ${uncounted === 1 ? 'is' : 'are'} not counted.`, fix: episodeLink });

    Object.assign(values, agencyColumns(b, { name: R('ECM Provider Name'), npi: R('ECM Provider National Provider Identifier (NPI)'), phone: R('ECM Provider Phone Number'), produced: R('Member Information Return Transmission File Production Date (MM/DD/YYYY)'), period: R('Member Information Return Transmission File Reporting Period') }, hints));
    const loopIds = { status: R('Referral Status'), date: R('Date of Referral Status (MM/DD/YYYY)'), reason: R('Reason for Referral Loop Closure') };
    const loop = await referralColumns(b, loopIds, e, statuses, episodeLink, hints); Object.assign(values, loop.values); extraNotes.push(...loop.notes);

    out.push({ key: e.id ? `episode:${String(e.id)}` : `member:${String(e.member_id)}`, memberId: String(e.member_id), memberLabel: `${String(e.last_name)}, ${String(e.first_name)}`, values, extras: await extrasFor(b, 'ECM_RTF', e), links: [episodeLink, memberLink], hints, notes: extraNotes, entries: loop.used, held });
    out.push(...furtherRows(b, loopIds, out.at(-1)!, loop.more, columnsOf('ECM_RTF').filter((c) => c.label.startsWith('Number of ECM interactions')).map((c) => c.id), e.referral_id));
  }
  return out;
}

async function buildOutreach(b: BuildContext): Promise<Built[]> {
  const tz = b.ctx.agency.timezone || 'America/Los_Angeles';
  const rows = await query<Record<string, unknown>>(
    `select o.id, o.method, o.staff_id, to_char((o.attempted_at at time zone $5)::date, 'YYYY-MM-DD') as attempted_on, e.id as episode_id, e.number as episode_number,
            m.id as member_id, m.first_name, m.last_name, m.cin, m.plan_member_id, m.mrn, to_char(m.date_of_birth, 'YYYY-MM-DD') as dob, u.name as staff_name, coalesce(o.staff_classification, sa.staff_classification) as classification
       from o_outreach_attempt o join o_episode e on e.id = o.episode_id join o_program p on p.id = e.program_id join o_member m on m.id = o.member_id left join "user" u on u.id = o.staff_id left join staff_account sa on sa.user_id = o.staff_id and sa.agency_id = o.agency_id
      where o.agency_id = $1 and o.deleted_at is null and e.deleted_at is null and ${isEcmSql('p')} and e.payer_id = $2 and coalesce(o.not_billable_reason, '') <> 'no_contact_consent' and coalesce(o.method, '') <> 'mass'
        and (o.attempted_at at time zone $5)::date between $3::date and $4::date
        and (e.enrolled_on is null or (o.attempted_at at time zone $5)::date <= e.enrolled_on)
        and not exists (select 1 from o_outreach_attempt x where x.corrects_id = o.id and x.deleted_at is null)
      order by o.attempted_at, m.last_name`, [b.ctx.agency.id, b.payer.id, b.periodStart, b.periodEnd, tz]);
  const methods = b.settings.crosswalks.outreachMethod as Record<string, string>;
  const out: Built[] = [];
  for (const o of rows) {
    const hints: Record<string, Hint> = {};
    const memberLink: Link = { object: 'member', id: String(o.member_id), label: 'Member' };
    const attemptLink: Link = { object: 'outreach_attempt', id: String(o.id), label: 'Outreach attempt' };
    const cin = String(o.cin ?? o.plan_member_id ?? '').toUpperCase();
    if (!cin) hints[O('Member Client Index Number (CIN)')] = { message: 'The member has no Medi-Cal ID (CIN) on file.', fix: memberLink };
    const type = o.classification === 'clinical' ? '1' : o.classification === 'non_clinical' ? '2' : '';
    if (!type) hints[O('Provider Type')] = { message: o.staff_name ? `${String(o.staff_name)}’s clinical or non-clinical staff type isn’t recorded.` : 'No staff member is recorded on this outreach attempt.', fix: o.staff_name ? { path: '/workforce/staff', label: 'Staff' } : attemptLink };
    const method = methods[String(o.method)] ?? '';
    if (!method) hints[O('Outreach Attempt Method')] = { message: `Contact method “${String(o.method)}” isn’t in person, phone, or electronic. Exclude this attempt or correct the method.`, fix: attemptLink };
    out.push({
      key: `attempt:${String(o.id)}`, memberId: String(o.member_id), memberLabel: `${String(o.last_name)}, ${String(o.first_name)}`,
      values: { [O('Member Client Index Number (CIN)')]: cin, [O('Provider Type')]: type, [O('Date of Outreach Attempt (MM/DD/YYYY)')]: isoToStatewide(o.attempted_on), [O('Outreach Attempt Method')]: method },
      extras: await extrasFor(b, 'OUTREACH', o), links: [attemptLink, memberLink, { object: 'episode', id: String(o.episode_id), label: `Episode ${String(o.episode_number ?? '')}`.trim() }], hints, notes: [],
    });
  }
  return out;
}

async function buildCsRtf(b: BuildContext): Promise<Built[]> {
  const episodes = await query<Record<string, unknown>>(EPISODE_SQL("p.type = 'cs'"), [b.ctx.agency.id, b.payer.id, b.periodStart, b.periodEnd]);
  const serviceColumns = columnsOf('CS_RTF').filter((c) => c.format === 'ind1');
  const statuses = await entriesToReport(b.ctx.agency.id, episodes.flatMap((e) => (e.referral_id ? [String(e.referral_id)] : [])), b.periodEnd, { kind: 'CS_RTF', payerId: String(b.payer.id), periodStart: b.periodStart });
  const x = b.settings.crosswalks;
  const out: Built[] = [];
  for (const e of episodes) {
    const hints: Record<string, Hint> = {};
    const episodeLink: Link = { object: 'episode', id: String(e.id), label: `Episode ${String(e.number ?? '')}`.trim() };
    const memberLink: Link = { object: 'member', id: String(e.member_id), label: 'Member' };
    const values: Row = {};
    const cin = String(e.cin ?? e.plan_member_id ?? '').toUpperCase();
    values[C('Member Client Index Number (CIN)')] = cin;
    if (!cin) hints[C('Member Client Index Number (CIN)')] = { message: 'The member has no Medi-Cal ID (CIN) on file.', fix: memberLink };
    values[C('Member Last Name')] = String(e.last_name ?? '');
    values[C('Member First Name')] = String(e.first_name ?? '');
    values[C('Member Date of Birth (MM/DD/YYYY)')] = isoToStatewide(e.dob);

    // One row per service. The service comes from the program: set in settings, or a program named exactly like the service.
    const chosen = b.settings.csServiceByProgram[String(e.program_id)];
    const programName = String(e.program_name ?? '').trim().toLowerCase();
    const service = serviceColumns.find((c) => c.id === chosen) ?? serviceColumns.find((c) => c.label.split(': ').slice(1).join(': ').toLowerCase() === programName) ?? null;
    if (service) values[service.id] = '1';
    else for (const c of serviceColumns) hints[c.id] = { message: `Select the Community Support for the program “${String(e.program_name)}”.`, fix: SETTINGS_FIX, once: 'Community Support' };

    const start = day(e.benefit_start) || day(e.enrolled_on);
    const engagement = (x.csEngagementByStage as Record<string, string>)[String(e.stage)] ?? '';
    values[C('Community Supports Service Delivery Start Date (MM/DD/YYYY)')] = isoToStatewide(start);
    if (!start) {
      hints[C('Community Supports Service Delivery Start Date (MM/DD/YYYY)')] = engagement === '3'
        ? { message: 'The service is being delivered but its start date is not recorded.', fix: episodeLink }
        : { level: 'warning', message: 'DHCS lists the service start date as required on every row, but this service has not started, so there is no date. Ask the plan what it wants in this case; the cell is left blank.', fix: null };
    }
    values[C('Current Status of Member Engagement')] = engagement;
    const custom = (e.e_custom ?? {}) as Record<string, unknown>; // Older records kept these three in the agency's own fields.
    const pick = (listName: string, value: unknown) => (codesOf(listName).some((c) => c.code === String(value ?? '')) ? String(value) : '');
    if (engagement === '4') {
      // Community Supports has its own 16 discontinuation codes. The episode's ECM reason (15 codes) is a different list and is never translated.
      values[C('Discontinuation Reason Code')] = pick('cs_discontinue', e.cs_discontinue_code ?? custom.cs_discontinue_code);
      if (!values[C('Discontinuation Reason Code')]) hints[C('Discontinuation Reason Code')] = { message: 'Services ended. Select the Community Supports discontinuation reason on the episode (not the ECM closure reason).', fix: episodeLink };
      values[C('Community Supports Services End Date (MM/DD/YYYY)')] = isoToStatewide(day(e.benefit_end) || day(e.closed_on));
    }
    const loopIds = { status: C('Referral Status'), date: C('Date of Referral Status (MM/DD/YYYY)'), reason: C('Reason for Referral Loop Closure') };
    const loop = await referralColumns(b, loopIds, e, statuses, episodeLink, hints); Object.assign(values, loop.values);
    if (service?.label.endsWith('Transitional Rent')) {
      values[C('Household Size')] = pick('tr_household', e.tr_household_code ?? custom.tr_household_code);
      values[C('Transitional Rent Population of Focus (POF)')] = pick('tr_pof', e.tr_pof_code ?? custom.tr_pof_code);
      if (!values[C('Household Size')]) hints[C('Household Size')] = { message: 'Transitional Rent needs the household type. Choose it on the episode.', fix: episodeLink };
      if (!values[C('Transitional Rent Population of Focus (POF)')]) hints[C('Transitional Rent Population of Focus (POF)')] = { message: 'Transitional Rent needs the population of focus. Choose it on the episode.', fix: episodeLink };
    }
    Object.assign(values, agencyColumns(b, { name: C('Community Supports Provider Name'), npi: C('Community Supports Provider National Provider Identifier (NPI)'), phone: C('Community Supports Provider Phone Number'), produced: C('Community Supports Provider Return Transmission File Production Date (MM/DD/YYYY)'), period: C('Community Supports Provider Return Transmission File Reporting Period') }, hints));
    out.push({ key: e.id ? `episode:${String(e.id)}` : `member:${String(e.member_id)}`, memberId: String(e.member_id), memberLabel: `${String(e.last_name)}, ${String(e.first_name)}`, values, extras: await extrasFor(b, 'CS_RTF', e), links: [episodeLink, memberLink], hints, notes: loop.notes, entries: loop.used });
    out.push(...furtherRows(b, loopIds, out.at(-1)!, loop.more, [], e.referral_id));
  }
  return out;
}

const builders: Record<OutboundKind, (b: BuildContext) => Promise<Built[]>> = { ECM_RTF: buildEcmRtf, OUTREACH: buildOutreach, CS_RTF: buildCsRtf };

// ---------- checking ----------

export const effective = (row: { values: Row; overrides?: StoredRow['overrides'] }): Row => {
  const out: Row = { ...row.values };
  for (const [column, o] of Object.entries(row.overrides ?? {})) out[column] = o.value;
  delete out[HELD];
  for (const key of Object.keys(out)) if (out[key] === '') delete out[key];
  return out;
};

/** The pre-flight check for one row: DHCS's rules, with the reason a value is missing and where to fix it. */
export function checkRow(kind: OutboundKind, row: { values: Row; overrides?: StoredRow['overrides']; hints: Record<string, Hint>; notes: OutProblem[]; links: Link[] }, version?: string | null, /** The plan's own setup for this file. */ plan?: FilePackaging | null): OutProblem[] {
  const overridden = new Set(Object.keys(row.overrides ?? {}));
  const problems: OutProblem[] = validateRows(kind, [effective(row)], { version, plan: plan ? { refusedCodes: plan.refusedCodes } : null }).map((p) => {
    const hint = p.column && !overridden.has(p.column) ? row.hints[p.column] : undefined;
    const missing = p.code === 'required' || p.code === 'conditional';
    if (hint && missing) return { ...p, ...(hint.once ? { label: hint.once } : {}), level: hint.level ?? 'error', message: hint.message, fix: hint.fix === undefined ? row.links[0] ?? null : hint.fix };
    return { ...p, fix: missing ? null : row.links[0] ?? null };
  });
  // Several columns can share one cause; say it once.
  const shared = new Set<string>(); const causes = new Set(Object.values(row.hints).filter((h) => h.once).map((h) => h.message));
  const unique = problems.filter((p) => { const k = `${p.level}|${p.message}`; if (shared.has(k) && causes.has(p.message)) return false; shared.add(k); return true; });
  return [...unique, ...row.notes.filter((n) => !n.column || !overridden.has(n.column))].map((p) => ({ ...p, row: 0 }));
}

/** Members who asked us to tell this plan nothing at all, with the reason: their rows stay out of its files. A limit on care of some days holds the claims of that care and leaves the monthly row. */
async function limitedRows(ctx: Ctx, fileId: string): Promise<Map<string, string>> {
  const [f] = await query<{ payer_id: string | null }>(`select payer_id from o_exchange_file where agency_id = $1 and id = $2`, [ctx.agency.id, fileId]); if (!f?.payer_id) return new Map();
  return new Map((await limitsAbout(ctx.agency.id, { payerId: f.payer_id })).filter((l) => l.who === 'health_plan' && !l.care_from && !l.care_to).map((l) => [l.member_id, planLimitWords(l)]));
}
async function storeRows(ctx: Ctx, fileId: string, kind: OutboundKind, version: string, built: Built[], plan: FilePackaging | undefined, keep: Map<string, { overrides: StoredRow['overrides']; excluded: boolean; excluded_reason: string | null }> = new Map()) {
  await query(`delete from exchange_file_row where file_id = $1`, [fileId]);
  let index = 0; const known = new Set(columnsOf(kind, version).map((c) => c.id)); const limited = await limitedRows(ctx, fileId);
  for (const row of built) {
    // What a later edition of the layout no longer asks for is not sent.
    for (const id of Object.keys(row.values)) if (!known.has(id)) delete row.values[id];
    const was = keep.get(row.key);
    // A decision about a protected address stands only for the address it was made for.
    const stale = Boolean(was?.overrides[HELD]) && was!.overrides[HELD]!.fingerprint !== row.held;
    const kept = was && stale ? { ...was, overrides: {} } : was;
    // So does one about a population nobody had recorded: once the record says yes or no, the record counts.
    const quiet = row.memberId ? limited.get(row.memberId) : undefined;
    if (kept) kept.overrides = Object.fromEntries(Object.entries(kept.overrides).filter(([id, o]) => o.fingerprint !== UNKNOWN_FLAG || !row.values[id]));
    const problems = checkRow(kind, { ...row, overrides: kept?.overrides }, version, plan);
    await query(
      `insert into exchange_file_row (agency_id, file_id, row_index, "values", extras, problems, row_key, member_id, member_label, overrides, links, excluded, excluded_reason, result, levels)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
      [ctx.agency.id, fileId, index, sealedJson(ctx.agency.id, row.values), sealedJson(ctx.agency.id, row.extras), sealedJson(ctx.agency.id, problems), row.key, row.memberId, row.memberLabel, sealedJson(ctx.agency.id, kept?.overrides ?? {}), JSON.stringify(row.links), quiet ? true : kept?.excluded ?? false, quiet ?? kept?.excluded_reason ?? null, JSON.stringify({ hints: row.hints, notes: row.notes, entries: row.entries ?? [], held: row.held ?? null }), levelsOf(problems)],
    );
    index += 1;
  }
}

export async function outboundSummary(fileId: string) {
  const rows = await query<{ problems: OutProblem[]; excluded: boolean; overrides: Record<string, unknown> }>(`select problems, excluded, overrides from exchange_file_row where file_id = $1`, [fileId]);
  const included = rows.filter((r) => !r.excluded);
  return {
    rows: rows.length, included: included.length, excluded: rows.length - included.length,
    errors: included.reduce((n, r) => n + r.problems.filter((p) => p.level === 'error').length, 0), warnings: included.reduce((n, r) => n + r.problems.filter((p) => p.level === 'warning').length, 0),
    rowsWithErrors: included.filter((r) => r.problems.some((p) => p.level === 'error')).length, rowsReady: included.filter((r) => !r.problems.some((p) => p.level === 'error')).length,
    changedByHand: rows.filter((r) => Object.keys(r.overrides ?? {}).length).length,
  };
}

export async function saveCounts(ctx: Ctx, fileId: string, extra: Record<string, unknown> = {}): Promise<RecordRow> {
  const s = await outboundSummary(fileId);
  return updateRecord(ctx, 'exchange_file', fileId, { row_count: s.included, error_count: s.errors, warning_count: s.warnings, counts: s, ...extra }, { system: true });
}

async function buildContext(ctx: Ctx, payerId: string, profileRecord: RecordRow, kind: FileKind, version: string, periodStart: string, periodEnd: string): Promise<BuildContext> {
  return { ctx, payer: await getRecord(ctx, 'payer', payerId, { system: true }), profile: profileWith(profileRecord, kind, version), settings: await getSettings(ctx.agency.id), periodStart, periodEnd, today: todayIn(ctx.agency.timezone) };
}

// ---------- the steps ----------

export interface StartInput { kind: OutboundKind; payerId: string; periodStart: string; periodEnd: string; correctsFileId?: string | null }

/** Step 1: build the rows for a period and check them. */
export async function startOutbound(ctx: Ctx, input: StartInput): Promise<RecordRow> {
  if (input.periodEnd < input.periodStart) throw badRequest('The period must end on or after the day it starts.');
  const profileRecord = await requireProfile(ctx, input.payerId);
  const edition = editionToday(ctx, input.kind); const profileProblems = checkProfile({ ...profileWith(profileRecord, input.kind, edition), status: 'not_confirmed' });
  if (profileProblems.length) throw badRequest(`This plan’s file setup has a problem: ${profileProblems[0]}`);
  const existing = await query<{ id: string; number: string; status: string; version: number }>(
    `select id, number, status, version from o_exchange_file where agency_id = $1 and kind = $2 and payer_id = $3 and direction = 'outbound' and period_start = $4::date and period_end = $5::date and deleted_at is null and status not in ('cancelled','replaced','simulated') order by version desc`,
    [ctx.agency.id, input.kind, input.payerId, input.periodStart, input.periodEnd]);
  let version = 1;
  let previousId: string | null = null;
  if (input.correctsFileId) {
    const previous = existing.find((f) => f.id === input.correctsFileId);
    if (!previous) throw badRequest('The file to correct was not found for this plan and period.');
    if (!SENT.includes(previous.status)) throw badRequest('Only a file that was sent can be corrected. Open the file to keep working on it instead.');
    const draft = existing.find((f) => !SENT.includes(f.status));
    if (draft) throw conflict(`A corrected version is already being prepared (${draft.number}). Open it instead.`);
    version = Number(previous.version ?? 1) + 1; previousId = previous.id;
  } else if (existing.length) {
    const f = existing[0]!;
    throw conflict(SENT.includes(f.status)
      ? `${FILE_NAMES[input.kind].name} for this period was already sent (${f.number}). To send a change, start a corrected version from that file.`
      : `${FILE_NAMES[input.kind].name} for this period is already being prepared (${f.number}). Open it instead.`);
  }
  const b = await buildContext(ctx, input.payerId, profileRecord, input.kind, edition, input.periodStart, input.periodEnd);
  const built = await openTags('plan and state figures', () => builders[input.kind](b));
  const file = await createRecord(ctx, 'exchange_file', {
    kind: input.kind, direction: 'outbound', status: 'draft', payer_id: input.payerId, profile_id: profileRecord.id, schema_version: edition, profile_version: Number(profileRecord.version ?? 1), practice: isPractice(b.profile),
    period_start: input.periodStart, period_end: input.periodEnd, version, previous_file_id: previousId, prepared_by: ctx.user.id,
  }, { system: true });
  await storeRows(ctx, file.id, input.kind, edition, built, b.profile.files[input.kind]);
  await logEvent(ctx, file.id, previousId ? 'correction_started' : 'started', `${previousId ? `Started corrected version ${version}` : 'Started'}: ${built.length} row${built.length === 1 ? '' : 's'} for ${input.periodStart} to ${input.periodEnd}.`, { previousFileId: previousId });
  return saveCounts(ctx, file.id);
}

export async function draftFile(ctx: Ctx, fileId: string, statuses: string[], verb: string): Promise<RecordRow> {
  const file = await getRecord(ctx, 'exchange_file', fileId, { system: true });
  if (file.direction !== 'outbound' || !isOutboundKind(file.kind)) throw badRequest('This is not a file prepared for a plan.');
  if (!statuses.includes(String(file.status))) throw conflict(`This file is “${statusText(String(file.status))}”, so it can’t be ${verb}.`);
  return file;
}
const STATUS_TEXT: Record<string, string> = { draft: 'being prepared', awaiting_approval: 'waiting for approval', approved: 'approved', generated: 'made, not sent', simulated: 'simulated, not sent', recorded: 'recorded manually', sent: 'sent', acknowledged: 'confirmed by the plan', replaced: 'replaced', accepted: 'accepted by the plan', rejected: 'rejected by the plan', cancelled: 'canceled' };
const statusText = (status: string) => STATUS_TEXT[status] ?? status;

/** The day the file was made changes every day by itself; it is not a change in the records. */
export const producedColumns = (kind: OutboundKind) => new Set(columnsOf(kind).filter((c) => /Production Date/i.test(c.label)).map((c) => c.id));

export interface RecordChanges { added: string[]; removed: string[]; changed: string[] }
/** What is different in the records since this file's rows were built. Rows are matched by member or attempt; values set by hand are not compared, only the record values under them. */
export async function changesSinceBuilt(ctx: Ctx, file: RecordRow): Promise<RecordChanges> {
  const kind = file.kind as OutboundKind;
  const b = await buildContext(ctx, String(file.payer_id), await requireProfile(ctx, String(file.payer_id), String(file.profile_id)), kind, String(file.schema_version), day(file.period_start), day(file.period_end));
  const skip = producedColumns(kind);
  const facts = (values: Row) => JSON.stringify(Object.entries(values).filter(([k, v]) => v !== '' && v !== null && v !== undefined && !skip.has(k)).sort(([x], [y]) => (x < y ? -1 : 1)));
  const stored = new Map((await query<StoredRow>(`select * from exchange_file_row where file_id = $1`, [file.id])).map((r) => [r.row_key ?? r.id, r]));
  const out: RecordChanges = { added: [], removed: [], changed: [] };
  for (const row of await openTags('plan and state figures', () => builders[kind](b))) {
    const before = stored.get(row.key);
    if (!before) out.added.push(row.memberLabel);
    else if (facts(before.values) !== facts(row.values) || (before.result?.held ?? null) !== (row.held ?? null)) out.changed.push(row.memberLabel);
    stored.delete(row.key);
  }
  out.removed = [...stored.values()].map((r) => r.member_label ?? '');
  return out;
}
export const changesText = (c: RecordChanges): string | null => {
  const parts = [c.added.length ? `${count(c.added.length, 'row')} added` : '', c.changed.length ? `${count(c.changed.length, 'row')} changed` : '', c.removed.length ? `${count(c.removed.length, 'row')} removed` : ''].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
};

/** Rebuilds the rows from the records as they are now. Values changed by hand and rows set aside are kept. */
export async function refreshOutbound(ctx: Ctx, fileId: string): Promise<RecordRow> {
  const file = await draftFile(ctx, fileId, ['draft'], 'rebuilt');
  const profileRecord = await requireProfile(ctx, String(file.payer_id), String(file.profile_id));
  const edition = editionToday(ctx, file.kind as OutboundKind); const b = await buildContext(ctx, String(file.payer_id), profileRecord, file.kind as OutboundKind, edition, day(file.period_start), day(file.period_end));
  const before = await query<StoredRow>(`select * from exchange_file_row where file_id = $1`, [fileId]);
  const keep = new Map(before.filter((r) => r.row_key).map((r) => [r.row_key!, { overrides: r.overrides ?? {}, excluded: r.excluded, excluded_reason: r.excluded_reason }]));
  const built = await openTags('plan and state figures', () => builders[file.kind as OutboundKind](b));
  await storeRows(ctx, fileId, file.kind as OutboundKind, edition, built, b.profile.files[file.kind as OutboundKind], keep);
  await syncGapTasks(ctx, fileId); await logEvent(ctx, fileId, 'rebuilt', `Updated from current records: ${built.length} row${built.length === 1 ? '' : 's'}.`);
  return saveCounts(ctx, fileId, { practice: isPractice(b.profile), schema_version: edition, profile_version: Number(profileRecord.version ?? 1) });
}

/** The plan's setup for the kind of a file. */
export const planOfFile = async (ctx: Ctx, file: RecordRow): Promise<FilePackaging | undefined> => toProfile(await requireProfile(ctx, String(file.payer_id), String(file.profile_id))).files[file.kind as OutboundKind];

/** A reviewer sets a row aside, with a reason. A value is never typed into a file: it is corrected on the record it comes from, and the rows are built again. */
export async function editRow(ctx: Ctx, rowId: string, input: { reason?: string; excluded?: boolean }): Promise<{ file: RecordRow; row: StoredRow }> {
  const [row] = await query<StoredRow>(`select * from exchange_file_row where id = $1 and agency_id = $2`, [rowId, ctx.agency.id]);
  if (!row) throw notFound('Row');
  const file = await draftFile(ctx, row.file_id, ['draft'], 'changed');
  const kind = file.kind as OutboundKind;
  const overrides = { ...(row.overrides ?? {}) };
  let excluded = row.excluded;
  let excludedReason = row.excluded_reason;
  if (input.excluded !== undefined && input.excluded !== row.excluded) {
    if (input.excluded && !input.reason?.trim()) throw badRequest('Reason for excluding the row is required.');
    const quiet = !input.excluded && row.member_id ? (await limitedRows(ctx, file.id)).get(row.member_id) : undefined; if (quiet) throw badRequest(`${quiet} The row stays out.`);
    excluded = input.excluded; excludedReason = input.excluded ? input.reason!.trim() : null;
    await logEvent(ctx, file.id, input.excluded ? 'row_left_out' : 'row_put_back', `Row ${row.row_index + 1} (${row.member_label ?? ''}) ${input.excluded ? `left out. Reason: ${excludedReason}` : 'put back in'}.`, { rowId });
  }
  const problems = checkRow(kind, { values: row.values, overrides, hints: row.result?.hints ?? {}, notes: row.result?.notes ?? [], links: row.links ?? [] }, String(file.schema_version), await planOfFile(ctx, file));
  await query(`update exchange_file_row set overrides = $2, excluded = $3, excluded_reason = $4, problems = $5, levels = $6 where id = $1`, [rowId, sealedJson(ctx.agency.id, overrides), excluded, excludedReason, sealedJson(ctx.agency.id, problems), levelsOf(problems)]);
  const [after] = await query<StoredRow>(`select * from exchange_file_row where id = $1`, [rowId]); await syncGapTasks(ctx, file.id);
  return { file: await saveCounts(ctx, file.id), row: after! };
}

/** A person decides whether the plan gets a protected address or phone number. The value comes from the member's record, never from the keyboard, and the reason stays with the file. */
export async function decideProtectedContact(ctx: Ctx, rowId: string, input: { share: boolean; reason: string }): Promise<{ file: RecordRow; row: StoredRow }> {
  const [row] = await query<StoredRow>(`select * from exchange_file_row where id = $1 and agency_id = $2`, [rowId, ctx.agency.id]);
  if (!row) throw notFound('Row');
  const file = await draftFile(ctx, row.file_id, ['draft'], 'changed');
  const held = row.result?.held; if (!held) throw badRequest('Nothing on this row is protected.');
  if (!input.reason.trim()) throw badRequest('Reason is required.');
  // The person's own access to the member applies: whoever may not see the address may not decide to send it.
  const seen = await getRecord(ctx, 'member', String(row.member_id)); if (seen.confidential_address === true && !ctx.can(REVEAL)) throw forbidden('This address is confidential. Whoever may see confidential addresses decides what the plan gets.');
  const m = await getRecord(ctx, 'member', seen.id, { system: true, audit: false }); const facts = { ...m, member_id: m.id };
  const which = [[true, true], [true, false], [false, true]].find(([a, p]) => heldFingerprint(facts, a!, p!) === held);
  if (!which) throw conflict('The member’s record changed. Update the rows from the records, and then decide.');
  const [address, phone] = which; const mark = (value: string) => ({ value, reason: input.reason.trim(), by: ctx.user.id, byName: ctx.user.name, at: now().toISOString(), fingerprint: held });
  const overrides: StoredRow['overrides'] = { [HELD]: mark(input.share ? 'shared' : 'withheld') };
  if (input.share && address) Object.assign(overrides, { [R('Member New Address Indicator')]: mark('1'), [R('Member Residential Address')]: mark([m.street, m.unit].filter(Boolean).join(' ').trim()), [R('Member Residential City')]: mark(String(m.city ?? '')), [R('Member Residential Zip Code')]: mark(String(m.zip ?? '').slice(0, 5)) });
  if (input.share && phone) Object.assign(overrides, { [R('Member New Phone Number Indicator')]: mark('1'), [R('Member Primary Phone Number')]: mark(digits(m.phone)) });
  const problems = checkRow(file.kind as OutboundKind, { values: row.values, overrides, hints: row.result?.hints ?? {}, notes: row.result?.notes ?? [], links: row.links ?? [] }, String(file.schema_version), await planOfFile(ctx, file));
  await query(`update exchange_file_row set overrides = $2, problems = $3, levels = $4 where id = $1`, [rowId, sealedJson(ctx.agency.id, overrides), sealedJson(ctx.agency.id, problems), levelsOf(problems)]);
  await logEvent(ctx, file.id, 'protected_contact', `Row ${row.row_index + 1} (${row.member_label ?? ''}): protected ${[address && 'address', phone && 'phone number'].filter(Boolean).join(' and ')} ${input.share ? 'goes to the plan' : 'stays out of the file'}. Reason: ${input.reason.trim()}`, { rowId, shared: input.share });
  const [after] = await query<StoredRow>(`select * from exchange_file_row where id = $1`, [rowId]);
  return { file: await saveCounts(ctx, file.id), row: after! };
}

/** Step 2: the preparer sends the checked rows for approval. Errors block; each kind of warning is accepted by name with a reason, which stays with the file. */
export async function submitOutbound(ctx: Ctx, fileId: string, input: { reasons?: Record<string, string> }): Promise<RecordRow> {
  const file = await draftFile(ctx, fileId, ['draft'], 'sent for approval');
  // The rows were built when the draft was started or last updated. Work recorded since then belongs in the file, so
  // the rows are brought up to date and the preparer checks them before anyone is asked to approve.
  const changes = changesText(await changesSinceBuilt(ctx, file));
  if (changes) {
    await refreshOutbound(ctx, fileId);
    throw conflict(`Records changed, so the rows were updated: ${changes}. Review them, then submit again.`);
  }
  const s = await outboundSummary(fileId);
  if (!s.included) throw badRequest('There are no rows to send for this period.');
  if (s.errors) throw badRequest(`${s.rowsWithErrors} row${s.rowsWithErrors === 1 ? ' has' : 's have'} problems that must be fixed first. Fix the record, or leave the row out with a reason.`);
  // A corrected version that says the same again corrects nothing, least of all for a plan that rejected it.
  if (file.previous_file_id && (await sameAsBefore(ctx, file))) throw conflict('Nothing changed since the version that was sent, neither the rows nor the plan’s setup. Correct the records first.');
  const groups = await warningGroups(ctx.agency.id, fileId); const missing = groups.find((g) => (input.reasons?.[g.key]?.trim().length ?? 0) < 3);
  if (missing) throw fieldError(`reasons.${missing.key}`, `Give a reason for this warning: ${missing.message}`);
  const accepted: AcceptedWarning[] = groups.map((g) => ({ key: g.key, message: g.message, rows: g.rows, reason: fits(input.reasons![g.key]!.trim(), 500, 'reasons'), by: ctx.user.id, byName: ctx.user.name, at: now().toISOString() }));
  const saved = await saveCounts(ctx, fileId, { status: 'awaiting_approval', prepared_by: ctx.user.id, submitted_at: now().toISOString(), warning_reasons: accepted });
  for (const a of accepted) await logEvent(ctx, fileId, 'warning_accepted', `Accepted a warning on ${count(a.rows, 'row')}: ${a.message} Reason: ${a.reason}`, { key: a.key });
  await logEvent(ctx, fileId, 'sent_for_approval', `Sent for approval: ${count(s.included, 'row')}.`, { summary: s });
  return saved;
}

/** Step 3: a second person approves (when the agency requires two people), or sends it back with a reason. */
export async function decideOutbound(ctx: Ctx, fileId: string, input: { approve: boolean; note?: string }): Promise<RecordRow> {
  const file = await draftFile(ctx, fileId, ['awaiting_approval'], input.approve ? 'approved' : 'sent back');
  if (!input.approve) {
    if (!input.note?.trim()) throw badRequest('Enter what needs to change.');
    const saved = await updateRecord(ctx, 'exchange_file', fileId, { status: 'draft', submitted_at: null }, { system: true });
    await logEvent(ctx, fileId, 'sent_back', `Sent back to the preparer: ${input.note.trim()}`);
    return saved;
  }
  const settings = await getSettings(ctx.agency.id);
  if (settings.requireSecondApprover && file.prepared_by === ctx.user.id) throw forbidden('Your agency requires a second approver. Someone else must approve this file.');
  const changes = changesText(await changesSinceBuilt(ctx, file));
  if (changes) throw conflict(`Records changed after this file was submitted: ${changes}. Return it to the preparer to update the rows.`);
  const saved = await updateRecord(ctx, 'exchange_file', fileId, { status: 'approved', approved_by: ctx.user.id, approved_at: now().toISOString() }, { system: true });
  await logEvent(ctx, fileId, 'approved', `Approved${input.note?.trim() ? `: ${input.note.trim()}` : ''}.`, { secondPersonRequired: settings.requireSecondApprover });
  return saved;
}

/** Step 4: write the file in the plan's packaging and keep it. The kept copy never changes. */
export async function generateOutbound(ctx: Ctx, fileId: string): Promise<RecordRow> {
  // An approved file is made once. A practice file may be made again after the plan confirms its layout, so it can then be sent.
  const file = await draftFile(ctx, fileId, ['approved', 'generated'], 'made');
  if (file.status === 'generated' && file.practice !== true) throw conflict('This file was already generated. Download or send it.');
  const kind = file.kind as OutboundKind;
  const profileRecord = await requireProfile(ctx, String(file.payer_id), String(file.profile_id));
  const profile = profileWith(profileRecord, kind, String(file.schema_version));
  const problems = checkProfile({ ...profile, status: 'not_confirmed' });
  if (problems.length) throw badRequest(`This plan’s file setup has a problem: ${problems[0]}`);
  const rows = await query<StoredRow>(`select * from exchange_file_row where file_id = $1 and excluded = false order by row_index`, [fileId]);
  const quiet = await limitedRows(ctx, fileId); const late = rows.filter((r) => r.member_id && quiet.has(r.member_id)); if (late.length) throw conflict(`${count(late.length, 'member')} in this file asked us not to share with the plan. Send the file back to the preparer and build the rows again.`);
  if (rows.some((r) => r.problems.some((p) => p.level === 'error'))) throw badRequest('Some rows still have problems. Send the file back to the preparer.');
  const practice = isPractice(profile); if (!practice) await assertPlanFilesOpen(ctx);
  const { buffer, contentType } = await writePlanFile(profile, kind, rows.map((r) => { const values = effective(r); for (const id of producedColumns(kind)) if (values[id] && !r.overrides?.[id]) values[id] = isoToStatewide(todayIn(ctx.agency.timezone)); return values; }), rows.map((r) => r.extras ?? {}));
  const kept = await keepFile(ctx.agency.id, buffer);
  const baseName = fileNameFor(kind, packagingOf(profile, kind), { npi: ctx.agency.npi, provider: ctx.agency.legal_name || ctx.agency.name, periodStart: day(file.period_start), periodEnd: day(file.period_end), producedAt: now(), timezone: ctx.agency.timezone });
  const fileName = `${practice ? 'PRACTICE_' : ''}${baseName}`;
  const saved = await updateRecord(ctx, 'exchange_file', fileId, { status: 'generated', file_name: fileName, sha256: kept.sha256, size_bytes: kept.size, content_type: contentType, generated_at: now().toISOString(), practice, profile_version: Number(profileRecord.version ?? 1), row_count: rows.length }, { system: true });
  await logEvent(ctx, fileId, 'made', `Generated ${fileName} (${rows.length} row${rows.length === 1 ? '' : 's'}).${practice ? ' Practice file: the plan has not confirmed its layout.' : ''}`, { sha256: kept.sha256, size: kept.size, profileStatus: profile.status });
  await sendWhenMade(ctx, saved); return getRecord(ctx, 'exchange_file', fileId, { system: true });
}

/** The statuses on the sent rows are now with the plan: they are not sent again and can no longer be corrected. */
export async function reportEntries(ctx: Ctx, fileId: string): Promise<void> {
  const rows = await query<{ result: StoredRow['result'] }>(`select result from exchange_file_row where file_id = $1 and excluded = false`, [fileId]);
  await markReported(ctx.agency.id, rows.flatMap((x) => x.result?.entries ?? []), fileId);
  const { differenceTasks } = await import('./delivery.js'); await differenceTasks(ctx, fileId);
}

// Step 5, the way out, is send.ts.
export { deliverOutbound, recordEnteredByHand } from './send.js';

export async function acknowledgeOutbound(ctx: Ctx, fileId: string, input: { reference: string; receivedOn?: string | null; note?: string | null }): Promise<RecordRow> {
  const file = await getRecord(ctx, 'exchange_file', fileId, { system: true });
  if (file.direction !== 'outbound' || !['sent', 'recorded', 'acknowledged'].includes(String(file.status))) throw conflict('Only a file that was sent can be marked as confirmed by the plan.');
  if (!input.reference.trim()) throw badRequest('Enter the plan’s confirmation: a reference number, or who confirmed and how.');
  const saved = await updateRecord(ctx, 'exchange_file', fileId, { status: 'acknowledged', ack_reference: fits(input.reference.trim(), 250, 'reference'), ack_on: input.receivedOn ?? todayIn(ctx.agency.timezone), ack_recorded_by: ctx.user.id }, { system: true });
  for (const k of ['ack', 'ack_late']) await closeTask(ctx, `exchange_file:${fileId}:${k}`);
  await logEvent(ctx, fileId, 'plan_confirmed', `Recorded the plan’s confirmation: ${input.reference.trim()}${input.note?.trim() ? `. ${input.note.trim()}` : ''}`, { receivedOn: input.receivedOn ?? null });
  return saved;
}

export async function cancelOutbound(ctx: Ctx, fileId: string, reason: string): Promise<RecordRow> {
  await draftFile(ctx, fileId, ['draft', 'awaiting_approval', 'approved', 'generated'], 'cancelled');
  if (!reason.trim()) throw badRequest('Enter why you’re canceling this file.');
  await dropSends(ctx, fileId);
  const saved = await updateRecord(ctx, 'exchange_file', fileId, { status: 'cancelled' }, { system: true });
  await syncGapTasks(ctx, fileId); await logEvent(ctx, fileId, 'cancelled', `Canceled: ${reason.trim()}`);
  return saved;
}
