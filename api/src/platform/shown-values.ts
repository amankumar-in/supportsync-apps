// A protected value of an agency's own field: covered on every page, list, report, export and AI answer, and opened one at a time by a person who may.
// Precedent: Salesforce Shield masked fields with "View", and break-the-glass reasons in hospital systems. Each opening is written to the audit trail.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { assertCan, isUuid, requireMember } from '../lib/context.js';
import { fieldError, forbidden, notFound } from '../lib/errors.js';
import { assistantScope } from '../modules/assistant/scope.js';
import { audit } from './audit.js';
import { getRecord, isCovered, objectFor } from './engine.js';
import { mayOpenTags, openFrom, placeOf, SENSITIVE_TAGS, type SensitiveTag } from './sensitive.js';

export async function shownValueRoutes(app: FastifyInstance): Promise<void> {
  app.post<{ Params: { object: string; id: string } }>('/api/o/:object/:id/show-value', async (request) => {
    const ctx = await requireMember(request); const { object, id } = request.params;
    const { field: key, reason } = z.object({ field: z.string().max(80).describe('Key of the protected field.'), reason: z.string().trim().max(500).nullish().describe('Why the value is needed.') }).parse(request.body ?? {});
    const def = await objectFor(ctx, object); assertCan(ctx, `${object}.view`); const field = def.fieldMap.get(key); if (!field || !isCovered(field) || !isUuid(id)) throw notFound('Field');
    if (assistantScope() || ctx.support || !ctx.can('phi.sensitive')) throw forbidden(`Your role does not show “${field.label}”.`);
    if (field.kind) {
      const tag = field.kind as SensitiveTag; const kind = String((SENSITIVE_TAGS as Record<string, string>)[tag]).toLowerCase();
      if (!(await mayOpenTags(ctx, [tag])) || !openFrom([tag], placeOf(request)).length) throw forbidden(`“${field.label}” is protected as ${kind}. The privacy officer approves who may open it.`);
      if (!reason) throw fieldError('reason', 'Reason is required.');
    }
    const record = await getRecord(ctx, object, id, { shown: key });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object, recordId: id, recordLabel: String(record._name ?? ''), summary: `Opened the protected field “${field.label}”`, reason: reason || null, restricted: Boolean(field.kind), ip: ctx.ip, userAgent: ctx.userAgent });
    return { value: record[key] ?? null, label: (record._labels as Record<string, string> | undefined)?.[key] ?? null };
  });
}
