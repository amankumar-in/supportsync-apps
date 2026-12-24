// The pages for people at other organizations: no staff sign-in. The session token goes in a header, never in an address.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { usersOf } from '../modules/partners/users.js';
import { agencyOfPage, endSession, linkByToken, masked, sendCode, sessionOf, startSession, useCode, userByEmail } from '../modules/partners/access.js';
import { answerInput, answerReferral, receivedBy, showReferral } from '../modules/partners/links.js';
import { programsForPartners, sendInput, sendingWords, sendReferral, sentBy } from '../modules/partners/incoming.js';
import { picklistOptions } from '../platform/engine.js';
import type { AgencyRow } from '../lib/context.js';

const face = (a: AgencyRow) => ({ name: a.name, phone: a.phone ?? null, branding: { logoUrl: a.branding.logoUrl ?? null, logoNamed: a.branding.logoNamed === true } });
const code = z.string().trim().min(6, 'Code is required.').max(10); const email = z.email('Enter an email address.').max(254);
const tokenOf = (r: FastifyRequest) => z.string().max(100).parse(String(r.headers['x-partner-session'] ?? '')); const idOf = (r: FastifyRequest) => z.uuid().parse((r.params as { id: string }).id);

/** The signed-in person of a partner. The request remembers them, so that a refusal has a name in the audit trail. */
async function partnerOf(r: FastifyRequest) {
  const found = await sessionOf(tokenOf(r)); r.outsider = { agencyId: found.agency.id, id: found.session.id, name: found.session.name, kind: 'partner page' }; return found;
}

export async function partnerRoutes(app: FastifyInstance): Promise<void> {
  const link = (r: FastifyRequest) => linkByToken(z.string().max(100).parse((r.params as { token: string }).token)); const page = (r: FastifyRequest) => agencyOfPage(z.string().max(100).parse((r.params as { slug: string }).slug));
  app.get('/api/public/partner/link/:token', async (r) => { const { link: l, agency } = await link(r); return { agency: face(agency), sent_to: masked(l.to_address), expires_at: l.expires_at }; });
  app.post('/api/public/partner/link/:token/code', async (r) => { const { link: l, agency } = await link(r); await sendCode(agency, `link:${l.id}`, l.to_address); return { sent_to: masked(l.to_address) }; });
  app.post('/api/public/partner/link/:token/open', async (r) => {
    const { link: l, agency } = await link(r); const b = z.object({ code, name: z.string().trim().min(2, 'Your name is required.').max(120) }).parse(r.body); await useCode(agency.id, `link:${l.id}`, b.code);
    return { token: await startSession(agency, { link: l, name: b.name, email: l.to_address }, r.ip), referral_id: l.referral_out_id };
  });
  app.get('/api/public/partner/site/:slug', async (r) => ({ agency: face(await page(r)) }));
  // The answer is the same whether or not the address belongs to a partner user.
  app.post('/api/public/partner/site/:slug/code', async (r) => { const agency = await page(r); const b = z.object({ email }).parse(r.body); const user = await userByEmail(agency.id, b.email); if (user) await sendCode(agency, `user:${user.id}`, user.email); return { sent_to: masked(b.email) }; });
  app.post('/api/public/partner/site/:slug/open', async (r) => {
    const agency = await page(r); const b = z.object({ email, code }).parse(r.body); const user = await userByEmail(agency.id, b.email); await useCode(agency.id, `user:${user?.id ?? 'nobody'}`, b.code);
    return { token: await startSession(agency, { user: user!, name: user!.name, email: user!.email }, r.ip) };
  });
  app.get('/api/public/partner/home', async (r) => { const { session, agency } = await partnerOf(r); return { agency: face(agency), me: await usersOf(agency.id, session), received: await receivedBy(agency, session), sent: await sentBy(agency, session), takes: session.partner_user_id !== null && (await programsForPartners(agency)).length > 0 }; });
  app.get('/api/public/partner/new', async (r) => { const { agency } = await partnerOf(r); return { programs: await programsForPartners(agency), languages: (await picklistOptions(agency.id, 'language')).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })), consent: sendingWords(agency) }; });
  app.post('/api/public/partner/referrals', async (r) => { const { session, agency } = await partnerOf(r); return sendReferral(agency, session, sendInput.parse(r.body), { ip: r.ip, userAgent: r.headers['user-agent'] }); });
  app.get('/api/public/partner/referrals/:id', async (r) => { const { session, agency } = await partnerOf(r); return { agency: face(agency), referral: await showReferral(agency, session, idOf(r), r.ip) }; });
  app.post('/api/public/partner/referrals/:id/answer', async (r) => { const { session, agency } = await partnerOf(r); return answerReferral(agency, session, idOf(r), answerInput.parse(r.body)); });
  app.post('/api/public/partner/leave', async (r) => { await endSession(tokenOf(r)); return { ok: true }; });
}
