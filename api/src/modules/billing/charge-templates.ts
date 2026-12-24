// Charge templates (the services of a common visit, entered together) and favorite codes, for one person or the whole agency.
// Precedent: superbill templates in Kareo and AdvancedMD. A template never carries a diagnosis or an amount: those come from the visit and the rates.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden, notFound, needs } from '../../lib/errors.js';
import { defineAction, fieldError } from './access.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord } from '../../platform/engine.js';
import { codeStatus } from './checks.js';
import { refuseOutside } from './code-dates.js';
import { createCharge, loadCodes } from './lines.js';

registerDdl(
  `create table if not exists charge_template (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text, name text not null, program_id uuid, lines jsonb not null, active boolean not null default true, created_by text not null, created_at timestamptz not null, updated_at timestamptz not null)`,
  `create index if not exists charge_template_idx on charge_template (agency_id, active)`,
  `create table if not exists favorite_code (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text, kind text not null, code text not null, modifiers text not null default '', label text, created_at timestamptz not null)`,
  `create unique index if not exists favorite_code_one on favorite_code (agency_id, coalesce(user_id, ''), kind, code, modifiers)`,
);
interface Template { id: string; user_id: string | null; name: string; program_id: string | null; lines: Array<z.output<typeof line>>; active: boolean }
const line = z.object({ service_code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]\d{3}[A-Z0-9]$/, 'Enter a 5-character procedure code.').describe('Procedure code.'), modifiers: z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{2}$/, 'Enter 2 letters or digits.')).max(4).default([]).describe('Modifiers.'), units: z.number().min(0).max(999).nullable().default(null).describe('Units. Null: worked out from the minutes and the unit rule.'), place_of_service: z.string().max(2).nullable().default(null).describe('Place of service code.'), telehealth: z.boolean().default(false).describe('Telehealth.'),
  pointers: z.array(z.number().int().min(1).max(4)).max(4).default([]).describe('Which diagnoses of the visit this service points to, 1 for the first, the main one first. Empty: all of them.') });
const LETTERS = ['A', 'B', 'C', 'D'];
/** The diagnoses one service points to, in its own order. */
function pointed(l: { service_code: string; pointers?: number[] }, diagnoses: string[]): string[] {
  if (!l.pointers?.length || !diagnoses.length) return diagnoses; const missing = l.pointers.find((p) => !diagnoses[p - 1]);
  if (missing) throw fieldError('diagnoses', `${l.service_code} points to diagnosis ${LETTERS[missing - 1]}. Enter ${missing} diagnoses, or change the template.`);
  return [...new Set(l.pointers)].map((p) => diagnoses[p - 1]!);
}
/** Every code and its modifiers must be in the code library before one charge is made, so a set is added whole or not at all. */
async function known(ctx: Ctx, lines: Array<{ service_code: string; modifiers: string[] }>, path: string): Promise<void> {
  const codes = await loadCodes(ctx);
  for (const l of lines) {
    const status = codeStatus(codes, l.service_code, l.modifiers);
    if (status === 'unknown_code') throw needs(`Procedure code ${l.service_code} is not in the code library. Add it under Service codes first.`, { to: '/billing/setup/codes', label: 'Open Service codes', may: 'service_code.create' }, path);
    if (status === 'unlisted_modifiers') throw fieldError(path, `${l.service_code} with ${l.modifiers.length ? `modifiers ${l.modifiers.join(', ')}` : 'no modifier'} isn't a valid combination in the code library.`);
  }
}
/** Changing what everyone uses is billing setup work. */
const forAll = (ctx: Ctx) => ctx.can('service_code.edit');
const mine = async (ctx: Ctx, id: string): Promise<Template> => { const [t] = await query<Template>(`select * from charge_template where id = $1 and agency_id = $2 and (user_id is null or user_id = $3)`, [id, ctx.agency.id, ctx.user.id]); if (!t) throw notFound('Charge template'); return t; };

