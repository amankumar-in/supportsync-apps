// What is on record about an Operator before they may work with a real agency: the training and the agreements, with the papers that show them. Another Operator records them.
// The only Operator who can manage Operators records their own, with the papers attached, and the record says so. Precedent: a compliance platform (Vanta, Drata) keeps
// each person's training and signed agreements with the file that proves it.
import { readFile } from 'node:fs/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, forbidden, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { fieldError } from '../../platform/actions.js';
import { keepFile } from '../../platform/kept-files.js';
import { checkFileType, cleanName } from '../documents/file-type.js';
import { assertClean, discard, receive } from '../documents/storage.js';
import { consoleAudit, requireOperator } from './access.js';
import type { Papers } from './support-access.js';

export const PAPER_KINDS = { training: 'Training certificate', confidentiality: 'Confidentiality agreement', subcontractor: 'Subcontractor agreement' } as const;
export type PaperKind = keyof typeof PAPER_KINDS;
const KINDS = Object.keys(PAPER_KINDS) as [PaperKind, ...PaperKind[]];

registerDdl(
  `create table if not exists pc_operator_paper (
     id uuid primary key default gen_random_uuid(), user_id text not null references "user"(id) on delete cascade, kind text not null, name text not null, mime text not null, bytes text not null,
     added_by text not null, added_by_name text not null, added_at timestamptz not null)`,
  `create index if not exists pc_operator_paper_user on pc_operator_paper (user_id, added_at desc)`,
  `alter table pc_operator add column if not exists papers_self boolean not null default false`,
);

/** Whether nobody but this person can manage Operators, so that nobody else could write their record. */
export async function onlyManager(userId: string): Promise<boolean> {
  return !(await query(`select 1 from platform_admin a left join pc_operator p on p.user_id = a.user_id where a.user_id <> $1 and (a.role = 'admin' or 'operators.manage' = any(p.keys)) and p.scope_agency_id is null and (p.ends_on is null or p.ends_on >= $2)`, [userId, dayIn(DEFAULT_ZONE, now())])).length;
}
const operatorName = async (userId: string): Promise<string> => { const [u] = await query<{ name: string }>(`select u.name from platform_admin a join "user" u on u.id = a.user_id where a.user_id = $1`, [userId]); if (!u) throw notFound('Operator'); return u.name; };
async function mayRecord(o: { user: { id: string } }, userId: string): Promise<void> { if (userId === o.user.id && !(await onlyManager(o.user.id))) throw forbidden('Another Operator records this for you.'); }

type P = { Params: { user: string; paper: string } };
export async function operatorPaperRoutes(app: FastifyInstance) {
  app.put<P>('/api/console/operators/:user/papers', async (request) => {
    const o = await requireOperator(request, 'operators.manage'); const user = request.params.user; const day = z.iso.date('Enter a date.').nullish(); const b = z.object({ trained_on: day, confidentiality_on: day, contractor: z.boolean().default(false), subcontractor_on: day }).parse(request.body); const today = dayIn(DEFAULT_ZONE, now());
    for (const k of ['trained_on', 'confidentiality_on', 'subcontractor_on'] as const) if (b[k] && b[k]! > today) throw fieldError(k, 'The date cannot be in the future.');
    await mayRecord(o, user); const name = await operatorName(user); const self = user === o.user.id;
    // Somebody who writes their own record attaches what shows it.
    if (self) {
      const have = new Set((await query<{ kind: string }>(`select distinct kind from pc_operator_paper where user_id = $1`, [user])).map((r) => r.kind));
      for (const [kind, field] of [['training', 'trained_on'], ['confidentiality', 'confidentiality_on'], ['subcontractor', 'subcontractor_on']] as const) if (b[field] && !have.has(kind)) throw fieldError(field, `Attach the ${PAPER_KINDS[kind].toLowerCase()} first. You are recording your own.`);
    }
    const [was] = await query<Papers>(`select trained_on::text, confidentiality_on::text, coalesce(contractor, false) as contractor, subcontractor_on::text from pc_operator where user_id = $1`, [user]);
    await query(`insert into pc_operator (user_id, trained_on, confidentiality_on, contractor, subcontractor_on, papers_self, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$7) on conflict (user_id) do update set trained_on = excluded.trained_on, confidentiality_on = excluded.confidentiality_on, contractor = excluded.contractor, subcontractor_on = excluded.subcontractor_on, papers_self = excluded.papers_self, updated_at = excluded.updated_at`, [user, b.trained_on ?? null, b.confidentiality_on ?? null, b.contractor, b.subcontractor_on ?? null, self, now()]);
    await consoleAudit(o, { action: 'operator.papers', area: 'operators', target: user, summary: self ? `${name} recorded their own training and agreements. No other Operator could.` : `Training and agreements of ${name} were recorded.`, before: was ?? null, after: b }); return { ok: true };
  });

  app.post<P>('/api/console/operators/:user/papers/:paper', async (request, reply) => {
    const o = await requireOperator(request, 'operators.manage'); const user = request.params.user; const kind = z.enum(KINDS).parse(request.params.paper); await mayRecord(o, user); const name = await operatorName(user);
    const part = await request.file(); if (!part) throw badRequest('Choose the file.');
    const received = await receive(part.file);
    try {
      if (received.truncated) throw badRequest('The file is too large.');
      const name_ = cleanName(part.filename); const { mime } = checkFileType(name_, received.head);
      if (!['application/pdf', 'image/png', 'image/jpeg'].includes(mime)) throw badRequest('Choose a PDF or a picture (PNG or JPEG).');
      await assertClean(received);
      await query(`insert into pc_operator_paper (user_id, kind, name, mime, bytes, added_by, added_by_name, added_at) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [user, kind, name_, mime, await keepFile(null, await readFile(received.tmpPath)), o.user.id, o.user.name, now()]);
      await consoleAudit(o, { action: 'operator.paper.add', area: 'operators', target: user, summary: `${PAPER_KINDS[kind]} of ${name} was attached.` });
      return reply.code(201).send({ ok: true });
    } finally { await discard(received); }
  });

  app.get<P>('/api/console/operators/:user/papers/:paper', async (request, reply) => {
    await requireOperator(request, 'operators.manage');
    const [file] = await query<{ name: string; mime: string; bytes: Buffer }>(`select name, mime, bytes from pc_operator_paper where id = $1 and user_id = $2`, [z.uuid().parse(request.params.paper), request.params.user]);
    if (!file) throw notFound('File');
    return reply.header('content-type', file.mime).header('content-disposition', `attachment; filename="file"; filename*=UTF-8''${encodeURIComponent(file.name)}`).header('cache-control', 'private, no-store').send(file.bytes);
  });
}
