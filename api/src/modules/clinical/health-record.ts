// What people do on a member's health record besides adding a line: stop a medication with its reason, record that there are no medications or no known
// allergies, read how a line changed, hand out material, and choose which parts a program uses. Precedents: athenahealth's chart sections, Epic's medication
// list ("Discontinue" with a reason, "Mark as reviewed").
import { continuedOnLine } from '../meds/safety.js';
import { withWords } from '../../platform/audit-words.js';
import { readableChanges } from '../../platform/change-gate.js';
import { growthReady } from './growth.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { dayIn } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { conflict } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { registerDdl } from '../../platform/ddl.js';
import { agencyPicklists, createRecord, getRecord, listRecords, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { assertMaySee, logEvent, settingsOf, signerOf, sysUpdate, todayOf, visibleTo } from './common.js';
import { toDay } from './rules.js';
import { monthsOn, percentile, rangesAt, readingOf, DEFAULT_RANGES, VITALS, type VitalRange } from './vital-ranges.js';

registerDdl(`create table if not exists growth_reference (chart text not null, sex text not null, months numeric not null, l numeric not null, m numeric not null, s numeric not null, source text not null, primary key (chart, sex, months))`,
  // Who asked and was told that there is nothing for an empty part of the record. No line here: nobody asked.
  `create table if not exists chart_none (agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, section text not null, source text, by_id text, by_name text not null, on_day date not null, primary key (agency_id, member_id, section))`,
  // The answer is “none”, or that the person asked does not know.
  `alter table chart_none add column if not exists answer text not null default 'none'`);

const id = (what: string) => z.uuid(`${what} is required.`).describe(`The ${what.toLowerCase()}.`);
export const SECTIONS = ['problems', 'medications', 'allergies', 'vitals', 'labs', 'immunizations', 'procedure', 'family', 'social', 'stays'] as const;
export const rangesFor = (ctx: Ctx): VitalRange[] => (settingsOf(ctx).vitalRanges as VitalRange[] | null) ?? DEFAULT_RANGES;

/** The parts of the record the member's open programs use. No choice made, or no open case: all of them. A part with something in it is always shown. */
export async function sectionsFor(ctx: Ctx, memberId: string): Promise<string[] | null> {
  const chosen = settingsOf(ctx).healthSections; if (!Object.keys(chosen).length) return null;
  const programs = await query<{ id: string }>(`select distinct program_id as id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and closed_on is null and program_id is not null`, [ctx.agency.id, memberId]);
  if (!programs.length || programs.some((p) => !chosen[p.id])) return null;
  return [...new Set(programs.flatMap((p) => chosen[p.id]!))];
}

/** The readings of a member with what is normal at the age they had that day, and for a child where the growth stands. */
export async function vitalsView(ctx: Ctx, member: Record<string, unknown>, vitals: Array<Record<string, unknown>>) {
  const dob = toDay(member.date_of_birth); const all = rangesFor(ctx); const sex = String(member.sex_at_birth ?? '');
  const day = (v: Record<string, unknown>) => dayIn(ctx.agency.timezone, new Date(v.taken_at as string));
  const months = dob ? monthsOn(dob, todayOf(ctx)) : null;
  if (dob && months !== null && months < 240) await growthReady();
  const growth = dob && months !== null && months < 240 && ['F', 'M'].includes(sex) ? await query<{ chart: string; months: number; l: number; m: number; s: number; source: string }>(`select chart, months::float8 as months, l::float8 as l, m::float8 as m, s::float8 as s, source from growth_reference where sex = $1`, [sex]) : [];
  const near = months === null ? undefined : growth.find((g) => Math.abs(g.months - months) <= 1);
  const centile = (chart: string, at: number, value: unknown) => {
    if (value === null || value === undefined) return null; const rows = growth.filter((g) => g.chart === chart); if (!rows.length) return null;
    const near = rows.reduce((a, b) => (Math.abs(b.months - at) < Math.abs(a.months - at) ? b : a)); if (Math.abs(near.months - at) > 1) return null;
    return percentile(Number(value), near.l, near.m, near.s);
  };
  return {
    ranges: rangesAt(all, months), ranges_confirmed: Boolean(settingsOf(ctx).vitalRanges), minor: months !== null && months < 240,
    growth_source: near?.source ?? null, /** Why a child has no percentiles. */ growth_missing: months === null || months >= 240 || near ? null : ['F', 'M'].includes(sex) ? 'age' : 'sex',
    readings: Object.fromEntries(vitals.map((v) => {
      const at = dob ? monthsOn(dob, day(v)) : null; const then = rangesAt(all, at);
      return [String(v.id), {
        flags: Object.fromEntries(VITALS.flatMap((k) => { const r = readingOf(then, k, v[k]); return r === 'low' || r === 'high' ? [[k, r]] : []; })),
        percentiles: at === null || at >= 240 ? null : { weight: centile('weight', at, v.weight_lb == null ? null : Number(v.weight_lb) * 0.45359237), height: centile('height', at, v.height_in == null ? null : Number(v.height_in) * 2.54), bmi: at >= 24 ? centile('bmi', at, v.bmi) : null },
      }];
    })),
  };
}

/** Who said last that there is nothing to list, and when. A medication on the list ends the statement. */
export async function noMedications(ctx: Ctx, memberId: string): Promise<{ by: string; on: string } | null> {
  const [r] = await query<{ by: string; on: string; none: boolean }>(`select completed_by_name as by, to_char(performed_on, 'YYYY-MM-DD') as on, coalesce(no_medications, false) as none from o_medication_reconciliation where agency_id = $1 and member_id = $2 and deleted_at is null and completed_at is not null order by completed_at desc limit 1`, [ctx.agency.id, memberId]);
  return r?.none ? { by: r.by, on: r.on } : null;
}

/** The parts of the record where "none" is an answer somebody gave, with the record that ends it. Medications and allergies keep theirs on their own review. */
const NONE_OF: Record<string, { object: string; kind?: string; may?: string }> = { allergies: { object: 'allergy' }, medications: { object: 'medication', may: 'medication_reconciliation' }, problems: { object: 'diagnosis' }, labs: { object: 'lab_result' }, immunizations: { object: 'immunization' }, procedure: { object: 'health_history', kind: 'procedure' }, family: { object: 'health_history', kind: 'family' }, social: { object: 'health_history', kind: 'social' }, stays: { object: 'transition_event' } };
export async function noneReported(ctx: Ctx, memberId: string): Promise<Record<string, { by: string; on: string; source: string; answer: 'none' | 'unknown' }>> {
  const rows = await query<{ section: string; by: string; on: string; source: string; answer: 'none' | 'unknown' }>(`select section, source, answer, by_name as by, on_day::text as on from chart_none where agency_id = $1 and member_id = $2`, [ctx.agency.id, memberId]);
  return Object.fromEntries(rows.filter((r) => ctx.can(`${NONE_OF[r.section]?.object}.view`)).map((r) => [r.section, { by: r.by, on: r.on, source: r.source, answer: r.answer }]));
}
/** The day somebody asked: today unless another is given, never one that has not come. */
function askedOn(ctx: Ctx, on?: string | null) { if (on && on > todayOf(ctx)) throw fieldError('on', 'The date is in the future.'); return on || todayOf(ctx); }
const PART_NAMES = { allergies: 'allergies', medications: 'medicines', problems: 'problems', labs: 'lab results', immunizations: 'immunizations', procedure: 'surgeries and procedures', family: 'family history', social: 'social history', stays: 'hospital stays' };
defineAction({
  name: 'record_none_reported', title: 'Record that there is none or that it is not known', effect: 'change', permission: ['member.view'],
  description: 'Records that somebody asked about one part of the health record (problems, lab results, immunizations, surgeries, family history, social history, stays) and there is nothing to list, or that the person asked does not know (also for allergies and medications), with the name of the person asking and the date.',
  input: z.object({ member_id: id('Member'), section: z.enum(['allergies', 'medications', 'problems', 'labs', 'immunizations', 'procedure', 'family', 'social', 'stays']).describe('The part of the record.'), answer: z.enum(['none', 'unknown']).default('none').describe('None, or not known by the person asked. No allergies and no medications have actions of their own.'), source: z.string().max(60).describe('Who said so, from the list of information sources.'), on: z.iso.date().nullish().describe('The day somebody asked, when it was not today.') }),
  run: async (ctx, i) => {
    const of = NONE_OF[i.section]!; assertCan(ctx, `${of.may ?? of.object}.create`);
    if (i.answer === 'none' && (i.section === 'allergies' || i.section === 'medications')) throw conflict('Use record_no_known_allergies or record_no_medications for this answer.'); await getRecord(ctx, 'member', i.member_id);
    const { records } = await listRecords(ctx, of.object, { filters: [{ field: 'member_id', op: 'eq', value: i.member_id }, ...(of.kind ? [{ field: 'kind', op: 'eq' as const, value: of.kind }] : [])], pageSize: 200 });
    const there = visibleTo(ctx, records).filter((r) => (of.object === 'diagnosis' || of.object === 'allergy' || of.object === 'medication' ? ['active', 'on_hold'].includes(String(r.status)) : true));
    if (there.some((r) => !r.no_known_allergies)) throw conflict('There are entries in this part of the record.');
    // Not known takes the place of an earlier “no known allergies”.
    for (const old of there) await updateRecord(ctx, 'allergy', old.id, { status: 'inactive' }, { reason: 'Now not known' });
    const s = signerOf(ctx); const name = `${s.name}${s.credentials ? `, ${s.credentials}` : ''}`;
    await query(`insert into chart_none (agency_id, member_id, section, source, by_id, by_name, on_day, answer) values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (agency_id, member_id, section) do update set answer = excluded.answer, source = excluded.source, by_id = excluded.by_id, by_name = excluded.by_name, on_day = excluded.on_day`, [ctx.agency.id, i.member_id, i.section, i.source, s.id, name, askedOn(ctx, i.on), i.answer]);
    await logEvent(ctx, 'member', await getRecord(ctx, 'member', i.member_id), 'update', `${i.answer === 'unknown' ? 'Not known' : 'None reported'}: ${PART_NAMES[i.section]}`);
    return { ok: true };
  },
});
defineAction({
  name: 'withdraw_none_reported', title: 'Take back that there is none', effect: 'change', permission: ['member.view'],
  description: 'Takes back the answer that there is nothing to list in one part of the health record, so that the part reads as not asked yet again. The history of the member keeps both.',
  input: z.object({ member_id: id('Member'), section: z.enum(['allergies', 'medications', 'problems', 'labs', 'immunizations', 'procedure', 'family', 'social', 'stays']).describe('The part of the record.') }),
  run: async (ctx, i) => {
    assertCan(ctx, `${NONE_OF[i.section]!.may ?? NONE_OF[i.section]!.object}.create`); const member = await getRecord(ctx, 'member', i.member_id);
    const gone = await query(`delete from chart_none where agency_id = $1 and member_id = $2 and section = $3 returning section`, [ctx.agency.id, i.member_id, i.section]);
    if (gone.length) await logEvent(ctx, 'member', member, 'update', `None reported taken back: ${PART_NAMES[i.section]}`);
    return { ok: true };
  },
});
// The first entry ends the answer. An entry with restricted information does not: it would tell everybody that there is one.
onRecordEvent(async (event) => {
  if (event.type === 'deleted' || !event.record.member_id || event.record.sensitive === true || event.record.sensitive_tags) return;
  const section = Object.entries(NONE_OF).find(([, o]) => o.object === event.object && (!o.kind || o.kind === event.record.kind))?.[0]; if (!section) return;
  await query(`delete from chart_none where agency_id = $1 and member_id = $2 and section = $3`, [event.ctx.agency.id, event.record.member_id, section]);
});

defineAction({
  name: 'record_no_medications', title: 'Record that the member takes no medication', effect: 'change', permission: ['medication_reconciliation.create'],
  description: 'Records a medication review with the answer that the member takes no medication, with the reviewer and the date.',
  input: z.object({ member_id: id('Member'), source: z.string().max(60).describe('Who said so, from the list of information sources.'), on: z.iso.date().nullish().describe('The day somebody asked, when it was not today.') }),
  run: (ctx, i) => recordNoMedications(ctx, i.member_id, i.source, i.on),
});
export async function recordNoMedications(ctx: Ctx, memberId: string, source: string, on?: string | null) {
  const day = askedOn(ctx, on);
  await getRecord(ctx, 'member', memberId);
  const [open] = await query<{ n: number }>(`select count(*)::int as n from o_medication where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('active', 'on_hold')`, [ctx.agency.id, memberId]);
  if (open!.n) throw conflict('There are medications on the list. Stop them first, each with its reason.');
  const signer = signerOf(ctx);
  const record = await createRecord(ctx, 'medication_reconciliation', { member_id: memberId, sources: [source], items: [] });
  await sysUpdate(ctx, 'medication_reconciliation', record.id, { no_medications: true, completed_at: day === todayOf(ctx) ? now().toISOString() : `${day}T12:00:00.000Z`, completed_by_name: `${signer.name}${signer.credentials ? `, ${signer.credentials}` : ''}` });
  await query(`delete from chart_none where agency_id = $1 and member_id = $2 and section = 'medications'`, [ctx.agency.id, memberId]);
  return { ok: true };
}

defineAction({
  name: 'record_no_known_allergies', title: 'Record no known allergies', effect: 'change', permission: ['allergy.create'],
  description: 'Records that the member has no known allergies, with the reviewer and the date.',
  input: z.object({ member_id: id('Member'), source: z.string().max(60).describe('Who said so, from the list of information sources.'), on: z.iso.date().nullish().describe('The day somebody asked, when it was not today.') }),
  run: async (ctx, i) => {
    const mine = (await listRecords(ctx, 'allergy', { filters: [{ field: 'member_id', op: 'eq', value: i.member_id }, { field: 'status', op: 'eq', value: 'active' }], pageSize: 200 })).records;
    if (mine.some((a) => !a.no_known_allergies)) throw conflict('There are allergies on the list.');
    const facts = { reviewed_by: ctx.user.id, reviewed_on: askedOn(ctx, i.on), source: i.source }; const old = mine[0];
    const record = old ? await updateRecord(ctx, 'allergy', old.id, facts, { reason: 'Reviewed again' }) : await createRecord(ctx, 'allergy', { member_id: i.member_id, allergen: 'No known allergies', no_known_allergies: true, status: 'active', ...facts });
    return { id: record.id };
  },
});
// The first real allergy ends the statement that there are none.
onRecordEvent(async (event) => {
  if (event.object !== 'allergy' || event.type === 'deleted') return; const a = event.record; if (a.no_known_allergies || a.status !== 'active' || !a.member_id) return;
  await query(`update o_allergy set status = 'inactive', updated_at = $3 where agency_id = $1 and member_id = $2 and no_known_allergies and status = 'active' and deleted_at is null`, [event.ctx.agency.id, a.member_id, now()]);
});

defineAction({
  name: 'discontinue_medication', title: 'Stop medication', effect: 'change', permission: ['medication.edit'],
  description: 'Takes a medication off the active list with the reason and the date it was stopped. An order for giving it or a prescription is stopped on its own page.',
  input: z.object({ medication_id: id('Medication'), reason: z.string().max(60).describe('The reason, from the list of stop reasons.'), comment: z.string().trim().max(400).nullish().describe('More about it.'), stopped_on: z.iso.date().describe('The day the member stopped.') }),
  run: async (ctx, i) => {
    const med = await getRecord(ctx, 'medication', i.medication_id); assertMaySee(ctx, med, 'medication');
    if (!['active', 'on_hold'].includes(String(med.status))) throw conflict('This medication is already stopped.');
    if (i.stopped_on > todayOf(ctx)) throw fieldError('stopped_on', 'The stop date is in the future.');
    const option = (await agencyPicklists(ctx.agency.id)).find((l) => l.key === 'med_stop_reason')?.options.find((o) => o.value === i.reason); if (!option) throw fieldError('reason', 'Reason is required.');
    if (i.reason === 'other' && !i.comment) throw fieldError('comment', 'Enter the reason.');
    const [order] = await query<{ id: string; number: string }>(`select id, number from o_med_order where agency_id = $1 and medication_id = $2 and deleted_at is null and status in ('active', 'on_hold', 'unchecked') limit 1`, [ctx.agency.id, med.id]);
    if (order) throw conflict(`Order ${order.number} for giving this medication is open. Stop the order; it can take the medication off the list too.`);
    const record = await updateRecord(ctx, 'medication', med.id, { status: 'stopped', stop_date: i.stopped_on, stop_reason: [option.label, i.comment].filter(Boolean).join(': ') }, { reason: 'Medication stopped' });
    return { record };
  },
});

const HISTORY = { medication: 'medication', diagnosis: 'problem', allergy: 'allergy' } as const;
defineAction({
  name: 'get_health_entry_history', title: 'Get the history of a problem, medication or allergy', effect: 'read', permission: ['member.view'],
  description: 'How one line of the health record changed over time: every change with who made it and why, and for a medication its prescriptions and orders.',
  input: z.object({ object: z.enum(['medication', 'diagnosis', 'allergy']).describe('What the line is.'), id: id('Record') }),
  run: async (ctx, i) => {
    assertCan(ctx, `${i.object}.view`); const record = await getRecord(ctx, i.object, i.id); assertMaySee(ctx, record, HISTORY[i.object]);
    const changes = await readableChanges(ctx, await withWords(ctx.agency.id, (await query<{ at: string; by: string | null; action: string; summary: string | null; reason: string | null; changes: unknown }>(`select at, user_name as by, action, summary, reason, changes from audit_log where agency_id = $1 and object = $2 and record_id = $3 and action in ('create', 'update') order by at desc, id desc limit 200`, [ctx.agency.id, i.object, i.id]))), () => ({ object: i.object, id: i.id }));
    const rx = i.object === 'medication' && ctx.can('prescription.view') ? visibleTo(ctx, (await listRecords(ctx, 'prescription', { filters: [{ field: 'medication_id', op: 'eq', value: i.id }], sort: [{ field: 'written_on', dir: 'desc' }], pageSize: 50 })).records) : [];
    const orders = i.object === 'medication' && ctx.can('med_order.view') ? visibleTo(ctx, (await listRecords(ctx, 'med_order', { filters: [{ field: 'medication_id', op: 'eq', value: i.id }], sort: [{ field: 'start_at', dir: 'desc' }], pageSize: 50 })).records) : [];
    const continued = i.object === 'medication' ? await continuedOnLine(ctx.agency.id, record, orders.map((o) => o.id), rx.map((p) => p.id)) : [];
    return { record, changes, continued, prescriptions: rx.map((p) => ({ id: p.id, number: p.number, status: p.status, on: p.written_on })), orders: orders.map((o) => ({ id: o.id, number: o.number, status: o.status, on: o.start_at })) };
  },
});

// ----- Material for the member (CLIN-215) -----
/** The national library's own page for a code, in English or Spanish. Only the code and the language are in the address, never who it is for. */
export function libraryPage(kind: 'diagnosis' | 'medication', code: string | null, name: string, language: 'en' | 'es'): string | null {
  if (kind === 'medication' && language === 'es' && !code) return null; // The library needs the drug's code for Spanish.
  if (kind === 'diagnosis' && !code) return null;
  const u = new URL('https://connect.medlineplus.gov/application');
  u.searchParams.set('mainSearchCriteria.v.cs', kind === 'diagnosis' ? '2.16.840.1.113883.6.90' : '2.16.840.1.113883.6.88'); if (code) u.searchParams.set('mainSearchCriteria.v.c', code); if (kind === 'medication') u.searchParams.set('mainSearchCriteria.v.dn', name);
  u.searchParams.set('informationRecipient.languageCode.c', language); return u.href;
}
defineAction({
  name: 'list_education_material', title: 'List education material', effect: 'read', permission: ['member.view'],
  description: 'Material for a member about one problem or medication: the agency’s own reviewed handouts, the member’s language first, and the page of the national health library.',
  input: z.object({ object: z.enum(['medication', 'diagnosis']).describe('What it is about.'), id: id('Record') }),
  run: async (ctx, i) => {
    assertCan(ctx, `${i.object}.view`); const about = await getRecord(ctx, i.object, i.id); assertMaySee(ctx, about, HISTORY[i.object]); const member = await getRecord(ctx, 'member', String(about.member_id));
    const spoken = String(member.written_language ?? member.spoken_language ?? 'english'); const code = String((i.object === 'diagnosis' ? about.code : about.rxnorm_code) ?? '').toUpperCase() || null; const name = String((i.object === 'diagnosis' ? about.description : about.name) ?? '');
    const rows = await query<{ id: string; title: string; language: string; document_id: string | null; link: string | null; reviewed_on: string; reviewer: string | null; codes: string[] | null; medications: string[] | null }>(
      `select e.id, e.title, e.language, e.document_id, e.link, to_char(e.reviewed_on, 'YYYY-MM-DD') as reviewed_on, u.name as reviewer, e.codes, e.medications from o_education_material e left join "user" u on u.id = e.reviewed_by where e.agency_id = $1 and e.deleted_at is null and coalesce(e.active, true) and e.reviewed_on is not null and e.reviewed_by is not null order by e.title`, [ctx.agency.id]);
    const fits = rows.filter((r) => (i.object === 'diagnosis' ? code !== null && (r.codes ?? []).some((c) => code.startsWith(c.trim().toUpperCase())) : (r.medications ?? []).some((m) => m.trim() && name.toLowerCase().includes(m.trim().toLowerCase()))));
    const own = fits.map(({ codes: _c, medications: _m, ...r }) => ({ ...r, theirs: r.language === spoken })).sort((a, b) => Number(b.theirs) - Number(a.theirs));
    return { language: spoken, own, library: (['en', 'es'] as const).flatMap((l) => { const url = libraryPage(i.object, code, name, l); const language = { en: 'english', es: 'spanish' }[l]; return url ? [{ language, url, theirs: language === spoken }] : []; }).sort((a, b) => Number(b.theirs) - Number(a.theirs)) };
  },
});
defineAction({
  name: 'record_education_given', title: 'Record material given', effect: 'change', permission: ['member.view'],
  description: 'Writes in the history of the problem or medication that the member was given material about it.',
  input: z.object({ object: z.enum(['medication', 'diagnosis']).describe('What it is about.'), id: id('Record'), title: z.string().trim().min(2).max(200).describe('The material.'), language: z.string().max(20).describe('Its language.'), how: z.enum(['printed', 'shown', 'sent']).describe('How the member got it.') }),
  run: async (ctx, i) => {
    assertCan(ctx, `${i.object}.edit`); const about = await getRecord(ctx, i.object, i.id); assertMaySee(ctx, about, HISTORY[i.object]);
    const words = { printed: 'given on paper', shown: 'gone through together', sent: 'sent to the member' }[i.how]; const language = (await agencyPicklists(ctx.agency.id)).find((l) => l.key === 'language')?.options.find((o) => o.value === i.language)?.label ?? i.language;
    await logEvent(ctx, i.object, about, 'update', `Education material ${words}: ${i.title} (${language})`); return { ok: true };
  },
});
