// What the agency asks for each type of member incident: the facts that must be there, whether a supervisor reviews it first, who outside the
// agency must hear of it and by when, and what the reporter reads before saying whether they made a mandated report.
// Precedent: the form and notification rules by event type in RLDatix. No outside deadline is built in: each one is entered by the agency, and
// it says "Not confirmed" until the contract section or law it comes from is on it.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { picklistOptions, resolveObject } from '../../platform/engine.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import type { RecordRow } from '../../platform/types.js';
import { addBusinessDays } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { manages } from './flow.js';

registerSetupItem({ kind: 'incident_type', label: 'Incident type', permission: 'compliance.manage' });
export interface OutsideRule { id: string; to: string; contact: string | null; amount: number | null; unit: 'hours' | 'days' | 'business_days'; from: 'occurred' | 'submitted'; source: string | null }
export interface IncidentType { required: string[]; supervisor: boolean; mandated: boolean; guidance: string | null; checklist: string[]; reports: OutsideRule[] }
/** One report that somebody outside the agency must get, as it stands on the incident. */
export interface OutsideReport { key: string; to: string | null; contact: string | null; due: string | null; basis: string | null; confirmed: boolean; needed: boolean; made_at?: string | null; method?: string | null; person?: string | null; reference?: string | null; proof_id?: string | null; by_name?: string | null }
export const MANDATED = 'mandated';

const BLANK: IncidentType = { required: [], supervisor: true, mandated: false, guidance: null, checklist: [], reports: [] };
/** The one type whose own name says that a mandated report may be needed. The agency can change it. */
const starts = (type: string): IncidentType => (type === 'abuse_neglect_or_exploitation' ? { ...BLANK, mandated: true } : BLANK);
const TYPES = async (agencyId: string) => (await query<{ t: Record<string, IncidentType> | null }>(`select settings->'incident_types' as t from agency where id = $1`, [agencyId]))[0]?.t ?? {};
export const incidentType = async (agencyId: string, type: unknown): Promise<IncidentType> => ({ ...starts(String(type)), ...(await TYPES(agencyId))[String(type)] });

/** Facts of the report that a type can ask for. Those every report needs are left out. */
const askable = async (agencyId: string) => (await resolveObject(agencyId, 'incident_report')).fields.filter((f) => !f.readOnly && !f.required && !['type', 'owner_id'].includes(f.key)).map((f) => ({ key: f.key, label: f.label }));
const empty = (v: unknown) => v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length);
/** What this type still needs before the report can be submitted. */
export async function missingFacts(ctx: Ctx, r: RecordRow, t: IncidentType): Promise<string[]> { return (await askable(ctx.agency.id)).filter((f) => t.required.includes(f.key) && empty(r[f.key])).map((f) => f.label); }

const WORD = { hours: 'hour', days: 'day', business_days: 'working day' } as const;
export const ruleWords = (r: OutsideRule) => (r.amount ? `within ${count(r.amount, WORD[r.unit])} ${r.from === 'occurred' ? 'of the incident' : 'of the report'}` : 'no deadline entered');
async function dueOf(ctx: Ctx, rule: OutsideRule, occurred: Date, submitted: Date): Promise<string | null> {
  if (!rule.amount) return null; const from = rule.from === 'occurred' ? occurred : submitted;
  if (rule.unit !== 'business_days') return new Date(from.getTime() + rule.amount * (rule.unit === 'hours' ? 3_600_000 : 86_400_000)).toISOString();
  // A period in working days lasts to the end of its last day.
  const day = addBusinessDays(dayIn(ctx.agency.timezone, from), rule.amount, (await agencySetup(ctx.agency.id)).calendar);
  const [end] = await query<{ at: Date }>(`select ($1::date::timestamp at time zone $2) - interval '1 minute' as at`, [addDays(day, 1), ctx.agency.timezone]); return end!.at.toISOString();
}
export const plannedReports = (ctx: Ctx, t: IncidentType, occurred: Date, submitted: Date): Promise<OutsideReport[]> => Promise.all(t.reports.map(async (x) => ({ key: x.id, to: x.to, contact: x.contact, due: await dueOf(ctx, x, occurred, submitted), basis: x.source ?? ruleWords(x).replace(/^./, (c) => c.toUpperCase()), confirmed: Boolean(x.source), needed: true })));

