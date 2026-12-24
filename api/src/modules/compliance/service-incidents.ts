// Incidents of SupportSync that touched this agency, beside the agency's own register (COMP-026). The agency reads what it was told and when, whether
// personal information was affected, and by when its notice was due. No other agency is named. Precedent: the Microsoft 365 service health page,
// where a tenant sees only the incidents that touch it.
import { z } from 'zod';
import { across } from '../../db/scope.js';
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { COMPONENTS, SEVERITY, STATES, type Component, type State } from '../platform-console/operations.js';
import { addBusinessDays } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { manages } from './flow.js';
import { reportConcern } from './privacy.js';
import { settingsFor } from './settings.js';

interface Row { id: string; number: string; title: string; severity: 1 | 2 | 3; state: State; component: Component; everyone: boolean; started_at: Date; resolved_at: Date | null; cause: string | null; follow_up: string | null; privacy_asked_at: Date | null; privacy_answer: string | null; opened_at: Date | null; updates: Array<{ at: string; state: State; text: string }> }
const sourceOf = (number: string) => `SupportSync incident ${number}`;
const touching = (agencyId: string, id: string | null = null) => across('controls', () => query<Row>(`select i.id, i.number, i.title, i.severity, i.state, i.component, i.everyone, i.started_at, i.resolved_at, i.cause, i.follow_up, i.privacy_asked_at, i.privacy_answer, (select min(x.at) from pc_incident_update x where x.incident_id = i.id) as opened_at,
    (select coalesce(jsonb_agg(jsonb_build_object('at', x.at, 'state', x.state, 'text', x.text) order by x.at desc), '[]') from pc_incident_update x where x.incident_id = i.id and (x.told > 0 or x.public)) as updates
  from pc_incident i where ($1 = any(i.agencies) or (i.everyone and i.started_at >= (select created_at from agency where id = $1))) and ($2::uuid is null or i.id = $2) order by i.state = 'resolved', i.started_at desc limit 200`, [agencyId, id]));

defineAction({
  name: 'list_service_incidents', title: 'SupportSync incidents', effect: 'read', permission: ['compliance.manage'], description: 'Incidents of SupportSync that affected this agency: status, dates, updates, and whether personal information was affected.', input: z.object({}),
  run: async (ctx: Ctx) => {
    if (!manages(ctx)) throw forbidden('Your role cannot see these incidents.'); const rows = await touching(ctx.agency.id); const s = await settingsFor(ctx.agency.id); const { calendar } = await agencySetup(ctx.agency.id);
    const kept = new Map((rows.length ? await query<{ id: string; number: string; source: string }>(`select id, number, source from o_privacy_incident where agency_id = $1 and deleted_at is null and source = any($2)`, [ctx.agency.id, rows.map((r) => sourceOf(r.number))]) : []).map((r) => [r.source, r]));
    return { notice_days: s.vendor_notice_business_days, confirmed: s.confirmed.includes('vendor_notice_business_days'), incidents: rows.map((r) => {
      const affected = r.privacy_answer === null ? 'undecided' : r.privacy_answer.startsWith('yes') ? 'yes' : 'no'; const own = kept.get(sourceOf(r.number));
      return { id: r.id, number: r.number, title: r.title, severity: SEVERITY[r.severity], component: COMPONENTS[r.component], state: r.state, state_name: STATES[r.state], started_at: r.started_at, resolved_at: r.resolved_at, cause: r.cause, follow_up: r.follow_up, affected, answered_at: r.privacy_asked_at,
        notice_due: affected === 'yes' && r.opened_at ? addBusinessDays(dayIn(ctx.agency.timezone, new Date(r.opened_at)), s.vendor_notice_business_days, calendar) : null, updates: r.updates.map((u) => ({ at: u.at, state: STATES[u.state], text: u.text })), own: own ? { id: own.id, number: own.number } : null };
    }) };
  },
});
defineAction({
  name: 'register_service_incident', title: 'Add a SupportSync incident to the agency’s register', effect: 'change', permission: ['compliance.manage'], description: 'Opens a privacy incident at the agency for an incident of SupportSync, so that the agency works through its own steps and dates.', input: z.object({ incident_id: z.uuid().describe('The SupportSync incident.') }),
  run: async (ctx: Ctx, i) => {
    if (!manages(ctx)) throw forbidden('Your role cannot do this.'); const [r] = await touching(ctx.agency.id, i.incident_id); if (!r) throw notFound('Incident');
    const source = sourceOf(r.number); const [has] = await query<{ number: string }>(`select number from o_privacy_incident where agency_id = $1 and deleted_at is null and source = $2`, [ctx.agency.id, source]); if (has) throw conflict(`This incident is already in your register as ${has.number}.`);
    const day = dayIn(ctx.agency.timezone, new Date(r.started_at)); const told = r.updates.at(-1)?.at;
    return reportConcern(ctx, { category: 'vendor_incident', occurred_on: day, ...(told ? { discovered_at: new Date(told).toISOString() } : {}), phi_involved: r.privacy_answer?.startsWith('yes') ? 'yes' : r.privacy_answer ? 'no' : 'undecided', ongoing: r.state !== 'resolved',
      what_happened: `${r.title}. SupportSync reported this incident as ${r.number}: ${COMPONENTS[r.component].toLowerCase()}, since ${usDay(day)}.` }, source);
  },
});
