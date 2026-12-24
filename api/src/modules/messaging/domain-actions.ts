// Named actions for an agency's own domains (Admin, Texting and email, Domains).
import { z } from 'zod';
import { defineAction } from '../../platform/actions.js';
import { agencyDomains, checkDomain, present, removeDomain, saveDomain, turnDomain } from './own-domain.js';

const PERMISSION = ['setup.integrations', 'setup.agency']; const kind = z.enum(['email', 'website']).describe('email: the domain emails are sent from. website: the address of the member website.');

defineAction({
  name: 'list_own_domains', title: 'Own domains', effect: 'read', permission: PERMISSION, description: 'The agency’s own domain for emails and its own address for the member website, with the DNS records each needs and what the last check found.',
  input: z.object({}), run: async (ctx) => ({ domains: (await agencyDomains(ctx.agency.id)).map((d) => present(d, ctx.agency)) }),
});
defineAction({
  name: 'save_own_domain', title: 'Save own domain', effect: 'change', permission: PERMISSION, description: 'Adds or changes the agency’s own domain. A different domain starts again: it stays off until its records are checked.',
  input: z.object({ kind, domain: z.string().trim().min(1, 'Domain is required.').max(200).describe('Such as example.org for emails, or members.example.org for the member website.'), mailbox: z.string().trim().max(62).nullable().optional().describe('Emails only: the part before the @, such as notices.') }),
  run: async (ctx, i) => present(await saveDomain(ctx, i), ctx.agency),
});
defineAction({
  name: 'check_own_domain', title: 'Check own domain', effect: 'change', permission: PERMISSION, description: 'Looks up the DNS records of the domain now and says which are missing or wrong.', input: z.object({ kind }), run: async (ctx, i) => present(await checkDomain(ctx, i.kind), ctx.agency),
});
defineAction({
  name: 'turn_own_domain', title: 'Turn own domain on or off', effect: 'final', permission: PERMISSION, description: 'Starts or stops sending emails from the agency’s domain, or using its address for the member website. It can only be turned on when its records are correct.',
  input: z.object({ kind, on: z.boolean().describe('Whether the domain is used.') }), run: async (ctx, i) => present(await turnDomain(ctx, i.kind, i.on), ctx.agency),
});
defineAction({
  name: 'remove_own_domain', title: 'Remove own domain', effect: 'final', permission: PERMISSION, description: 'Removes the domain. Emails and links use the SupportSync address again.', input: z.object({ kind }), run: (ctx, i) => removeDomain(ctx, i.kind),
});
