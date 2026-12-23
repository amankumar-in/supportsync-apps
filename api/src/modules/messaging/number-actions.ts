// Named actions for the agency's texting numbers (Setup, Texting and email, Numbers).
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { FREE, REGISTRATIONS, retireNumber, saveNumber, textNumbers, type Registration } from './numbers.js';

defineAction({
  name: 'list_text_numbers', title: 'Texting numbers', effect: 'read', permission: ['setup.integrations', 'setup.agency', 'setup.customize'],
  description: 'The texting numbers of the agency: the team inbox of each, its carrier registration, and whether texts from it are free to the member.', input: z.object({}), run: async (ctx) => ({ numbers: await textNumbers(ctx.agency.id) }),
});
defineAction({
  name: 'save_text_number', title: 'Save texting number', effect: 'change', permission: ['setup.integrations', 'setup.agency'],
  description: 'Adds or changes a texting number of the agency.',
  input: z.object({
    id: z.string().uuid().nullable().optional().describe('The number to change. Empty for a new one.'), label: z.string().trim().min(1, 'Name is required.').max(60).describe('Name.'), address: z.string().min(1, 'Phone number is required.').max(30).describe('10-digit US phone number, local or toll-free.'),
    queue_id: z.string().uuid().nullable().optional().describe('Team inbox that gets the texts to this number.'), registration: z.enum(Object.keys(REGISTRATIONS) as [Registration, ...Registration[]]).describe('Where the carrier registration for business texting stands.'),
    free_to_member: z.enum(Object.keys(FREE) as [keyof typeof FREE, ...Array<keyof typeof FREE>]).describe('Whether the contract with the provider makes texts from this number free to the member.'), free_proof: z.string().max(300).nullable().optional().describe('Where the contract says so.'),
    answers_keywords: z.boolean().optional().describe('The provider answers STOP, START and HELP by itself.'), is_main: z.boolean().optional().describe('Texts leave from this number unless the person wrote to another one.'),
  }), run: (ctx, i) => saveNumber(ctx, i),
});
defineAction({
  name: 'retire_text_number', title: 'Retire texting number', effect: 'change', permission: ['setup.integrations', 'setup.agency'],
  description: 'Stops using a texting number. Its conversations stay.', input: z.object({ id: z.string().uuid().describe('The number.') }), run: (ctx, i) => retireNumber(ctx, i.id),
});
