// How a practice agency is reset, and closing, for the console. Test copies are not offered (decision of the owner, Dec 23, 2026); the ones that exist stay ordinary practice agencies.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { across } from '../../../db/scope.js';
import { now } from '../../../lib/clock.js';
import { assertAgencyScope, requireOperator, type Operator } from '../access.js';
import { requireConfirmed } from '../confirm.js';
import { loadAgency, platformInfo } from '../tenant-info.js';
import { changeClosing, closingOf, confirmExport, cutConnections, finishClosing, recordKeeping, startClosing, stopClosing } from './closing.js';
import { askDeletion, certificateBlocks, certificatePdf, certificateText, confirmProvider, decideDeletion, deletionBlocks, deletionOf, endHold, getDeletion, lastBackupTimes, listDeletions, recordBackups, recordSent, resumeDeletion, runDeletion, signCertificate } from './deletion.js';
import { askRecovery, decideRecovery, recoveryOf, saveContacts } from './admin-recovery.js';
import { setNightlyReset } from './copies.js';
import { inBackground } from '../../../lib/jobs.js';

type P = { Params: Record<string, string> }; const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.'); const reason = z.string().trim().min(3, 'Reason is required.').max(1000);
export async function lifeRoutes(app: FastifyInstance) {
  const mine = async (request: FastifyRequest<P>, confirm = false): Promise<Operator> => { const o = await requireOperator(request, 'tenants.manage'); assertAgencyScope(o, z.uuid().parse(request.params.id)); if (confirm) await requireConfirmed(request, o); return o; }; const base = '/api/console/agencies/:id';
  app.get<P>(`${base}/copies`, async (request) => { await mine(request); const a = await loadAgency(request.params.id!); const i = platformInfo(a); return { copy_of: i.copyOf ? { id: i.copyOf, name: (await loadAgency(i.copyOf)).name } : null, kind: i.kind, nightly: i.resetNightly }; });
  app.put<P>(`${base}/nightly-reset`, async (request) => { await setNightlyReset(await mine(request), request.params.id!, z.object({ on: z.boolean() }).parse(request.body).on); return { ok: true }; });
  // The only administrator of an agency, let back in by two Operators.
  const words = (label: string, max: number) => z.string().trim().min(2, `${label} is required.`).max(max);
  app.get<P>(`${base}/admin-recovery`, async (request) => recoveryOf(await mine(request), request.params.id!));
  app.put<P>(`${base}/notice-contacts`, async (request) => { await saveContacts(await mine(request, true), request.params.id!, z.object({ contacts: z.array(z.object({ name: words('Name', 160), title: z.string().trim().max(120).nullish(), phone: words('Phone', 30), email: z.email('Enter a valid email address.') })).max(5) }).parse(request.body).contacts); return { ok: true }; });
  app.post<P>(`${base}/admin-recovery`, async (request) => askRecovery(await mine(request, true), request.params.id!, z.object({ contact_id: z.uuid('Contact is required.'), how: z.enum(['call_with_contact', 'video_with_contact'], 'Identity check is required.'), reason }).parse(request.body)));
  app.post<P>(`${base}/admin-recovery/:request/decide`, async (request) => decideRecovery(await mine(request, true), request.params.id!, z.uuid().parse(request.params.request), z.object({ approve: z.boolean(), reason: z.string().max(1000).nullish() }).parse(request.body)));
  app.get<P>(`${base}/closing`, async (request) => { await mine(request); return { ...await closingOf(request.params.id!), deletion: await deletionOf(request.params.id!), deletion_blocks: await deletionBlocks(request.params.id!) }; });
  app.post<P>(`${base}/deletion`, async (request) => askDeletion(await mine(request, true), request.params.id!, z.object({ reason }).parse(request.body).reason));
  app.post<P>(`${base}/closing`, async (request) => { await startClosing(await mine(request, true), request.params.id!, z.object({ reason, last_day: day, reference: z.string().max(200).nullish() }).parse(request.body)); return { ok: true }; });
  app.put<P>(`${base}/closing/date`, async (request) => { await changeClosing(await mine(request, true), request.params.id!, z.object({ reason, last_day: day }).parse(request.body)); return { ok: true }; });
  app.post<P>(`${base}/closing/stop`, async (request) => { await stopClosing(await mine(request, true), request.params.id!, z.object({ reason }).parse(request.body).reason); return { ok: true }; });
  app.post<P>(`${base}/closing/export`, async (request) => { await confirmExport(await mine(request), request.params.id!, z.object({ export_id: z.uuid('Export is required.'), to: z.string().trim().min(2, 'Name of the person who confirmed is required.').max(200) }).parse(request.body)); return { ok: true }; });
  app.post<P>(`${base}/closing/keeping`, async (request) => { await recordKeeping(await mine(request), request.params.id!, z.object({ choice: z.enum(['return', 'delete'], 'Choose return or deletion.'), text: z.string().trim().max(2000).nullable().default(null), until: day.nullable().default(null), reference: z.string().trim().min(2, 'Reference of the written instruction is required.').max(200), by: z.string().trim().min(2, 'Name of the person who gave the instruction is required.').max(200), title: z.string().trim().max(120).nullable().default(null) }).parse(request.body)); return { ok: true }; });
  app.post<P>(`${base}/closing/cut`, async (request) => ({ cut: await cutConnections(await mine(request, true), request.params.id!) }));
  app.post<P>(`${base}/closing/finish`, async (request) => { await finishClosing(await mine(request, true), request.params.id!, z.object({ name: z.string().max(200) }).parse(request.body).name); return { ok: true }; });

  // Deleted agencies. They have no page of their own any more, so these addresses name the deletion.
  const one = async (request: FastifyRequest<P>, confirm = false): Promise<{ o: Operator; id: string }> => { const o = await requireOperator(request, 'tenants.manage'); const id = z.uuid().parse(request.params.id); assertAgencyScope(o, (await getDeletion(id)).agency_id); if (confirm) await requireConfirmed(request, o); return { o, id }; };
  // A large agency takes minutes: the answer does not wait, and the console's timer goes on where a restart stopped it.
  const work = (id: string) => inBackground(across('jobs', () => runDeletion(id)).catch((error: unknown) => app.log.error(error, 'Deleting an agency failed')));
  app.get('/api/console/deletions', async (request) => { const o = await requireOperator(request, 'tenants.manage'); return { deletions: (await listDeletions()).filter((d) => !o.scopeAgencyId || d.agency_id === o.scopeAgencyId) }; });
  app.get<P>('/api/console/deletions/:id', async (request) => { const { o, id } = await one(request); const d = await getDeletion(id); const blocks = certificateBlocks(d); return { deletion: d, mine: d.asked_by === o.user.id, me: o.user.name, blocks, backup_times: await lastBackupTimes(), draft: d.state === 'deleted' && !blocks.length ? certificateText(d, { name: o.user.name, title: '', at: now() }) : null }; });
  app.post<P>('/api/console/deletions/:id/decide', async (request) => { const { o, id } = await one(request, true); const i = z.object({ approve: z.boolean(), name: z.string().max(200).nullish(), reason: z.string().max(1000).nullish() }).parse(request.body); await decideDeletion(o, id, i); if (i.approve) work(id); return { ok: true }; });
  app.post<P>('/api/console/deletions/:id/resume', async (request) => { const { o, id } = await one(request, true); await resumeDeletion(o, id); work(id); return { ok: true }; });
  app.post<P>('/api/console/deletions/:id/holds/:hold/end', async (request) => { const { o, id } = await one(request, true); await endHold(o, id, z.uuid().parse(request.params.hold), z.object({ reference: z.string().trim().min(2, 'Reference of the agency’s letter is required.').max(200), reason }).parse(request.body)); return { ok: true }; });
  app.post<P>('/api/console/deletions/:id/services/:line', async (request) => { const { o, id } = await one(request); await confirmProvider(o, id, z.uuid().parse(request.params.line), z.object({ outcome: z.enum(['deleted', 'none'], 'Result is required.'), on: day, reference: z.string().max(200).nullish() }).parse(request.body)); return { ok: true }; });
  app.post<P>('/api/console/deletions/:id/backups', async (request) => { const { o, id } = await one(request); return recordBackups(o, id, z.object({ days: z.number('Days are required.').int().min(0).max(3650), months: z.number('Months are required.').int().min(0).max(120) }).parse(request.body)); });
  app.post<P>('/api/console/deletions/:id/sign', async (request) => { const { o, id } = await one(request, true); await signCertificate(o, id, z.object({ name: z.string().trim().min(2, 'Name is required.').max(200), title: z.string().trim().min(2, 'Title is required.').max(120) }).parse(request.body)); return { ok: true }; });
  app.post<P>('/api/console/deletions/:id/sent', async (request) => { const { o, id } = await one(request); await recordSent(o, id, z.object({ to: z.string().trim().min(2, 'Recipient is required.').max(200), on: day }).parse(request.body)); return { ok: true }; });
  app.get<P>('/api/console/deletions/:id/certificate', async (request, reply) => { const { id } = await one(request); const f = await certificatePdf(id); return reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="certificate.pdf"; filename*=UTF-8''${encodeURIComponent(f.name)}`).header('cache-control', 'private, no-store').send(f.data); });
}
