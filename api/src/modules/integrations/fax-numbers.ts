// Where a fax may go: only to a number that somebody confirmed with the receiver (PLAT-220). An organization keeps it under Referral routes, a health plan in the route register.
// A number that is typed, or that stands on a form, is not recorded and gets nothing. Precedent: the verified recipients of Epic's fax directory.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { fieldError } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';

export interface FaxNumber { id: string; name: string; number: string; confirmed_on: string | null; confirmed_with: string | null; plan: boolean }
export const faxNumbers = (agencyId: string): Promise<FaxNumber[]> => query<FaxNumber>(`select r.id::text as id, o.name, r.value as number, r.confirmed_on::text as confirmed_on, r.confirmed_with, false as plan from o_partner_route r join o_organization o on o.id = r.organization_id and o.deleted_at is null
    where r.agency_id = $1 and r.kind = 'fax' and coalesce(r.status, 'active') = 'active' and r.deleted_at is null and r.confirmed_on is not null
  union all select r.id::text, coalesce(p.short_name, p.name), r.destination, r.confirmed_on::text, r.confirmation_reference, true from o_billing_route r join o_payer p on p.id = r.payer_id and p.deleted_at is null
    where r.agency_id = $1 and r.transaction = 'plan_forms' and r.route_type = 'fax' and r.status = 'approved' and r.deleted_at is null and r.destination is not null
  order by 2`, [agencyId]);
const digits = (s: string) => s.replace(/\D/g, '').slice(-10);
/** The recorded number this one is, or a refusal. Asked right before the pages leave. */
export async function recordedFax(ctx: Ctx, number: string, field = 'number'): Promise<FaxNumber> {
  const want = digits(number); if (want.length < 10) throw fieldError(field, 'Fax number is required.');
  const found = (await faxNumbers(ctx.agency.id)).find((f) => digits(f.number) === want); if (!found) throw fieldError(field, 'This fax number is not recorded, so nothing was sent. Add it to the organization under Referral routes, with who confirmed it.'); return found;
}
defineAction({
  name: 'list_fax_numbers', title: 'List fax numbers', effect: 'read', permission: ['document_send.create'], description: 'The fax numbers that were confirmed with the receiver, of organizations and health plans. A fax goes to no other number.', input: z.object({}),
  run: async (ctx) => ({ numbers: await faxNumbers(ctx.agency.id) }),
});
