// Outside records, sending a summary, connected apps, and the member's own download and sharing. The FHIR service is in fhir.ts.
import { servicesOf } from '../modules/portal/connected.js';
import { assertMaySend } from '../modules/workforce/trainee-grants.js';
import { requireProof } from '../modules/portal/step-up.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { enterAgency } from '../db/scope.js';
import { env } from '../env.js';
import { now } from '../lib/clock.js';
import { requireMember, type AgencyRow } from '../lib/context.js';
import { badRequest, HttpError, notFound } from '../lib/errors.js';
import { getRecord, listRecords } from '../platform/engine.js';
import { disclosureCategories } from '../modules/clinical/rules.js';
import { discard, readBlob, receive } from '../modules/documents/storage.js';
import { readFile } from 'node:fs/promises';
import { SEND_KINDS } from '../modules/health-exchange/collect.js';
import * as member from '../modules/health-exchange/member.js';
import { confirmMember, discardRecord, receiveRecord, undoMatch } from '../modules/health-exchange/receive.js';
import { decideItems, finishReview, openRecord, originalOf, recordsOf } from '../modules/health-exchange/reconcile.js';
import { previewSummary, sendSummary } from '../modules/health-exchange/send.js';
import { resolveExchange, saveExchange } from '../modules/health-exchange/settings.js';
import * as smart from '../modules/health-exchange/smart.js';
import { requireView } from '../modules/portal/service.js';

export const fhirBase = (slug: string) => `${new URL(env.BETTER_AUTH_URL).origin}/fhir/${slug}`;
const uuid = z.uuid(); const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/); const id = (r: { params: unknown }) => uuid.parse((r.params as { id: string }).id); const words = (n = 500) => z.string().trim().min(1).max(n);
const kinds = z.array(z.enum(SEND_KINDS as [string, ...string[]])).min(1, 'Choose at least one part of the record.'); const format = z.enum(['ccda', 'fhir', 'pdf']);
const recipient = z.object({ kind: z.enum(['member', 'other']), name: z.string().trim().max(200).nullish(), organization_id: uuid.nullish(), care_team_member_id: uuid.nullish(), out_of_state: z.boolean().optional(), purpose: z.string().max(60).nullish() });
const chosen = z.object({ kinds, from: day.nullish(), to: day.nullish(), recipient, categories: z.record(z.string(), z.enum(disclosureCategories)).optional() });
const file = (reply: FastifyReply, f: { data: Buffer; mime: string; name: string }) => reply.header('content-type', f.mime).header('cache-control', 'no-store').header('x-content-type-options', 'nosniff').header('content-disposition', `attachment; filename="${f.name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(f.name)}`).send(f.data);

export async function agencyBySlug(slug: string): Promise<AgencyRow> { const [a] = await query<AgencyRow>(`select * from agency where slug = $1 and status <> 'suspended'`, [slug]); if (!a) throw notFound('Agency'); enterAgency(a.id); return a; }

