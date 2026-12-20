// Marketing tools. Plain records (posts, library items, facts, consents) use the generic record routes; the routes
// here carry the checker, counsel decisions, approval, manual publishing, the brand profile and the calendar.
// There is no route that publishes to a social account, no "approve all", and nothing for paid advertising.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireMember } from '../../../lib/context.js';
import { AUDIENCES, CHECKER_VERSION, NO_FINDINGS_TEXT, PATTERN_RULES, POST_STATUSES } from './rules.js';
import {
  approvePost, assertMarketing, calendar, checkText, consentUses, copyPost, decideFinding, decideItem, getBrand, getBrandVersion, markPublished, overview, postDetail, readAssetFile, requestChanges, revokeConsent, runCheck,
  saveAssetFile, saveBrand, saveSettings, settingsOf, submitPost, withdrawPost,
} from './service.js';

const idParam = z.object({ id: z.string().uuid() });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.');
const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Enter a colour such as #1677ff.').nullable().optional();
const line = (max: number) => z.string().max(max).default('');
const brandSchema = z.object({
  public_name: z.string().min(1, 'Enter the public name.').max(120), short_description: line(600), short_description_es: line(600), es_machine_translated: z.boolean().default(false), boilerplate: line(2000), boilerplate_es: line(2000),
  services: z.array(z.string().max(80)).max(40).default([]), counties: z.array(z.string().max(60)).max(60).default([]), languages: z.array(z.string().max(60)).max(40).default([]),
  tone: line(600), words_to_use: line(600), words_to_avoid: line(600), colors: z.object({ primary: hex, secondary: hex, text: hex, background: hex }).default({}), logo_asset_id: z.string().uuid().nullable().default(null), logo_note: line(300),
  audiences: z.array(z.enum(AUDIENCES)).default([...AUDIENCES]), goals: z.array(z.string().max(200)).max(20).default([]),
});

