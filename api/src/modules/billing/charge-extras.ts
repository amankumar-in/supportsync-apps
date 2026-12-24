// The drug on a charge (NDC), a hold a person puts on, credit moved between members, and expected charges for booked visits.
// Precedent: charge entry and the visit forecast in athenahealth; the NDC follows 837P loop 2410 and the shaded part of CMS-1500 box 24.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { defineAction, fieldError } from './access.js';
import { agencyPicklists, getRecord } from '../../platform/engine.js';
import { expandRows, INACTIVE_STATUSES, loadRows } from '../scheduling/events.js';
import { startOfDay } from '../scheduling/tz.js';
import { projectVisit, recheckLine } from './lines.js';
import { transferCredit } from './member-billing.js';
import { get, n, round2, update } from './store.js';

const open = (l: Record<string, unknown>) => ['ready', 'held', 'encounter_only'].includes(String(l.status)) && !l.claim_id;
const chargeId = z.uuid('Charge is required.').describe('The charge.');

defineAction({
  name: 'set_charge_drug', title: 'Set the drug on a charge', effect: 'final', permission: ['service_line.edit'], description: 'Sets the National Drug Code, quantity and unit of a drug given during the service. It goes on the claim with the procedure code. Leave ndc empty to remove it.',
  input: z.object({ charge_id: chargeId, ndc: z.string().trim().nullable().describe('National Drug Code from the package: 11 digits, hyphens allowed.'), quantity: z.number().positive('Quantity must be more than 0.').max(9_999_999).nullable().optional().describe('Drug quantity, in the drug unit.'), unit: z.enum(['F2', 'GR', 'ME', 'ML', 'UN']).nullable().optional().describe('F2: international unit. GR: gram. ME: milligram. ML: milliliter. UN: unit (each).') }),
  run: async (ctx, i) => {
    const line = await get(ctx, 'service_line', i.charge_id); if (!open(line)) throw badRequest('This charge is on a claim. Correct it with a replacement claim instead of editing it.');
    const ndc = String(i.ndc ?? '').replace(/[-\s]/g, '');
    // Ten digits do not say which part needs the zero, so the person adds it.
    if (ndc && !/^\d{11}$/.test(ndc)) throw fieldError('ndc', /^\d{10}$/.test(ndc) ? 'This NDC has 10 digits. Add the zero to make 5-4-2.' : 'Enter an 11-digit NDC.');
    if (ndc && !i.quantity) throw fieldError('quantity', 'Quantity is required.'); if (ndc && !i.unit) throw fieldError('unit', 'Unit is required.');
    await update(ctx, 'service_line', line.id, { ndc: ndc || null, ndc_quantity: ndc ? i.quantity : null, ndc_unit: ndc ? i.unit : null }, ndc ? `Drug ${ndc}` : 'Drug removed');
    return { charge: await recheckLine(ctx, line.id) };
  },
});
defineAction({
  name: 'hold_charge', title: 'Put a charge on hold', effect: 'final', permission: ['service_line.edit'], description: 'Keeps a charge off claims until a person releases it. The reasons are the agency’s Hold reason list.',
  input: z.object({ charge_id: chargeId, reason: z.string().min(1, 'Reason is required.').describe('A value of the Hold reason list.'), note: z.string().trim().max(200).nullable().optional().describe('What it is waiting for.') }),
  run: async (ctx, i) => {
    const line = await get(ctx, 'service_line', i.charge_id); if (!open(line)) throw badRequest('Only a charge that is not on a claim can be put on hold.');
    const options = (await agencyPicklists(ctx.agency.id)).find((p) => p.key === 'hold_reason')?.options ?? []; const option = options.find((o) => o.value === i.reason && o.active !== false); if (!option) throw fieldError('reason', 'Choose a hold reason from the list.');
    await update(ctx, 'service_line', line.id, { manual_hold: { reason: i.reason, label: option.label, note: i.note || null, by: ctx.user.id, by_name: ctx.user.name, at: now().toISOString() } }, `Put on hold: ${option.label}${i.note ? `. ${i.note}` : ''}`);
    return { charge: await recheckLine(ctx, line.id) };
  },
});
defineAction({
  name: 'release_charge', title: 'Release a charge from hold', effect: 'final', permission: ['service_line.edit'], description: 'Ends a hold that a person put on a charge. The charge is checked again and stays held if a check still fails.', input: z.object({ charge_id: chargeId }),
  run: async (ctx, i) => { const line = await get(ctx, 'service_line', i.charge_id); if (!line.manual_hold) throw badRequest('This charge isn’t on a manual hold. Fix the problems its checks list.'); await update(ctx, 'service_line', line.id, { manual_hold: null }, 'Released from hold'); return { charge: await recheckLine(ctx, line.id) }; },
});
defineAction({
  name: 'transfer_member_credit', title: 'Transfer credit to another member', effect: 'final', permission: ['member.view'], description: 'Moves unapplied credit from one member’s account to another’s, for example when one person pays for two members. Both accounts keep an entry.',
  input: z.object({ from_member_id: z.uuid('Member is required.').describe('The member who has the credit.'), to_member_id: z.uuid('Choose the member who gets the credit.').describe('The member who gets it.'), amount: z.number().positive('Amount must be more than 0.').describe('Amount in dollars.'), reason: z.string().trim().min(3, 'Reason is required.').max(150).describe('Why the money moves. Do not name the other member.') }),
  run: async (ctx, i) => transferCredit(ctx, i),
});
defineAction({
  name: 'get_expected_charges', title: 'Get expected charges', effect: 'read', permission: ['reports.view'], description: 'What booked, billable appointments should bring in: the code, charge and expected payment of each visit from the member’s coverage and the contract rate, by week. A visit without a code or rate says what is missing.',
  input: z.object({ days: z.coerce.number().int().min(1).max(92).default(28).describe('How many days ahead. Not used with a last day.'), from: z.iso.date().nullish().describe('First day, today or later. Empty for today.'), to: z.iso.date().nullish().describe('Last day, at most 92 days from the first.') }),
  run: async (ctx, i) => {
    if (!ctx.can('service_line.view')) throw forbidden('Your role does not include charges.');
    const current = agencyToday(ctx); const today = i.from && i.from > current ? i.from : current; const last = i.to ?? addDays(today, i.days - 1);
    if (last < today) throw fieldError('to', 'The last day must be today or later, and not before the first day.'); if (last > addDays(today, 91)) throw fieldError('to', 'Choose at most 92 days.');
    const tz = ctx.agency.timezone; const from = startOfDay(today, tz); const to = startOfDay(addDays(last, 1), tz);
    const sites = new Map((await query<{ id: string; name: string }>(`select id, name from o_site where agency_id = $1`, [ctx.agency.id])).map((x) => [x.id, x.name]));
    const rows = (await loadRows(ctx.agency.id, from, to, { tagged: true })).filter((r) => r.kind === 'appointment'); const { instances } = await expandRows(ctx.agency.id, rows, from, to, tz); const cache = new Map<string, unknown>(); const visits: Array<{ event_id: string; start: string; date: string; member_id: string; member: string; member_number: string; code: string | null; modifiers: string[]; units: number | null; payer: string | null; site: string | null; charge: number | null; expected: number | null; missing: string | null }> = [];
    const booked = instances.filter((v) => !INACTIVE_STATUSES.includes(v.row.status) && v.row.status !== 'no_show' && v.row.billable !== false && !v.row.note_id).sort((a, b) => a.start.getTime() - b.start.getTime());
    const names = new Map<string, { name: string; number: string } | null>(); const caseMonths = new Set<string>(); let hidden = 0;
    for (const v of booked) for (const memberId of new Set([v.row.member_id, ...(v.row.is_group ? (v.row.member_ids ?? []) : [])].filter(Boolean) as string[])) {
      if (!names.has(memberId)) names.set(memberId, await getRecord(ctx, 'member', memberId).then((m) => ({ name: [m.last_name, m.first_name].filter(Boolean).join(', '), number: String(m.number) }), () => null));
      const m = names.get(memberId); if (!m) { hidden++; continue; }
      const date = dayIn(tz, v.start); const p = await projectVisit(ctx, { member_id: memberId, staff_id: v.row.staff_id, program_id: v.row.program_id, episode_id: v.row.episode_id, payer_id: (v.row.payer_id as string) ?? null, date, minutes: Math.round((v.end.getTime() - v.start.getTime()) / 60000), telehealth: ['video', 'phone'].includes(String(v.row.location_type)), service_code: (v.row.service_code as string) ?? null, self_pay: Boolean(v.row.self_pay) }, cache);
      // A monthly case rate is paid once a month, however many visits are booked.
      const key = p.monthly ? `${memberId}|${p.contract_id}|${date.slice(0, 7)}` : null; const again = Boolean(key && caseMonths.has(key)); if (key) caseMonths.add(key);
      visits.push({ event_id: v.row.id, start: v.start.toISOString(), date, member_id: memberId, member: m.name, member_number: m.number, code: p.code, modifiers: p.modifiers, units: p.units, payer: p.payer, site: sites.get(String(v.row.site_id)) ?? null, charge: p.charge, expected: again ? 0 : p.expected, missing: p.missing });
    }
    const sum = (w: typeof visits) => ({ visits: w.length, priced: w.filter((x) => !x.missing).length, charge: round2(w.reduce((t, x) => t + n(x.charge), 0)), expected: round2(w.reduce((t, x) => t + n(x.expected), 0)) });
    const weeks: Array<{ from: string; to: string } & ReturnType<typeof sum>> = [];
    for (let d = today; d <= last; d = addDays(d, 7)) { const end = addDays(d, 6) > last ? last : addDays(d, 6); weeks.push({ from: d, to: end, ...sum(visits.filter((x) => x.date >= d && x.date <= end)) }); }
    const by = (of: (x: (typeof visits)[number]) => string | null) => [...new Set(visits.map(of))].sort((a, b) => (a === null ? 1 : b === null ? -1 : a.localeCompare(b, 'en'))).map((name) => ({ name, ...sum(visits.filter((x) => of(x) === name)) }));
    return { from: today, to: last, weeks, by_site: by((x) => x.site), by_payer: by((x) => x.payer), visits, hidden };
  },
});