defineAction({
  name: 'list_charge_templates', title: 'List charge templates', effect: 'read', permission: ['service_line.view'], description: 'The charge templates this person can use: their own and the agency’s.', input: z.object({ all: z.boolean().default(false).describe('Also the ones turned off.') }),
  run: async (ctx, i) => ({ can_share: forAll(ctx), templates: await query(`select t.id, t.name, t.program_id, t.lines, t.active, t.user_id is null as shared, p.name as program from charge_template t left join o_program p on p.id = t.program_id where t.agency_id = $1 and (t.user_id is null or t.user_id = $2) and (t.active or $3) order by lower(t.name)`, [ctx.agency.id, ctx.user.id, i.all]) }),
});
defineAction({
  name: 'save_charge_template', title: 'Save a charge template', effect: 'change', permission: ['service_line.create'], description: 'Makes or changes a template of services entered together. No diagnosis and no amount: those come from the visit and the rates.',
  input: z.object({ template_id: z.uuid().optional().describe('The template to change. Left out: a new one.'), name: z.string().trim().min(1, 'Name is required.').max(120).describe('Name.'), program_id: z.uuid().nullable().optional().describe('Program the charges are for.'), shared: z.boolean().default(false).describe('true: all staff. false: only you.'), active: z.boolean().default(true).describe('false: kept but not offered.'), lines: z.array(line).min(1, 'Add at least one service.').max(50, 'A template can have 50 services at most.').describe('The services.') }),
  run: async (ctx, i) => {
    const before = i.template_id ? await mine(ctx, i.template_id) : null; if ((i.shared || (before && !before.user_id)) && !forAll(ctx)) throw forbidden('Your role cannot change templates for all staff.'); await known(ctx, i.lines, 'lines');
    const v = [i.name, i.program_id ?? null, JSON.stringify(i.lines), i.active, i.shared ? null : before?.user_id ?? ctx.user.id, now()];
    const [t] = before ? await query<Template>(`update charge_template set name = $2, program_id = $3, lines = $4, active = $5, user_id = $6, updated_at = $7 where id = $1 returning *`, [before.id, ...v]) : await query<Template>(`insert into charge_template (agency_id, name, program_id, lines, active, user_id, created_at, updated_at, created_by) values ($1,$2,$3,$4,$5,$6,$7,$7,$8) returning *`, [ctx.agency.id, ...v, ctx.user.id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `${before ? 'Changed' : 'Added'} the charge template ${i.name}`, ip: ctx.ip }); return { template: t };
  },
});
defineAction({
  name: 'delete_charge_template', title: 'Delete a charge template', effect: 'change', permission: ['service_line.create'], description: 'Deletes a template. Charges made from it stay.', input: z.object({ template_id: z.uuid('Template is required.').describe('The template.') }),
  run: async (ctx, i) => { const t = await mine(ctx, i.template_id); if (!t.user_id && !forAll(ctx)) throw forbidden('Your role cannot change templates for all staff.'); await query(`delete from charge_template where id = $1`, [t.id]); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Deleted the charge template ${t.name}`, ip: ctx.ip }); return { ok: true }; },
});
defineAction({
  name: 'add_template_charges', title: 'Add charges from a template', effect: 'final', permission: ['service_line.create'], description: 'Adds one charge for each service of a template, for one member and day. Each is checked like any charge; one with a problem is held.',
  input: z.object({ template_id: z.uuid('Template is required.').describe('The template.'), member_id: z.uuid('Member is required.').describe('The member.'), service_date: z.iso.date('Date of service is required.').describe('Date of service.'), diagnoses: z.array(z.string().trim().toUpperCase().max(8)).max(4).default([]).describe('Diagnosis codes from the visit.'), rendering_user_id: z.string().nullable().optional().describe('Who gave the services.'), minutes: z.number().min(0).max(1440).nullable().optional().describe('Minutes, for services billed by time.'), payer_id: z.uuid().nullable().optional().describe('Payer, when not the member’s first.'), program_id: z.uuid().nullable().optional().describe('Program. Left out: the template’s.'), episode_id: z.uuid().nullable().optional().describe('Episode.'), place_of_service: z.string().max(2).nullable().optional().describe('Place of service, when the template has none.') }),
  run: async (ctx, { template_id: id, ...i }) => {
    const t = await mine(ctx, id); if (!t.active) throw fieldError('template_id', 'This template is turned off.'); await known(ctx, t.lines, 'template_id'); await getRecord(ctx, 'member', i.member_id); const lines = t.lines.map((l) => ({ ...l, dx: pointed(l, i.diagnoses) })); for (const l of lines) await refuseOutside(ctx, i.service_date, { code: l.service_code, modifiers: l.modifiers, place: l.place_of_service, diagnoses: l.dx }); const charges = [];
    for (const l of lines) charges.push(await createCharge(ctx, { ...i, diagnoses: l.dx, program_id: i.program_id ?? t.program_id, service_code: l.service_code, modifiers: l.modifiers, ...(l.units !== null ? { units: l.units } : {}), place_of_service: l.place_of_service ?? i.place_of_service ?? null, telehealth: l.telehealth }));
    return { charges: charges.map((c) => ({ id: c.id, number: c.number, status: c.status, service_code: c.service_code })) };
  },
});
defineAction({
  name: 'list_favorite_codes', title: 'List favorite codes', effect: 'read', permission: ['service_line.view'], description: 'Favorite service or diagnosis codes, the person’s own and the agency’s.', input: z.object({}),
  run: async (ctx) => ({ can_share: forAll(ctx), codes: await query(`select id, kind, code, modifiers, label, user_id is null as shared from favorite_code where agency_id = $1 and (user_id is null or user_id = $2) order by code, modifiers`, [ctx.agency.id, ctx.user.id]) }),
});
defineAction({
  name: 'set_favorite_code', title: 'Add or remove a favorite code', effect: 'change', permission: ['service_line.view'], description: 'Marks a service or diagnosis code as a favorite, so it is offered first.', input: z.object({ kind: z.enum(['service', 'diagnosis'], { error: 'Type is required.' }).describe('service or diagnosis.'), code: z.string().trim().toUpperCase().min(3, 'Code is required.').max(8).describe('The code.'), modifiers: z.string().trim().toUpperCase().max(12).default('').describe('Modifiers of a service code, with spaces between.'), label: z.string().trim().max(300).optional().describe('Its description.'), on: z.boolean().describe('true: add. false: remove.'), shared: z.boolean().default(false).describe('For all staff.') }),
  run: async (ctx, i) => {
    if (i.shared && !forAll(ctx)) throw forbidden('Your role cannot change favorites for all staff.'); const who = i.shared ? null : ctx.user.id;
    if (i.on) await query(`insert into favorite_code (agency_id, user_id, kind, code, modifiers, label, created_at) values ($1,$2,$3,$4,$5,$6,$7) on conflict do nothing`, [ctx.agency.id, who, i.kind, i.code, i.modifiers, i.label ?? null, now()]); else await query(`delete from favorite_code where agency_id = $1 and user_id is not distinct from $2 and kind = $3 and code = $4 and modifiers = $5`, [ctx.agency.id, who, i.kind, i.code, i.modifiers]); return { ok: true };
  },
});
