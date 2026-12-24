// The public website's forms arrive here as well as by email (precedent: HubSpot, where a form on the website makes or updates the contact).
// The website's own server calls this, repeats a send that failed with the same ID, and one ID makes one entry.
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { enterAgency } from '../../../db/scope.js';
import { updateRecord, getRecord } from '../../../platform/engine.js';
import { HttpError } from '../../../lib/errors.js';
import { takeInquiry, onlyMissing } from '../../crm/inquiries.js';
import { notifyUsers } from '../../scheduling/notify.js';
import { systemCtx } from '../../workflow/store.js';
import { companyAgency, DEMO_PAGE_SLUG, discoveryFrom } from './company.js';

const words = (max: number) => z.string().trim().max(max).optional().default('');
// Fields the website may send later and this version does not know are left out, so that the two can be released at different times.
export const websiteMessage = z.object({
  id: z.string().uuid(), kind: z.enum(['contact', 'demo']), first_name: z.string().trim().min(1, 'Enter your first name.').max(80), last_name: words(80),
  email: words(200), phone: words(30), company: words(200), job_title: words(120), need: words(4000), page: words(300), consent: z.boolean().optional(),
  // Where the visitor came from: the utm_ values of the address they opened, and the site that linked there (SCRM-212).
  campaign: z.partialRecord(z.enum(['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'referrer']), z.string().max(100)).optional(),
  days: z.array(z.string().max(40)).max(14).optional().default([]), times: z.array(z.string().max(40)).max(14).optional().default([]),
  answers: z.record(z.string(), z.union([z.string().max(2000), z.boolean(), z.array(z.string().max(200)).max(50)])).optional().default({}),
  wanted: z.string().datetime({ offset: true }).nullable().optional(),
}).superRefine((m, ctx) => {
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m.email) && m.phone.replace(/\D/g, '').length < 10) ctx.addIssue({ code: 'custom', path: ['email'], message: 'Enter an email address or a phone number so we can reach you.' });
});
export type WebsiteMessage = z.infer<typeof websiteMessage>;

/** The same message sent twice at once waits for the first and makes nothing of its own. */
const underWay = new Map<string, Promise<boolean>>();

/** True when this call made the entry, false when it was already there. */
export async function takeWebsiteMessage(message: WebsiteMessage, ip: string): Promise<boolean> {
  const running = underWay.get(message.id);
  if (running) { await running; return false; }
  const work = write(message, ip);
  underWay.set(message.id, work);
  try { return await work; } finally { underWay.delete(message.id); }
}

async function write(message: WebsiteMessage, ip: string): Promise<boolean> {
  const company = await companyAgency();
  // The website still sends its email, and tries again.
  if (!company) throw new HttpError(503, 'not_ready', 'This could not be received. Please try again later.');
  enterAgency(company.id);
  const [known] = await query(`select 1 from activity where agency_id = $1 and object = 'lead' and meta -> 'web' ->> 'id' = $2 limit 1`, [company.id, message.id]);
  if (known) return false;
  const [page] = await query<{ staff_ids: string[] | null }>(`select staff_ids from o_booking_page where agency_id = $1 and slug = $2 and deleted_at is null`, [company.id, DEMO_PAGE_SLUG]);
  const owner = page?.staff_ids?.[0] ?? null;
  const ctx = { ...(await systemCtx(company.id)), ip };
  const demo = message.kind === 'demo';
  const said = [message.need, message.days.length ? `Days that work: ${message.days.join(', ')}` : '', message.times.length ? `Times that work: ${message.times.join(', ')}` : ''].filter(Boolean).join('\n');
  const campaign = Object.entries(message.campaign ?? {}).map(([k, v]) => `${k.replace('utm_', '')}: ${v}`).join(', ');
  const { leadId } = await takeInquiry(ctx, {
    business: true, ownerId: owner, tell: false, title: demo ? 'Demo request from the website' : 'Message from the website', text: [said, campaign].filter(Boolean).join('\n'),
    meta: { web: { id: message.id, kind: message.kind, days: message.days, times: message.times, wanted: message.wanted ?? null, page: message.page || null, campaign: message.campaign ?? null, job_title: message.job_title || null } },
    facts: {
      first_name: message.first_name, last_name: message.last_name, email: message.email.toLowerCase(), phone: message.phone, company: message.company, job_title: message.job_title,
      type: 'partner', source: demo ? 'demo_request' : 'website_form', source_detail: [message.page, campaign].filter(Boolean).join(' · ').slice(0, 250), need: said, consent_to_contact: message.consent === true || null,
    },
  });
  const answered = await onlyMissing(await getRecord(ctx, 'lead', leadId, { system: true }), discoveryFrom(message.answers));
  if (Object.keys(answered).length) await updateRecord(ctx, 'lead', leadId, answered, { system: true });
  await notifyUsers(company.id, page?.staff_ids ?? [], { kind: 'booking', title: `${demo ? 'Demo request' : 'Message'} from the website: ${message.company || `${message.first_name} ${message.last_name}`.trim()}`, body: 'Answer it under Demos in the console.', link: `/o/lead/${leadId}` });
  return true;
}
