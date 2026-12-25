// What people do with quality measures: see rates, open the members behind them, and close a gap by recording what was done.
// Precedent: the quality management pages of athenaOne and Azara DRVS (rate, target, gaps, work the list).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, invalidateAgencySetup, visibleIds, visibleNames } from '../../platform/engine.js';
import { assertExport } from '../../platform/record-rights.js';
import { measureReports, resultsCsv, type Result } from './submission.js';
import { OPEN_CASE } from '../workforce/caseloads.js';
import { load, measure, MEASURES, rateOf, type Line, type Measure } from './measures.js';
import { goesBySql, memberNamesSql } from '../../platform/member-name.js';

registerDdl(
  `create table if not exists quality_entry (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, member_id uuid not null, measure text not null, kind text not null, day date not null, reason text not null, details text, created_by text not null, created_at timestamptz not null, voided_by text, voided_at timestamptz)`,
  `create index if not exists quality_entry_idx on quality_entry (agency_id, member_id, measure)`,
);
interface Settings { off: string[]; targets: Record<string, number> }
export const settingsOfQuality = (ctx: Ctx): Settings => { const s = ((ctx.agency.settings ?? {}) as { quality?: Partial<Settings> }).quality ?? {}; return { off: s.off ?? [], targets: s.targets ?? {} }; };
const key = z.enum(MEASURES.map((m) => m.key) as [string, ...string[]], { error: 'Measure is required.' }).describe('The measure.');
const year = z.number().int().min(2020).max(2100).describe('Calendar year of the measurement period.');
const facts = ({ lines: _lines, ...m }: Measure) => m;

async function narrow(ctx: Ctx, lines: Line[], i: { program_id?: string; care_manager_id?: string }): Promise<Line[]> {
  let ids = [...new Set(lines.map((l) => l.member_id))];
  if (i.program_id) ids = (await query<{ id: string }>(`select distinct member_id as id from o_episode where agency_id = $1 and deleted_at is null and program_id = $2 and member_id = any($3::uuid[])`, [ctx.agency.id, i.program_id, ids])).map((r) => r.id);
  if (i.care_manager_id) ids = (await query<{ id: string }>(`select id from o_member where agency_id = $1 and care_manager_id = $2 and id = any($3::uuid[])`, [ctx.agency.id, i.care_manager_id, ids])).map((r) => r.id);
  const seen = await visibleIds(ctx, 'member', ids); return lines.filter((l) => seen.has(l.member_id));
}
const filters = { year, program_id: z.uuid().optional().describe('Only members with an episode in this program.'), care_manager_id: z.string().optional().describe('Only members of this lead care manager.') };

