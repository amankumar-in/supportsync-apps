// A member tells the agency about somebody who could use help: one of the ways a lead arrives (SCRM-015).
// Precedent: the "refer a friend" form of member portals. The lead names nobody but the person who could use help.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { createRecord } from '../../platform/engine.js';
import { logEvent, noPreview, portalCtx, type View } from './service.js';

export const referInput = z.object({
  first_name: z.string().trim().min(1, 'Enter their first name.').max(80), last_name: z.string().trim().max(80).optional(),
  phone: z.string().trim().min(10, 'Enter a phone number with its area code.').max(30), note: z.string().trim().max(500).optional(),
  agreed: z.literal(true, { error: 'Ask them first whether we may call.' }),
});
const DAY_LIMIT = 5;

export async function referSomeone(view: View, input: z.infer<typeof referInput>) {
  noPreview(view);
  if (!view.self) throw forbidden('Only the member can send this.');
  const ctx = portalCtx(view.agency, 'Member (member website)', view.ip);
  const [sent] = await query<{ n: number }>(`select count(*)::int as n from portal_event where agency_id = $1 and account_id = $2 and action = 'referred_someone' and agency_day($1, at) = $3::date`, [view.agency.id, view.account?.id ?? null, agencyToday(ctx)]);
  if ((sent?.n ?? 0) >= DAY_LIMIT) throw badRequest('You have sent several names today. Please call us for more.');
  await createRecord(ctx, 'lead', {
    type: 'member', first_name: input.first_name, last_name: input.last_name || null, phone: input.phone, need: input.note || null,
    source: 'Member website', source_detail: 'A member says this person agreed to a call',
  }, { system: true });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'referred_someone' });
  return { ok: true };
}
