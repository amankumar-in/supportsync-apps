// Partner users: people at an organization who sign in to the agency's partner page with a code by email. They see the referrals of their own organization, never a member search, and lose access the moment they or
// the organization are set inactive (EXCH-203).
import { z } from 'zod';
import { env } from '../../env.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { phoneText } from '../../lib/words.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { sysUpdate } from '../clinical/common.js';
import { queueOutbox } from '../scheduling/tables.js';
import type { Session } from './access.js';

export const partnerPage = (ctx: Pick<Ctx, 'agency'>) => `${env.WEB_ORIGINS[0] ?? ''}/partner/${ctx.agency.slug}`;
export async function usersOf(agencyId: string, s: Session): Promise<{ name: string; organization: string }> {
  const [o] = await query<{ name: string }>(`select name from o_organization where agency_id = $1 and id = $2`, [agencyId, s.organization_id]); return { name: s.name, organization: o?.name ?? '' };
}
defineAction({ name: 'get_partner_page', title: 'Get the address of the partner page', effect: 'read', permission: ['organization.view'], description: 'The web address where partner users sign in.', input: z.object({}), run: async (ctx) => ({ url: partnerPage(ctx) }) });
defineAction({
  name: 'invite_partner_user', title: 'Invite a partner user', effect: 'final', permission: ['partners.manage'], description: 'Emails a partner user the address of the partner page. The email holds nothing about members.',
  input: z.object({ partner_user_id: z.uuid().describe('The partner user.') }),
  run: async (ctx, i) => {
    const u = await getRecord(ctx, 'partner_user', i.partner_user_id); const o = await getRecord(ctx, 'organization', String(u.organization_id)); if (u.status === 'inactive') throw badRequest('This partner user is inactive.'); if (o.status === 'inactive') throw badRequest('This organization is inactive.');
    await queueOutbox({ agencyId: ctx.agency.id, channel: 'email', to: String(u.email), kind: 'partner_invitation', at: now(), subject: `Referrals from ${ctx.agency.name}`, body: `${ctx.agency.name} gave you access to the referrals between ${String(o.name)} and ${ctx.agency.name}.\n\nSign in with this email address:\n${partnerPage(ctx)}\n\nThere is no password. We email you a code each time.${ctx.agency.phone ? `\n\nQuestions? Call ${phoneText(ctx.agency.phone)}.` : ''}` });
    return { partner_user: await sysUpdate(ctx, 'partner_user', String(u.id), { invited_at: now().toISOString() }) };
  },
});