defineAction({
  name: 'list_quality_measures', title: 'List quality measures', effect: 'read', permission: ['reports.view', 'member.view'], description: 'Each quality measure with its rate for the year, the number of members with a gap, and the agency’s target. Covers the members the person may see.', input: z.object(filters),
  run: async (ctx, i) => {
    const s = settingsOfQuality(ctx); const now_ = await load(ctx, `${i.year}-01-01`, `${i.year}-12-31`); const before = await load(ctx, `${i.year - 1}-01-01`, `${i.year - 1}-12-31`);
    const measures = []; for (const m of MEASURES) { if (s.off.includes(m.key)) continue; measures.push({ ...facts(m), ...rateOf(m, await narrow(ctx, m.lines(now_), i)), last_year: rateOf(m, await narrow(ctx, m.lines(before), i)).rate, target: s.targets[m.key] ?? null }); }
    return { measures, all: MEASURES.map((m) => ({ key: m.key, name: m.name, id: m.id, on: !s.off.includes(m.key), target: s.targets[m.key] ?? null })), can_set: ctx.can('setup.agency') };
  },
});
defineAction({
  name: 'export_quality_results', title: 'Export quality results', effect: 'read', permission: ['reports.view', 'member.view', 'data.export'],
  description: 'The results of the federal measures for a year and a program as a file for the program that receives them: fhir (one summary MeasureReport per measure, HL7 FHIR R4) or csv. Counts only, no members. Calculated by SupportSync; not certified.',
  input: z.object({ ...filters, format: z.enum(['fhir', 'csv'], { error: 'Format is required.' }).describe('fhir or csv.'), measures: z.array(key).max(30).optional().describe('Only these measures. Left out: every measure the agency follows.') }),
  run: async (ctx, i) => {
    assertExport(ctx, 'member'); const s = settingsOfQuality(ctx); const d = await load(ctx, `${i.year}-01-01`, `${i.year}-12-31`); if (d.from > d.today) throw fieldError('year', 'This year has not started yet.');
    const chosen = MEASURES.filter((m) => (i.measures?.length ? i.measures.includes(m.key) : !s.off.includes(m.key))); const results: Result[] = [];
    for (const m of chosen) results.push({ measure: m, lines: await narrow(ctx, m.lines(d), i) });
    if (i.format === 'fhir' && !results.some((r) => r.measure.id)) throw fieldError('measures', 'Choose at least one federal measure. The agency’s own measures have no published format.');
    const period = { from: d.from, to: d.to }; const [org] = await query<{ npi: string | null }>(`select npi from o_billing_provider where agency_id = $1 and deleted_at is null and npi is not null order by is_default desc nulls last, created_at limit 1`, [ctx.agency.id]);
    const program = i.program_id ? (await visibleNames(ctx, 'program', [i.program_id])).get(i.program_id) ?? null : null;
    const content = i.format === 'fhir' ? JSON.stringify(measureReports({ name: ctx.agency.name, npi: org?.npi ?? null }, period, results, now()), null, 2) : resultsCsv(period, program, results);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'quality_measure', rows: results.length, summary: `Exported quality results for ${i.year}${program ? `, ${program}` : ''}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { file_name: `quality-results-${i.year}.${i.format === 'fhir' ? 'json' : 'csv'}`, content, left_out: i.format === 'fhir' ? results.filter((r) => !r.measure.id).map((r) => r.measure.name) : [] };
  },
});
defineAction({
  name: 'get_quality_measure', title: 'Open a quality measure', effect: 'read', permission: ['reports.view', 'member.view'], description: 'One measure: its definition, its rate, and each member with whether it was met, is a gap, or does not count, and why.', input: z.object({ measure: key, ...filters }),
  run: async (ctx, i) => {
    const m = measure(i.measure)!; const lines = await narrow(ctx, m.lines(await load(ctx, `${i.year}-01-01`, `${i.year}-12-31`)), i);
    const people = new Map((await query<{ id: string; name: string; number: string; dob: string; care_manager: string | null }>(`select m.id, concat_ws(', ', m.last_name, m.first_name) as name, m.number, m.date_of_birth::text as dob, u.name as care_manager from o_member m left join "user" u on u.id = m.care_manager_id where m.agency_id = $1 and m.id = any($2::uuid[])`, [ctx.agency.id, [...new Set(lines.map((l) => l.member_id))]])).map((p) => [p.id, p]));
    const parts = (m.parts ?? []).map((p) => { const counted = lines.filter((l) => ['met', 'gap'].includes(l.standing) && l.part?.[p.key] !== null && l.part?.[p.key] !== undefined); return { ...p, counted: counted.length, rate: counted.length ? Math.round((counted.filter((l) => l.part![p.key]).length / counted.length) * 1000) / 10 : null }; });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'report', object: 'quality_measure', summary: `Opened the measure ${m.name} for ${i.year}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { measure: facts(m), ...rateOf(m, lines), parts, target: settingsOfQuality(ctx).targets[m.key] ?? null, can_record: ctx.can('member.edit'), lines: lines.map((l) => ({ ...l, ...{ name: people.get(l.member_id)?.name ?? '', number: people.get(l.member_id)?.number ?? '', dob: people.get(l.member_id)?.dob ?? null, care_manager: people.get(l.member_id)?.care_manager ?? null } })).sort((a, b) => a.name.localeCompare(b.name) || String(a.on).localeCompare(String(b.on))) };
  },
});
defineAction({
  name: 'list_care_gaps', title: 'List a member’s care gaps', effect: 'read', permission: ['member.view'], description: 'The quality measures of this year that one member has not met yet.', input: z.object({ member_id: z.uuid('Member is required.').describe('The member.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id); const s = settingsOfQuality(ctx); const y = agencyToday(ctx).slice(0, 4); const d = await load(ctx, `${y}-01-01`, `${y}-12-31`); const one = d.members.get(i.member_id); d.members = new Map(one ? [[i.member_id, one]] : []);
    return { year: Number(y), gaps: MEASURES.filter((m) => m.unit === 'members' && !s.off.includes(m.key)).flatMap((m) => m.lines(d).filter((l) => l.standing === 'gap').map((l) => ({ ...facts(m), detail: l.detail, on: l.on }))) };
  },
});
defineAction({
  name: 'list_caseload_care_gaps', title: 'List care gaps of my caseload', effect: 'read', permission: ['member.view'], description: 'The quality measures of this year that members of the cases you lead or back up have not met yet, for My Work.', input: z.object({}),
  run: async (ctx) => {
    const mine = await query<{ id: string; first_name: string | null; last_name: string | null }>(`select distinct m.id, ${goesBySql('m')} as first_name, m.last_name, ${memberNamesSql('m')} from o_episode e join o_member m on m.id = e.member_id and m.deleted_at is null where e.agency_id = $1 and ${OPEN_CASE} and (e.care_manager_id = $2 or e.backup_care_manager_id = $2)`, [ctx.agency.id, ctx.user.id]);
    const open = await visibleIds(ctx, 'member', mine.map((m) => m.id)); const people = mine.filter((m) => open.has(m.id));
    if (!people.length) return { gaps: [] };
    const s = settingsOfQuality(ctx); const y = agencyToday(ctx).slice(0, 4); const d = await load(ctx, `${y}-01-01`, `${y}-12-31`);
    d.members = new Map(people.flatMap((p) => { const one = d.members.get(p.id); return one ? [[p.id, one] as const] : []; }));
    const who = new Map(people.map((p) => [p.id, p]));
    const gaps = MEASURES.filter((m) => m.unit === 'members' && !s.off.includes(m.key)).flatMap((m) => m.lines(d).filter((l) => l.standing === 'gap').map((l) => ({ member_id: l.member_id, measure: m.name, detail: l.detail, first_name: who.get(l.member_id)?.first_name ?? null, last_name: who.get(l.member_id)?.last_name ?? null })));
    return { gaps: gaps.slice(0, 100) };
  },
});
defineAction({
  name: 'record_quality_entry', title: 'Record a quality follow-up, exception or exclusion', effect: 'change', permission: ['member.edit'], description: 'Closes a gap with what was done, or says why the member does not count this year. Only record what happened; the note should say the same.',
  input: z.object({ measure: key, member_id: z.uuid('Member is required.').describe('The member.'), kind: z.enum(['follow_up', 'exception', 'exclusion'], { error: 'Type is required.' }).describe('follow_up: what was done. exception: a reason it was not done. exclusion: the member does not count this year.'), day: z.iso.date('Date is required.').describe('The day it happened.'), reason: z.string().min(1, 'Reason is required.').describe('One of the reasons the measure allows (see get_quality_measure).'), details: z.string().trim().max(1000).optional().describe('More, if needed.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id); const m = measure(i.measure)!; const way = m.closes.find((c) => c.kind === i.kind); if (!way) throw fieldError('kind', 'This measure doesn’t use that entry type.'); if (!way.reasons.includes(i.reason)) throw fieldError('reason', 'Choose a reason from the list.'); if (i.day > agencyToday(ctx)) throw fieldError('day', 'The date cannot be in the future.');
    const [row] = await query<{ id: string }>(`insert into quality_entry (agency_id, member_id, measure, kind, day, reason, details, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id`, [ctx.agency.id, i.member_id, i.measure, i.kind, i.day, i.reason, i.details ?? null, ctx.user.id, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'quality', object: 'member', recordId: i.member_id, summary: `${m.name}: ${way.label.replace(/^Record /, '')}, ${i.reason}`, reason: i.details, ip: ctx.ip, userAgent: ctx.userAgent }); return { entry_id: row!.id };
  },
});
defineAction({
  name: 'list_quality_entries', title: 'List quality entries', effect: 'read', permission: ['member.view'], description: 'What staff recorded for one member and measure.', input: z.object({ measure: key, member_id: z.uuid('Member is required.').describe('The member.') }),
  run: async (ctx, i) => { await getRecord(ctx, 'member', i.member_id); return { entries: await query(`select e.id, e.kind, e.day::text, e.reason, e.details, u.name as author from quality_entry e left join "user" u on u.id = e.created_by where e.agency_id = $1 and e.member_id = $2 and e.measure = $3 and e.voided_at is null order by e.day desc`, [ctx.agency.id, i.member_id, i.measure]) }; },
});
defineAction({
  name: 'remove_quality_entry', title: 'Remove a quality entry', effect: 'change', permission: ['member.edit'], description: 'Takes back an entry made by mistake. The audit log keeps it.', input: z.object({ entry_id: z.uuid('Entry is required.').describe('The entry.') }),
  run: async (ctx, i) => {
    const [e] = await query<{ member_id: string; voided_at: Date | null; measure: string }>(`select member_id, voided_at, measure from quality_entry where id = $1 and agency_id = $2`, [i.entry_id, ctx.agency.id]); if (!e) throw notFound('Entry'); await getRecord(ctx, 'member', e.member_id); if (e.voided_at) throw conflict('This entry was already removed.');
    await query(`update quality_entry set voided_at = $2, voided_by = $3 where id = $1`, [i.entry_id, now(), ctx.user.id]); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'quality', object: 'member', recordId: e.member_id, summary: `${measure(e.measure)?.name ?? e.measure}: entry removed`, ip: ctx.ip, userAgent: ctx.userAgent }); return { ok: true };
  },
});
defineAction({
  name: 'save_quality_settings', title: 'Save quality settings', effect: 'change', permission: ['setup.agency'], description: 'Which measures the agency follows and the rate it aims for.', input: z.object({ measures: z.array(z.object({ key, on: z.boolean(), target: z.number().min(0).max(100).nullable() })).describe('Every measure with whether it is followed and its target in percent, or null.') }),
  run: async (ctx, i) => {
    const next: Settings = { off: i.measures.filter((m) => !m.on).map((m) => m.key), targets: Object.fromEntries(i.measures.filter((m) => m.target !== null).map((m) => [m.key, m.target!])) }; const before = settingsOfQuality(ctx);
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{quality}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]); ctx.agency.settings = { ...ctx.agency.settings, quality: next }; invalidateAgencySetup(ctx.agency.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: 'Changed quality measure settings', changes: { quality: { from: before, to: next } }, ip: ctx.ip }); return { ok: true };
  },
});