export async function marketingRoutes(app: FastifyInstance) {
  app.get('/api/marketing/overview', async (request) => overview(await requireMember(request)));

  app.get('/api/marketing/settings', async (request) => {
    const ctx = await requireMember(request);
    assertMarketing(ctx);
    return { settings: settingsOf(ctx), can_edit: ctx.can('marketing.approve'), checker: { version: CHECKER_VERSION, rules: PATTERN_RULES.map((r) => ({ key: r.key, class: r.class, title: r.title, detail: r.detail, source: r.source })), no_findings_text: NO_FINDINGS_TEXT }, statuses: POST_STATUSES, audiences: AUDIENCES };
  });
  app.put('/api/marketing/settings', async (request) => {
    const ctx = await requireMember(request);
    assertMarketing(ctx, 'marketing.approve');
    const body = z.object({ secondPersonApproval: z.boolean().optional(), approvalMaxAgeDays: z.number().int().min(1).max(365).nullable().optional(), approvalMaxAgeConfirmed: z.boolean().optional() }).parse(request.body);
    return { settings: await saveSettings(ctx, body) };
  });

  // Brand profile (every save is a new version)
  app.get('/api/marketing/brand', async (request) => getBrand(await requireMember(request)));
  app.get<{ Params: { version: string } }>('/api/marketing/brand/versions/:version', async (request) => getBrandVersion(await requireMember(request), z.coerce.number().int().min(1).parse(request.params.version)));
  app.put('/api/marketing/brand', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ profile: brandSchema, note: z.string().max(300).nullable().optional() }).parse(request.body);
    return saveBrand(ctx, body.profile, body.note);
  });

  // Calendar
  app.get<{ Querystring: { from?: string; to?: string } }>('/api/marketing/calendar', async (request) => {
    const ctx = await requireMember(request);
    const q = z.object({ from: day, to: day }).parse(request.query);
    return calendar(ctx, q.from, q.to);
  });

  // Posts
  app.post('/api/marketing/check', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({
      body: z.string().max(10000), title: z.string().max(200).nullable().optional(), audience: z.string().nullable().optional(), channels: z.array(z.string()).nullable().optional(), image_name: z.string().nullable().optional(), image_alt: z.string().nullable().optional(),
      is_client_story: z.boolean().nullable().optional(), shows_real_person: z.boolean().nullable().optional(), uses_partner_logo: z.boolean().nullable().optional(), logo_permission_on_file: z.boolean().nullable().optional(), consent_id: z.string().uuid().nullable().optional(),
    }).parse(request.body);
    return checkText(ctx, body);
  });
  app.get<{ Params: { id: string } }>('/api/marketing/posts/:id', async (request) => postDetail(await requireMember(request), idParam.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/marketing/posts/:id/check', async (request) => {
    const ctx = await requireMember(request);
    const id = idParam.parse(request.params).id;
    await runCheck(ctx, id);
    return postDetail(ctx, id);
  });
  app.post<{ Params: { id: string } }>('/api/marketing/posts/:id/submit', async (request) => submitPost(await requireMember(request), idParam.parse(request.params).id));
  app.post<{ Params: { id: string; key: string } }>('/api/marketing/posts/:id/findings/:key/decide', async (request) => {
    const ctx = await requireMember(request);
    const params = z.object({ id: z.string().uuid(), key: z.string().max(60) }).parse(request.params);
    const body = z.object({ outcome: z.enum(['cleared', 'change_required']), note: z.string().max(1000) }).parse(request.body);
    return decideFinding(ctx, params.id, params.key, body);
  });
  app.post<{ Params: { id: string } }>('/api/marketing/posts/:id/approve', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ confirm: z.boolean() }).parse(request.body);
    return approvePost(ctx, idParam.parse(request.params).id, body.confirm);
  });
  app.post<{ Params: { id: string } }>('/api/marketing/posts/:id/request-changes', async (request) => {
    const ctx = await requireMember(request);
    return requestChanges(ctx, idParam.parse(request.params).id, z.object({ note: z.string().max(500) }).parse(request.body).note);
  });
  app.post<{ Params: { id: string } }>('/api/marketing/posts/:id/publish-manual', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ link: z.string().max(600), published_at: z.string().datetime({ offset: true }).nullable().optional() }).parse(request.body);
    return markPublished(ctx, idParam.parse(request.params).id, body);
  });
  app.post<{ Params: { id: string } }>('/api/marketing/posts/:id/withdraw', async (request) => {
    const ctx = await requireMember(request);
    return withdrawPost(ctx, idParam.parse(request.params).id, z.object({ reason: z.string().max(500) }).parse(request.body).reason);
  });
  app.post<{ Params: { id: string } }>('/api/marketing/posts/:id/copy', async (request, reply) => reply.code(201).send(await copyPost(await requireMember(request), idParam.parse(request.params).id)));

  // Library items and approved facts
  for (const [path, object] of [['assets', 'marketing_asset'], ['facts', 'marketing_fact']] as const) {
    app.post<{ Params: { id: string } }>(`/api/marketing/${path}/:id/status`, async (request) => {
      const ctx = await requireMember(request);
      const body = z.object({ status: z.enum(['approved', 'retired', 'draft']) }).parse(request.body);
      return decideItem(ctx, object, idParam.parse(request.params).id, body.status);
    });
  }
  app.post<{ Params: { id: string } }>('/api/marketing/assets/:id/file', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ name: z.string().min(1).max(200), mime: z.string().max(80), base64: z.string().min(1).max(12_000_000), right_to_use_confirmed: z.boolean() }).parse(request.body);
    return saveAssetFile(ctx, idParam.parse(request.params).id, body);
  });
  app.get<{ Params: { id: string } }>('/api/marketing/assets/:id/file', async (request, reply) => {
    const ctx = await requireMember(request);
    const file = await readAssetFile(ctx, idParam.parse(request.params).id);
    return reply.header('Content-Type', file.mime).header('Content-Disposition', `inline; filename="${file.name.replace(/"/g, '')}"`).header('Cache-Control', 'private, max-age=300').header('Cross-Origin-Resource-Policy', 'same-site').send(file.bytes);
  });

  // Consents
  app.get<{ Params: { id: string } }>('/api/marketing/consents/:id/uses', async (request) => consentUses(await requireMember(request), idParam.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/marketing/consents/:id/revoke', async (request) => {
    const ctx = await requireMember(request);
    return revokeConsent(ctx, idParam.parse(request.params).id, z.object({ reason: z.string().max(300).default('') }).parse(request.body ?? {}).reason);
  });
}
