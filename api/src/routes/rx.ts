// Prescribing routes that are not actions: approving and signing (a signing route, with the authenticator code for a controlled
// substance) and the printed copy. Everything else is a named action (modules/rx/actions.ts).
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { auth } from '../auth/auth.js';
import { query, queryAs } from '../db/client.js';
import { now } from '../lib/clock.js';
import { requireMember } from '../lib/context.js';
import { forbidden } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { getRecord } from '../platform/engine.js';
import '../modules/rx/actions.js';
import { prescriptionPdf } from '../modules/rx/print.js';
import { runRxJobs } from '../modules/rx/reports.js';
import { approveRx, RX } from '../modules/rx/service.js';
import { every, type Job } from '../lib/jobs.js';

let timer: Job | null = null;

export async function rxRoutes(app: FastifyInstance) {
  app.addHook('onReady', async () => {
    if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test' || timer) return;
    timer = every(() => { runRxJobs().catch((e: Error) => app.log.error({ error: e.message }, 'Prescribing checks failed')); }, 60 * 60_000);
  });
  const id = (request: { params: unknown }) => z.uuid().parse((request.params as { id: string }).id);

  app.post('/api/rx/prescriptions/:id/approve', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ route: z.enum(['electronic', 'print', 'fax', 'chart'], { error: 'Choose how to send the prescription.' }), override_reason: z.string().trim().max(500).nullish(), code: z.string().trim().max(10).nullish() }).parse(request.body);
    const headers = fromNodeHeaders(request.headers);
    const session = (await auth.api.getSession({ headers }))?.session.id ?? null;
    // Proven with a password or signing PIN in the last two minutes, whatever the agency chose for other signatures.
    const [ok] = await queryAs<{ at: Date }>('sign-in', `select at from signing_ok where user_id = $1 and session_id = $2`, [ctx.user.id, session]);
    const fresh = Boolean(ok && new Date(ok.at).getTime() >= now().getTime() - 2 * 60_000);
    const verifyCode = (code: string) => auth.api.verifyTOTP({ body: { code }, headers }).then(() => true, () => false);
    return { record: await approveRx(ctx, id(request), body, { fresh, verifyCode }) };
  });

  app.get('/api/rx/prescriptions/:id/pdf', async (request, reply) => {
    const ctx = await requireMember(request);
    if (!ctx.can('rx.prepare') && !ctx.can('rx.prescribe')) throw forbidden();
    const r = await getRecord(ctx, RX, id(request));
    const bytes = await prescriptionPdf(ctx, r);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: RX, recordId: r.id, recordLabel: String(r.number), summary: 'Printed copy made', ip: ctx.ip, userAgent: ctx.userAgent });
    return reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="${String(r.number)}.pdf"`).header('cache-control', 'no-store').send(bytes);
  });
}
