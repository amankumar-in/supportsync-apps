// Named actions for agreements to texts and email.
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { recordAgreement, stopAgreement } from './agreements.js';
import { TOPIC_KEYS, TOPICS, type Topic } from './rules.js';

const who = { object: z.enum(['member', 'member_contact']).describe('A member, or a helper of a member.'), id: z.string().uuid().describe('The member or helper.') };
defineAction({
  name: 'record_message_agreement', title: 'Record agreement', effect: 'change', permission: ['conversation.edit'],
  description: 'Records that a member or helper agreed to texts or email for one number or address: told to staff, or in writing with the signed form and what it covers. Ends the earlier entry for that number.',
  input: z.object({
    ...who, channel: z.enum(['sms', 'email']).describe('Texts or email.'), address: z.string().min(3).max(200).describe('The number or address, from the person’s record.'), written: z.boolean().describe('True when the person signed an agreement.'),
    topics: z.array(z.enum(TOPIC_KEYS as [Topic, ...Topic[]])).max(8).optional().describe(`What a written agreement covers: ${TOPIC_KEYS.map((k) => `${k} (${TOPICS[k].label})`).join(', ')}.`),
    document_id: z.string().uuid().nullable().optional().describe('The signed agreement on the member’s record.'), agreed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date is required.').describe('Date the person agreed.'), note: z.string().max(500).nullable().optional().describe('Note.'),
  }), run: (ctx, i) => recordAgreement(ctx, i),
});
defineAction({
  name: 'end_message_agreement', title: 'End agreement', effect: 'change', permission: ['conversation.edit'],
  description: 'Ends an agreement to texts or email that a member or helper took back. The entry stays in the history.',
  input: z.object({ ...who, agreement_id: z.string().uuid().describe('The agreement to end.'), why: z.string().trim().min(1, 'Reason is required.').max(300).describe('Reason.') }), run: (ctx, i) => stopAgreement(ctx, i),
});
