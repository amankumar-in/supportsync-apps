// The console's page of the Spanish wording: what is written, who read it, what was corrected and what is approved.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { csvCell } from '../export/agency-export.js';
import { consoleAudit, requireOperator, type Operator } from '../platform-console/access.js';
import { GLOSSARY } from './glossary.js';
import { PART_KEYS, PARTS, type Part } from './parts.js';
import { approvePart, correctionsForCode, listParts, recordReview, saveCorrections, showPart, takeBackApproval, withdrawCorrection } from './review.js';

type P = { Params: { part: string } }; const partIn = z.enum(PART_KEYS as [Part, ...Part[]]); const words = (label: string, n: number) => z.string().trim().min(3, `${label} is required.`).max(n);
export async function languageRoutes(app: FastifyInstance) {
  const all = async (request: FastifyRequest, key?: string): Promise<Operator> => { const o = await requireOperator(request, key); if (o.scopeAgencyId) throw badRequest('Your Operator account is limited to one agency.'); return o; };
  const say = (o: Operator, action: string, summary: string) => consoleAudit(o, { action, area: 'operations', summary });
  app.get('/api/console/wording', async (request) => { await all(request); return { parts: await listParts(), glossary: GLOSSARY.map(({ en, es, why }) => ({ en, es, why })) }; });
  app.get<P>('/api/console/wording/:part', async (request) => { await all(request); return showPart(partIn.parse(request.params.part)); });
  app.post<P>('/api/console/wording/:part/review', async (request) => {
    const o = await all(request, 'operations.manage'); const part = partIn.parse(request.params.part); const b = z.object({ fingerprint: z.string().regex(/^[0-9a-f]{16}$/), reviewer: words('Reviewer', 160), qualification: words('Qualification', 300), reviewed_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.') }).parse(request.body);
    if (b.reviewed_on > dayIn('America/Los_Angeles', now())) throw badRequest('The day of the review cannot be later than today.');
    await recordReview({ id: o.user.id, name: o.user.name }, { part, ...b }); await say(o, 'wording.review', `Recorded that ${b.reviewer} read the Spanish of “${PARTS[part].name}”.`); return { ok: true };
  });
  app.post<P>('/api/console/wording/:part/approval', async (request) => {
    const o = await all(request, 'operations.manage'); const part = partIn.parse(request.params.part); const { approved } = z.object({ approved: z.boolean() }).parse(request.body);
    if (approved) { const r = await approvePart({ id: o.user.id, name: o.user.name }, part); await say(o, 'wording.approve', `Approved the Spanish of “${PARTS[part].name}”, reviewed by ${r.reviewer}.`); } else { await takeBackApproval(part); await say(o, 'wording.withdraw', `Withdrew the approval of the Spanish of “${PARTS[part].name}”.`); }
    return { ok: true };
  });
  app.post('/api/console/wording/corrections', async (request) => {
    const o = await all(request, 'operations.manage'); const b = z.object({ translator: words('Translator', 160), how: z.enum(['person', 'machine']), rows: z.array(z.object({ key: z.string().max(200), es: z.string().max(4000), note: z.string().max(1000).nullish() })).min(1).max(4000) }).parse(request.body);
    const done = await saveCorrections({ name: o.user.name }, b); if (done.saved) await say(o, 'wording.correct', `Saved ${count(done.saved, 'correction')} of the Spanish wording from ${b.translator}.`); return done;
  });
  app.delete<{ Params: { id: string } }>('/api/console/wording/corrections/:id', async (request) => { const o = await all(request, 'operations.manage'); await withdrawCorrection(z.uuid().parse(request.params.id)); await say(o, 'wording.correct', 'Withdrew a correction of the Spanish wording.'); return { ok: true }; });
  app.get('/api/console/wording/corrections', async (request, reply) => { await all(request); reply.header('content-disposition', 'attachment; filename="spanish-corrections.json"').type('application/json'); return JSON.stringify(await correctionsForCode(), null, 1); });
  // For a translator: every text with room for a better one. The same file is read back.
  app.get<P>('/api/console/wording/:part/file', async (request, reply) => {
    await all(request); const p = await showPart(partIn.parse(request.params.part)); const line = (cells: unknown[]) => cells.map(csvCell).join(',');
    reply.header('content-disposition', `attachment; filename="spanish-${p.key}.csv"`).type('text/csv; charset=utf-8');
    return `\ufeff${[line(['Key', 'Critical', 'Changed', 'English', 'Spanish', 'Corrected Spanish', 'Comment']), ...p.rows.map((r) => line([r.key, r.critical ? 'Yes' : '', r.changed ? 'Yes' : '', r.en, r.es, r.correction?.es ?? '', r.correction?.note ?? '']))].join('\r\n')}\r\n`;
  });
}