export async function healthExchangeRoutes(app: FastifyInstance) {
  // ----- Outside records -----
  app.post('/api/health-exchange/records', async (request) => {
    const ctx = await requireMember(request); if (!request.isMultipart()) throw badRequest('Choose a file.'); const memberId = uuid.optional().parse((request.query as { member?: string }).member); const part = await request.file(); if (!part) throw badRequest('Choose a file.');
    const received = await receive(part.file); try { if (received.truncated || received.size > 20 * 1024 * 1024) throw badRequest('This file is larger than 20 MB.'); return await receiveRecord(ctx, { data: await readFile(received.tmpPath), fileName: part.filename || 'Record', memberId }); } finally { await discard(received); }
  });
  // The queue: who still has to confirm a member, what waits for review, and what is finished.
  app.get('/api/health-exchange/records', async (request) => {
    const ctx = await requireMember(request); const q = z.object({ tab: z.enum(['unmatched', 'review', 'done', 'discarded']).default('review'), mine: z.string().optional(), search: z.string().max(200).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(request.query); const mine = q.mine === 'true' ? [{ field: 'owner_user_id', op: 'eq' as const, value: ctx.user.id }] : [];
    const list = (status: string, page: number, pageSize: number) => listRecords(ctx, 'outside_record', { ...(q.search ? { q: q.search } : {}), filters: [{ field: 'status', op: 'eq', value: status }, ...mine], sort: [{ field: 'received_at', dir: 'desc' }], page, pageSize });
    const [rows, unmatched, review] = await Promise.all([list(q.tab, q.page, 25), list('unmatched', 1, 1), list('review', 1, 1)]); return { rows: rows.records, total: rows.total, counts: { unmatched: unmatched.total, review: review.total }, can_upload: ctx.can('outside_record.create') };
  });
  app.get('/api/health-exchange/records/:id', async (request) => openRecord(await requireMember(request), id(request)));
  app.post('/api/health-exchange/records/:id/member', async (request) => { const b = z.object({ member_id: uuid }).parse(request.body); const ctx = await requireMember(request); return confirmMember(ctx, id(request), b.member_id, `${ctx.user.name} confirmed the member`); });
  app.post('/api/health-exchange/records/:id/undo-member', async (request) => undoMatch(await requireMember(request), id(request), z.object({ reason: words() }).parse(request.body).reason));
  app.post('/api/health-exchange/records/:id/decide', async (request) => decideItems(await requireMember(request), id(request), z.object({ decisions: z.array(z.object({ item_id: uuid, choice: z.enum(['add', 'update', 'leave_out', 'reopen']), values: z.record(z.string(), z.unknown()).optional(), fields: z.array(z.string()).optional(), reason: z.string().trim().max(500).nullish() })).min(1).max(1000) }).parse(request.body).decisions));
  app.post('/api/health-exchange/records/:id/finish', async (request) => finishReview(await requireMember(request), id(request), z.object({ reason: z.string().trim().max(500).nullish() }).parse(request.body ?? {}).reason ?? null));
  app.post('/api/health-exchange/records/:id/discard', async (request) => discardRecord(await requireMember(request), id(request), z.object({ reason: words() }).parse(request.body).reason));
  app.get('/api/health-exchange/records/:id/original', async (request, reply) => { const ctx = await requireMember(request); const r = await originalOf(ctx, id(request)); return file(reply, { data: await readBlob(ctx.agency.id, String(r.sha256)), mime: 'application/octet-stream', name: String(r.file_name || r.number) }); });
  app.get('/api/health-exchange/members/:id/records', async (request) => ({ records: await recordsOf(await requireMember(request), id(request)) }));

  // ----- Sending -----
  app.post('/api/health-exchange/members/:id/preview', async (request) => previewSummary(await requireMember(request), id(request), chosen.parse(request.body) as Parameters<typeof previewSummary>[2]));
  app.post('/api/health-exchange/members/:id/send', async (request) => { const ctx = await requireMember(request); await assertMaySend(ctx, 'member', id(request)); return sendSummary(ctx, id(request), chosen.extend({ left_out: z.array(z.string()).max(20_000).optional(), format, route: z.string().max(60).nullish(), route_id: z.uuid().nullish() }).parse(request.body) as Parameters<typeof sendSummary>[2], fhirBase(ctx.agency.slug)); });

  // ----- Connected apps -----
  const publicApp = (a: smart.AppRow) => ({ id: a.id, name: a.name, kind: a.kind, client_id: a.client_id, has_secret: Boolean(a.secret_hash), keys: a.keys?.keys.length ?? 0, redirect_uris: a.redirect_uris, resources: smart.resourcesIn(a.scopes), services: smart.servicesIn(a.scopes), launch_url: a.launch_url, organization_id: a.organization_id, purpose: a.purpose, contact: a.contact, may_send: a.may_send, may_bulk: a.may_bulk, status: a.status, created_at: a.created_at, last_used_at: a.last_used_at });
  const manager = async (request: Parameters<typeof requireMember>[0]) => { const ctx = await requireMember(request); if (!ctx.can('setup.integrations')) throw new HttpError(403, 'forbidden', 'Only an administrator can manage connected apps.'); return ctx; };
  app.get('/api/health-exchange/setup', async (request) => {
    const ctx = await manager(request); const apps = await query<smart.AppRow & { organization: string | null; people: number; day_requests: number; day_errors: number }>(`select a.*, o.name as organization, (select count(*)::int from fhir_token t where t.app_id = a.id and t.revoked_at is null and a.kind <> 'system' and t.refresh_expires_at > $2) as people, (select count(*)::int from fhir_request r where r.app_id = a.id and r.at > $3) as day_requests, (select count(*)::int from fhir_request r where r.app_id = a.id and r.at > $3 and r.status >= 400) as day_errors from fhir_app a left join o_organization o on o.id = a.organization_id where a.agency_id = $1 order by lower(a.name)`, [ctx.agency.id, now(), new Date(now().getTime() - 86_400_000)]);
    const reviewers = await query(`select u.id, u.name from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and 'outside_record.edit' = any(held_permissions(m.agency_id, m.user_id)) order by u.name`, [ctx.agency.id]);
    return { base: fhirBase(ctx.agency.slug), settings: resolveExchange(ctx.agency.settings), resources: smart.RESOURCES, services: servicesOf(ctx.agency), reviewers, apps: apps.map((a) => ({ ...publicApp(a), organization: a.organization, people: a.people, day_requests: a.day_requests, day_errors: a.day_errors })) };
  });
  app.put('/api/health-exchange/settings', async (request) => ({ settings: await saveExchange(await manager(request), z.object({ owner_id: z.string().max(80).nullable(), member_apps: z.boolean(), share_codes: z.boolean() }).parse(request.body)) }));
  const appBody = z.object({ name: words(120), kind: z.enum(['member', 'staff', 'system']), redirect_uris: z.array(z.string().trim().max(500)).max(20).default([]), launch_url: z.string().trim().max(500).nullish().transform((v) => v || null), resources: z.array(z.enum(smart.RESOURCES)), services: z.array(z.enum(smart.SERVICES)).optional(), organization_id: uuid.nullish(), purpose: z.string().max(60).nullish(), contact: z.string().trim().max(200).nullish(), may_send: z.boolean().optional(), may_bulk: z.boolean().optional(), confidential: z.boolean().optional(), keys: z.unknown().optional() });
  app.post('/api/health-exchange/apps', async (request) => { const made = await smart.saveApp(await manager(request), null, appBody.parse(request.body)); return { app: publicApp(made.app), secret: made.secret }; });
  app.put('/api/health-exchange/apps/:id', async (request) => ({ app: publicApp((await smart.saveApp(await manager(request), id(request), appBody.parse(request.body))).app) }));
  app.post('/api/health-exchange/apps/:id/secret', async (request) => ({ secret: await smart.newSecret(await manager(request), id(request)) }));
  app.post('/api/health-exchange/apps/:id/status', async (request) => { await smart.setAppStatus(await manager(request), id(request), z.object({ on: z.boolean() }).parse(request.body).on); return { ok: true }; });
  app.get('/api/health-exchange/apps/:id/activity', async (request) => { const ctx = await manager(request); const a = await smart.appById(ctx.agency.id, id(request)); return { connections: (await smart.connectionsOf(ctx.agency.id, { appId: a.id })).map((c) => ({ id: c.id, person: c.by_account ? 'Member website' : c.user_name, connected_at: c.connected_at, last_used_at: c.last_used_at })), requests: await query(`select id::text, at, action, resource, status, results from fhir_request where agency_id = $1 and app_id = $2 order by at desc, id desc limit 200`, [ctx.agency.id, a.id]) }; });
  app.post('/api/health-exchange/connections/:id/disconnect', async (request) => { const ctx = await manager(request); if (!(await smart.disconnect(ctx.agency.id, id(request), 'admin'))) throw notFound('Connection'); return { ok: true }; });
  // Apps that open from a member's chart, for the member page.
  app.get('/api/health-exchange/launchable', async (request) => { const ctx = await requireMember(request); return { apps: await query(`select id, name from fhir_app where agency_id = $1 and kind = 'staff' and status = 'active' and launch_url is not null order by lower(name)`, [ctx.agency.id]) }; });
  app.post('/api/health-exchange/apps/:id/launch', async (request) => { const ctx = await requireMember(request); const b = z.object({ member_id: uuid.nullish() }).parse(request.body ?? {}); if (b.member_id) await getRecord(ctx, 'member', b.member_id); return { url: await smart.startLaunch(ctx, id(request), b.member_id ?? null, fhirBase(ctx.agency.slug)) }; });

  // ----- The page an app sends a person to -----
  // Sharing records with an app or saving them asks again who is there.
  const sure = async (request: Parameters<typeof requireView>[0]) => { const view = await requireView(request); await requireProof(request, view); return view; };
  app.get('/api/connect/:id', async (request) => { const { grant, app: a } = await smart.openGrant(id(request)); enterAgency(grant.agency_id); const [agency] = await query<{ id: string; name: string; slug: string }>(`select id, name, slug from agency where id = $1`, [grant.agency_id]); return { kind: a.kind, app: a.name, agency }; });
  app.get('/api/connect/:id/member', async (request) => member.memberConsentPage(await requireView(request), id(request)));
  app.post('/api/connect/:id/member', async (request) => member.answerMember(await ((request.body as { allow?: boolean } | null)?.allow === false ? requireView(request) : sure(request)), id(request), z.object({ allow: z.boolean(), resources: z.array(z.string()).default([]) }).parse(request.body)));
  const staffGrant = async (request: Parameters<typeof requireMember>[0]) => { const ctx = await requireMember(request); const { grant, app: a } = await smart.openGrant(id(request)); if (a.kind !== 'staff' || grant.agency_id !== ctx.agency.id || (grant.launch_user_id && grant.launch_user_id !== ctx.user.id)) throw notFound('Sign-in request'); return { ctx, grant, a }; };
  app.get('/api/connect/:id/staff', async (request) => { const { ctx, grant, a } = await staffGrant(request); const m = grant.launch_member_id ? await getRecord(ctx, 'member', grant.launch_member_id) : null; return { app: a.name, agency: ctx.agency.name, person: ctx.user.name, resources: smart.resourcesIn(grant.asked), keeps_access: /\boffline_access\b/.test(grant.asked), needs_member: /\blaunch\/patient\b|\bpatient\//.test(grant.asked) && !m, member: m ? { id: m.id, name: `${m.first_name} ${m.last_name}` } : null }; });
  app.post('/api/connect/:id/staff', async (request) => {
    const { ctx, grant } = await staffGrant(request); const b = z.object({ allow: z.boolean(), member_id: uuid.nullish() }).parse(request.body); if (!b.allow) return { redirect: await smart.deny(grant) }; const memberId = grant.launch_member_id ?? b.member_id ?? null; if (memberId) await getRecord(ctx, 'member', memberId);
    if (!memberId && /\blaunch\/patient\b|\bpatient\//.test(grant.asked)) throw badRequest('Choose the member.'); return { redirect: await smart.approve(grant, { userId: ctx.user.id, accountId: null, memberId, scopes: grant.asked.split(' ') }) };
  });

  // ----- The member app -----
  app.get('/api/portal/health/sharing', async (request) => member.sharing(await requireView(request)));
  app.get('/api/portal/health/download', async (request, reply) => { const view = await sure(request); return file(reply, await member.downloadOwn(view, format.parse((request.query as { format?: string }).format), fhirBase(view.agency.slug))); });
  app.post('/api/portal/health/apps/:id/disconnect', async (request) => member.disconnectApp(await requireView(request), id(request)));
  app.post('/api/portal/health/codes', async (request) => member.makeCode(await sure(request), z.object({ shared_with: words(200) }).parse(request.body).shared_with));
  app.post('/api/portal/health/codes/:id/cancel', async (request) => member.cancelCode(await requireView(request), id(request)));

  // ----- Opening a shared code: no sign-in. The view token goes in a header, never in the address. -----
  const token = (request: { headers: Record<string, unknown> }) => z.string().min(20).max(100).parse(request.headers['x-share-view']); const slugOf = (request: { params: unknown }) => z.string().max(100).parse((request.params as { slug: string }).slug);
  app.get('/api/public/shared-record/:slug', async (request) => ({ agency: (await agencyBySlug(slugOf(request))).name }));
  app.post('/api/public/shared-record/:slug/open', async (request) => member.openCode(await agencyBySlug(slugOf(request)), z.object({ code: words(20), date_of_birth: day, name: words(120), organization: words(160) }).parse(request.body), request.ip));
  app.get('/api/public/shared-record/:slug/view', async (request) => member.sharedPage(await agencyBySlug(slugOf(request)), token(request)));
  app.get('/api/public/shared-record/:slug/file', async (request, reply) => { const agency = await agencyBySlug(slugOf(request)); const f = format.parse((request.query as { format?: string }).format); const made = await member.sharedFile(agency, token(request), f, fhirBase(agency.slug)); return file(reply, { ...made, name: `${made.name}.${made.ext}` }); });
}
