// Contact with somebody on the care team who works elsewhere (CLIN-164). Precedent: Salesforce Health Cloud's care team actions, with the product's own
// may-share check first: a "no" holds the call or the message and says why. What was told goes into the disclosure log. Referrals and secure summaries
// have the same check in referrals.ts and messaging/outside-summary.ts.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { keepRefusal } from '../compliance/disclosures.js';
import { logEvent } from './common.js';
import { canDisclose, logDisclosure } from './consents.js';
import { disclosureCategories } from './rules.js';

/** Why nothing about the member's care may go to this person now, or null. Colleagues of the agency need no permission. The basis is the one staff recorded on the care team. */
export async function careTeamProblem(ctx: Ctx, id: string, how: 'message' | 'call' = 'message'): Promise<string | null> {
  const person = await getRecord(ctx, 'care_team_member', id, { system: true }); const name = String(person.name);
  if (person.kind === 'internal') return null;
  if (person.active === false) return `${name} is no longer on the care team.`;
  const basis = String(person.sharing_basis ?? 'none');
  if (basis === 'none') return `No sharing basis is recorded for ${name}. Record it on the care team first.`;
  // The member agreed while they were there. That covers a call they take part in, not a message sent later.
  if (basis === 'member_present' && how === 'message') return `The member agreed to share with ${name} only while present. A message needs another sharing basis.`;
  if (basis === 'release' || basis === 'ascmi') {
    const [consent] = person.consent_id ? await openTags('consent check', () => query<{ status: string; number: string }>(`select status, number from o_consent where agency_id = $1 and id = $2 and member_id = $3 and deleted_at is null`, [ctx.agency.id, person.consent_id, person.member_id])) : [];
    if (!consent) return `The consent for sharing with ${name} is not linked on the care team. Link it first.`;
    if (!['active', 'expiring'].includes(consent.status)) return `The consent for sharing with ${name} is no longer in effect.`;
  }
  const check = await canDisclose(ctx, { memberId: String(person.member_id), category: 'general_medical', recipientName: name, recipientOrganizationId: (person.organization_id as string | null) ?? null, purpose: 'care_coordination' });
  return check.allowed ? null : check.reason;
}

defineAction({
  name: 'show_care_team_sharing', title: 'Show sharing with care team member', effect: 'read', permission: ['care_team_member.view'],
  description: 'Whether information about the member may be shared with an outside care team member by phone or message now, and why not.',
  input: z.object({ care_team_member_id: z.uuid('Care team member is required.').describe('The outside care team member.') }),
  run: async (ctx, i) => { await getRecord(ctx, 'care_team_member', i.care_team_member_id); return { call: await careTeamProblem(ctx, i.care_team_member_id, 'call'), message: await careTeamProblem(ctx, i.care_team_member_id) }; },
});

defineAction({
  name: 'log_care_team_call', title: 'Log call to care team', effect: 'draft', permission: ['care_team_member.view'],
  description: 'Records a phone call to an outside care team member: whether they were reached and which kinds of information were shared, after the may-share check.',
  input: z.object({
    care_team_member_id: z.uuid('Care team member is required.').describe('The outside care team member.'),
    outcome: z.enum(['reached', 'voicemail', 'no_answer'], 'Outcome is required.').describe('Reached, voicemail left, or no answer.'),
    categories: z.array(z.enum(disclosureCategories)).default([]).describe('The kinds of information that were shared. Empty when nothing about the member was told.'),
    purpose: z.string().max(60).default('care_coordination').describe('Why it was shared.'),
    description: z.string().trim().max(2000).default('').describe('What was discussed, without clinical detail.'),
    part2_notice: z.boolean().default(false).describe('The notice that goes with substance use treatment records was given.'),
  }),
  run: async (ctx, i) => {
    const person = await getRecord(ctx, 'care_team_member', i.care_team_member_id); if (person.kind === 'internal') throw badRequest('This person works at your agency.');
    if (i.outcome !== 'reached' && i.categories.length) throw fieldError('categories', 'Information is shared only when the person was reached. Leave no health information in a voicemail.');
    if (i.outcome === 'reached' && i.categories.length && !i.description) throw fieldError('description', 'What was discussed is required.');
    if (i.categories.length) { const no = await careTeamProblem(ctx, person.id, 'call'); if (no) { await keepRefusal(ctx, { memberId: String(person.member_id), recipientName: String(person.name), categories: i.categories, purpose: i.purpose, reason: no, place: 'Call to the care team' }); throw badRequest(`This cannot be shared. ${no}`); } }
    const said = i.outcome === 'reached' ? 'Called and reached' : i.outcome === 'voicemail' ? 'Called and left a voicemail' : 'Called, no answer';
    let disclosure: string | null = null;
    if (i.categories.length) disclosure = (await logDisclosure(ctx, {
      memberId: String(person.member_id), episodeId: person.episode_id as string | null, careTeamMemberId: person.id, recipientName: String(person.name), recipientOrganizationId: person.organization_id as string | null,
      purpose: i.purpose, categories: i.categories, description: `Phone call: ${i.description}`, route: 'Phone', part2Notice: i.part2_notice, place: 'Call to the care team',
    })).disclosure.id;
    await logEvent(ctx, 'care_team_member', person, 'update', disclosure ? `${said}; information shared is in the disclosure log` : said);
    return { ok: true, disclosure_id: disclosure };
  },
});
