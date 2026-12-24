// Referral inbox and referral detail (research CM-S03, CM-S04).
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireMember } from '../lib/context.js';
import * as intake from '../modules/intake/inbox.js';
import '../modules/intake/criteria.js';
import '../modules/intake/services.js';
import '../modules/intake/read-text.js';
import '../modules/intake/program-criteria.js';
import '../modules/intake/mailbox.js';
import '../modules/intake/loop.js';
import { every, type Job } from '../lib/jobs.js';

const id = z.object({ id: z.string().uuid() });
const uuid = z.string().uuid();
let timer: Job | null = null;

export async function intakeRoutes(app: FastifyInstance) {
  app.addHook('onReady', async () => {
    if (process.env.DISABLE_JOBS === 'true' || timer) return;
    const tick = () => { intake.escalateUnopened().then((n) => { if (n) app.log.info({ notices: n }, 'Unopened referrals sent to backups and supervisors'); }).catch((e: Error) => app.log.error({ error: e.message }, 'Referral escalation failed')); };
    timer = every(tick, 15 * 60 * 1000);
  });

  app.get<{ Querystring: { view?: string; q?: string; programId?: string } }>('/api/intake/referrals', async (request) => {
    const q = z.object({ view: z.enum(['open', 'new', 'mine', 'backup', 'waiting', 'duplicates', 'late', 'decided', 'all']).optional(), q: z.string().max(200).optional(), programId: uuid.optional() }).parse(request.query);
    return intake.inbox(await requireMember(request), q);
  });
  app.get<{ Params: { id: string } }>('/api/intake/referrals/:id', async (request) => intake.detail(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/intake/referrals/:id/claim', async (request) => intake.claim(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/intake/referrals/:id/assign', async (request) => intake.assign(await requireMember(request), id.parse(request.params).id, z.object({ ownerId: z.string().nullable().optional(), backupOwnerId: z.string().nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/intake/referrals/:id/duplicate', async (request) => intake.markDuplicate(await requireMember(request), id.parse(request.params).id, z.object({ ofReferralId: uuid.nullable().optional(), memberId: uuid.nullable().optional(), note: z.string().max(1000).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/intake/referrals/:id/request-information', async (request) => intake.requestInformation(await requireMember(request), id.parse(request.params).id, z.object({ what: z.string().min(1).max(1000), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/intake/referrals/:id/member', async (request) => intake.linkMember(await requireMember(request), id.parse(request.params).id, z.object({ memberId: uuid.nullable().optional(), create: z.boolean().optional(), notSamePerson: z.boolean().optional(), reason: z.string().max(400).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/intake/referrals/:id/accept', async (request) => intake.accept(await requireMember(request), id.parse(request.params).id, z.object({
    otherProgram: z.enum(['no', 'yes', 'later'], { error: 'Answer whether the member is in another care management program.' }), otherProgramName: z.string().max(250).nullish(), careManagerId: z.string().nullish(), backupCareManagerId: z.string().nullish(), eligibilityReason: z.string().max(200).nullish(), dualConfirmed: z.string().max(200).nullish(),
  }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/intake/referrals/:id/decline', async (request) => intake.decline(await requireMember(request), id.parse(request.params).id, z.object({ reason: z.string().min(1).max(1000), outcome: z.enum(['declined', 'referred_elsewhere', 'unable_to_contact']).optional() }).parse(request.body)));
  app.post('/api/intake/referrals/bulk', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ ids: z.array(uuid).min(1).max(200), action: z.enum(['claim', 'assign']), ownerId: z.string().nullable().optional(), backupOwnerId: z.string().nullable().optional() }).parse(request.body);
    const done: string[] = []; const failed: Array<{ id: string; reason: string }> = [];
    for (const rid of body.ids) {
      try { await (body.action === 'claim' ? intake.claim(ctx, rid) : intake.assign(ctx, rid, { ownerId: body.ownerId, backupOwnerId: body.backupOwnerId })); done.push(rid); }
      catch (e) { failed.push({ id: rid, reason: (e as Error).message }); }
    }
    return { done, failed };
  });
}