/** A report from before the list was kept has its one line in the older fields. */
export const reportsOf = (r: RecordRow): OutsideReport[] => (r.outside_reports as OutsideReport[] | null) ?? (r.outside_report === 'yes' || r.mandated_report === 'yes' ? [{ key: r.outside_report === 'yes' ? 'first' : MANDATED, to: (r.outside_agency as string) ?? null, contact: null, due: (r.outside_due as string) ?? null, basis: (r.outside_due_basis as string) ?? null, confirmed: Boolean(r.outside_due_basis), needed: true, made_at: (r.outside_reported_at as string) ?? null, reference: (r.outside_reference as string) ?? null }] : []);
export const openReports = (r: RecordRow): OutsideReport[] => reportsOf(r).filter((x) => x.needed && !x.made_at).sort((a, b) => (a.due ?? '9').localeCompare(b.due ?? '9'));
/** The list column, the open items and the deadline beside the page follow the report that is due first; when all are made, the last one. */
export function reportFields(list: OutsideReport[]): Record<string, unknown> {
  const open = openReports({ outside_reports: list } as unknown as RecordRow); const made = list.filter((x) => x.needed && x.made_at).sort((a, b) => a.made_at!.localeCompare(b.made_at!)); const x = open[0] ?? made.at(-1);
  return { outside_reports: list, outside_agency: x?.to ?? null, outside_due: x?.due ?? null, outside_due_basis: x?.basis ?? null, outside_reference: open.length ? null : x?.reference ?? null, outside_reported_at: open.length ? null : x?.made_at ?? null };
}

const line = z.string().trim().min(1).max(300);
const RULE = z.object({
  id: z.string().max(60).nullish().describe('The line, or leave out for a new one.'), to: line.describe('Who must hear of it, such as a licensing office.'), contact: z.string().trim().max(500).nullish().describe('Phone, website or email of that office.'),
  amount: z.number().int().min(1).max(365).nullish().describe('How many hours or days.'), unit: z.enum(['hours', 'days', 'business_days']).describe('Counted in hours, days or working days.'), from: z.enum(['occurred', 'submitted']).describe('Counted from the incident or from the submitted report.'), source: z.string().trim().max(300).nullish().describe('The contract section or law. Without it the deadline says Not confirmed.'),
});
defineAction({
  name: 'list_incident_types', title: 'List what each incident type asks for', effect: 'read', permission: ['compliance.manage'], duty: true, description: 'For each type of incident report: required facts, review by a supervisor, outside reports with their deadlines, and the guidance on mandated reports.', input: z.object({}),
  run: async (ctx) => {
    const own = await TYPES(ctx.agency.id); const fields = await askable(ctx.agency.id);
    return { fields, types: (await picklistOptions(ctx.agency.id, 'incident_type')).filter((o) => o.active !== false).map((o) => ({ type: o.value, label: o.label, ...starts(o.value), ...own[o.value] })) };
  },
});
defineAction({
  name: 'save_incident_type', title: 'Change what an incident type asks for', effect: 'change', permission: ['compliance.manage'], duty: true, description: 'Sets the required facts, the review, the outside reports and the mandated report guidance of one incident type. Reports already submitted keep what they had.',
  input: z.object({
    type: z.string().min(1).describe('The incident type, from list_incident_types.'), required: z.array(z.string()).describe('Keys of the facts that must be filled in before submitting.'), supervisor: z.boolean().describe('A supervisor reviews it before compliance does.'),
    mandated: z.boolean().describe('The reporter is asked whether they made a mandated report.'), guidance: z.string().trim().max(8000).nullish().describe('The agency’s own guidance on mandated reports.'), checklist: z.array(line).max(20).describe('What the reporter goes through before answering.'), reports: z.array(RULE).max(10).describe('Who outside the agency must hear of it.'),
  }),
  run: async (ctx, i) => {
    if (!manages(ctx)) throw forbidden('Your role cannot change compliance settings.');
    const option = (await picklistOptions(ctx.agency.id, 'incident_type')).find((o) => o.value === i.type); if (!option) throw fieldError('type', 'Incident type: choose one from the list.');
    const known = new Set((await askable(ctx.agency.id)).map((f) => f.key)); if (i.required.some((k) => !known.has(k))) throw fieldError('required', 'Required facts: one of them is no longer on the report.');
    for (const x of i.reports) if (x.source && !x.amount) throw fieldError('reports', `${x.to}: enter how many hours or days the source gives.`);
    const before = await incidentType(ctx.agency.id, i.type); const next: IncidentType = { required: i.required, supervisor: i.supervisor, mandated: i.mandated, guidance: i.guidance || null, checklist: i.checklist, reports: i.reports.map((x) => ({ id: x.id || randomUUID(), to: x.to, contact: x.contact || null, amount: x.amount ?? null, unit: x.unit, from: x.from, source: x.source || null })) };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{incident_types}', coalesce(settings->'incident_types', '{}'::jsonb) || jsonb_build_object($2::text, $3::jsonb)) where id = $1`, [ctx.agency.id, i.type, JSON.stringify(next)]);
    await recordSetupChange(ctx, { kind: 'incident_type', item: i.type, label: `Incident type: ${option.label}`, before: { ...before }, after: { ...next } });
    return { ok: true };
  },
});
