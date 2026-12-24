// Business hours, the days that count as business days, and the first month of the fiscal year: one part of the agency profile, kept where each is used.
// Precedent: Salesforce Setup, "Business Hours" and "Fiscal Year". The hours decide when a reply is due; the days decide deadlines; the month decides quarters in reports.
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { badRequest } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { checkedHours } from '../messaging/hours.js';
import { messagingSettings, saveMessagingSettings } from '../messaging/settings.js';
import { getSettings, saveSettings } from '../reports/store.js';
import { agencySetup, saveAgencySetup } from '../workflow/store.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
async function nowSet(ctx: Ctx) {
  const [work, reports] = await Promise.all([agencySetup(ctx.agency.id), getSettings(ctx.agency.id)]);
  return { office_hours: messagingSettings(ctx.agency).officeHours ?? null, workweek: work.workweek, fiscal_start: reports.fiscalStart, holidays: work.ownHolidays.length };
}
defineAction({ name: 'get_agency_hours', title: 'View business hours', description: 'The agency’s business hours, business days, first month of the fiscal year and how many holidays are listed.', effect: 'read', permission: ['setup.agency'], input: z.object({}), run: nowSet });
defineAction({
  name: 'save_agency_hours', title: 'Change business hours', effect: 'change', permission: ['setup.agency'],
  description: 'Changes the business hours (they decide when a reply is due and when the after-hours reply goes out), the business days (they decide deadlines) or the first month of the fiscal year (it decides quarters in reports).',
  input: z.object({
    office_hours: z.record(z.string(), z.object({ from: z.string(), to: z.string() }).nullable()).nullable().optional().describe('Open from and to for each day (sun, mon, tue, wed, thu, fri, sat) as HH:mm; null for always open'),
    workweek: z.array(z.number().int().min(0).max(6)).min(1, 'Choose at least one business day.').max(7).optional().describe('The business days as numbers, 0 for Sunday to 6 for Saturday'),
    fiscal_start: z.number().int().min(1).max(12).optional().describe('The first month of the fiscal year, 1 to 12'),
  }),
  run: async (ctx, i) => {
    const before = await nowSet(ctx); const said: string[] = []; const changes: Record<string, { from: unknown; to: unknown }> = {};
    if (i.office_hours !== undefined) { const hours = checkedHours(i.office_hours); if (JSON.stringify(hours) !== JSON.stringify(before.office_hours)) { await saveMessagingSettings(ctx, { officeHours: hours }); said.push('business hours'); changes.office_hours = { from: before.office_hours, to: hours }; } }
    if (i.workweek) { const days = [...new Set(i.workweek)].sort((a, b) => a - b); if (days.join() !== before.workweek.join()) { await saveAgencySetup(ctx.agency.id, ctx.user.id, { workweek: days }); const words = (d: number[]) => d.map((x) => DAYS[x]).join(', '); said.push('business days'); changes.workweek = { from: words(before.workweek), to: words(days) }; } }
    if (i.fiscal_start && i.fiscal_start !== before.fiscal_start) { await saveSettings(ctx.agency.id, { fiscalStart: i.fiscal_start }); said.push('the start of the fiscal year'); changes.fiscal_start = { from: MONTHS[before.fiscal_start - 1], to: MONTHS[i.fiscal_start - 1] }; }
    if (!said.length) throw badRequest('Nothing to change.');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'agency', recordId: ctx.agency.id, summary: `Changed ${said.join(' and ')}`, changes, ip: ctx.ip, userAgent: ctx.userAgent });
    return nowSet(ctx);
  },
});
