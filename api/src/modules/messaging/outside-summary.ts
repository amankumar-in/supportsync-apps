// A secure summary to an outside care team member, who has no account (MEMB-168). Precedent: Salesforce Health Cloud's care team sharing, with the
// product's own may-share check first: what may not be shared sends nothing and says why, and what leaves goes into the disclosure log.
// It is the Inbox's secure email, not a second way of sending.
import { atOnce } from '../../db/client.js';
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord } from '../../platform/engine.js';
import { canDiscloseMany, logDisclosure } from '../clinical/consents.js';
import { disclosureCategories, type DisclosureCategory } from '../clinical/rules.js';
import { part2Statement } from '../compliance/disclosures.js';
import { createThread, sendMessage, setVerified } from './service.js';

export interface SummaryInput { careTeamMemberId: string; categories: DisclosureCategory[]; purpose: string; subject: string; message: string; days: number; password: string }

export async function sendOutsideSummary(ctx: Ctx, i: SummaryInput) {
  const person = await getRecord(ctx, 'care_team_member', i.careTeamMemberId);
  if (!person) throw notFound('Care team member');
  if (person.kind !== 'outside' || person.active === false) throw badRequest('Choose an outside care team member who is still on the team.');
  const email = String(person.email ?? '').trim();
  if (!email) throw fieldError('care_team_member_id', 'This person has no email address. Add it on the care team first.');
  const memberId = String(person.member_id);
  const entry = { memberId, episodeId: person.episode_id as string | null, careTeamMemberId: person.id, recipientName: String(person.name), recipientOrganizationId: person.organization_id as string | null,
    purpose: i.purpose, categories: i.categories, description: `Secure summary by email: ${i.subject}`, route: 'Secure email', place: 'Secure summary to the care team' };
  const check = await canDiscloseMany(ctx, { memberId, categories: i.categories, recipientName: entry.recipientName, recipientOrganizationId: entry.recipientOrganizationId, purpose: i.purpose });
  // The log's own step refuses, says why, keeps the refused try and asks for a consent. Nothing has been sent.
  if (!check.allowed) await logDisclosure(ctx, entry);
  // Substance use treatment records travel with the federal notice and the scope of the consent.
  const part2 = i.categories.includes('sud_part2');
  const consentId = part2 ? check.decisions.find((d) => d.category === 'sud_part2')?.consent_id ?? null : null;
  const body = part2 && consentId ? `${i.message}\n\n${await part2Statement(ctx, memberId, consentId)}` : i.message;

  await setVerified(ctx, { object: 'care_team_member', id: person.id, channel: 'email', verified: true, how: 'Confirmed by staff when sending a secure summary' });
  // The entry of the disclosure log and the message stand together or not at all: what cannot be logged is not sent.
  return atOnce(async () => {
    const thread = await createThread(ctx, { shareChecked: true, subject: i.subject, person: { object: 'care_team_member', id: person.id }, memberId, linked: { object: 'care_team_member', id: person.id } });
    const sent = await sendMessage(ctx, thread.id, { channel: 'email', subject: i.subject, body, secure: { days: i.days, password: i.password } });
    if (sent.outcome === 'blocked') return { sent: false, threadId: thread.id, reasons: sent.reasons };
    await logDisclosure(ctx, { ...entry, part2Notice: part2 });
    return { sent: true, threadId: thread.id, reasons: [] as string[] };
  });
}

defineAction({
  name: 'send_outside_summary', title: 'Send a secure summary', effect: 'final', permission: ['disclosure.create'],
  description: 'Sends an outside care team member a secure email with a summary about the member, after the may-share check, and writes it in the disclosure log.',
  input: z.object({
    address_confirmed: z.boolean().refine((v) => v, 'Confirm the email address with them first.').describe('You confirmed with them that the email address on the care team is theirs.'),
    care_team_member_id: z.string().uuid().describe('The outside care team member who receives it.'),
    categories: z.array(z.enum(disclosureCategories)).min(1, 'Choose the kinds of information shared.').describe('The kinds of information in the summary.'),
    purpose: z.string().min(1, 'Choose the purpose.').describe('Why it is shared, such as care_coordination.'),
    subject: z.string().trim().min(1, 'Subject is required.').max(200).describe('The subject line. It is readable before the email is opened, so it names no person and no condition.'),
    message: z.string().trim().min(1, 'The summary is empty.').max(20_000).describe('The summary.'),
    days: z.number().int().min(1).max(365).describe('For how many days it can be opened.'),
    password: z.string().min(6, 'Use at least 6 characters.').max(100).describe('A password the recipient gets some other way.'),
  }),
  run: (ctx, i) => sendOutsideSummary(ctx, { careTeamMemberId: i.care_team_member_id, categories: i.categories, purpose: i.purpose, subject: i.subject, message: i.message, days: i.days, password: i.password }),
});
