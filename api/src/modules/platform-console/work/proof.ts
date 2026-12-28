// The proof locker: the documents that show how data is protected, each with its owner, its dates and who may give it out, and its earlier versions kept. What the console proves by itself
// stands beside them, read live (proof-live.ts); the approved answers to questionnaires are in answers.ts. Precedents: Vanta's document center and SafeBase (who may receive what).
import '@fastify/multipart';
import { readFile } from 'node:fs/promises';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { atOnce, query } from '../../../db/client.js';
import { across } from '../../../db/scope.js';
import { addDays, dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, fieldError, forbidden, logFailure, notFound } from '../../../lib/errors.js';
import { every } from '../../../lib/jobs.js';
import { count, usDay } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { keepFile } from '../../../platform/kept-files.js';
import { checkFileType, cleanName } from '../../documents/file-type.js';
import { assertClean, discard, receive } from '../../documents/storage.js';
import { consoleAudit, requireOperator, type Operator } from '../access.js';
import { answerRoutes } from './answers.js';
import { isLink, noPerson } from './plain-text.js';
import { liveProof } from './proof-live.js';
import { assertOperator, mailOperators, operatorsFor } from './tell-operators.js';
import { addWaiting, type Waiting } from './waiting.js';

registerDdl(
  `create table if not exists pc_proof (id uuid primary key default gen_random_uuid(), kind text not null, title text not null, note text, owner_id text, share text not null default 'internal', giver_id text, told_at integer, told_on date, archived_at timestamptz, archive_reason text, created_at timestamptz not null, created_by_name text not null, updated_at timestamptz not null)`,
  `create table if not exists pc_proof_version (id uuid primary key default gen_random_uuid(), proof_id uuid not null references pc_proof(id) on delete cascade, version integer not null, name text, mime text, bytes text, link text, dated_on date not null, valid_until date, note text, added_by_name text not null, added_at timestamptz not null, unique (proof_id, version))`,
);

export const KINDS = { processor: 'Agreement with an outside company', insurance: 'Insurance', policy: 'Policy', risk: 'Risk analysis', test: 'Penetration test', backup: 'Backup and restore test', training: 'Training of Operators', review: 'Access review', accessibility: 'Accessibility statement', other: 'Other' } as const; export type Kind = keyof typeof KINDS;
export const SHARE = { internal: 'Nobody outside', agreement: 'With a confidentiality agreement', open: 'Anyone who asks' } as const; export type Share = keyof typeof SHARE;
/** Days before the end on which the owner hears of it. */
export const WARN = [90, 60, 30, 14, 7, 0];
interface Row { id: string; kind: Kind; title: string; note: string | null; owner_id: string | null; owner: string | null; share: Share; giver_id: string | null; giver: string | null; told_at: number | null; told_on: string | null; version: number | null; version_id: string | null; file: string | null; link: string | null; dated_on: string | null; valid_until: string | null; added_by_name: string | null; added_at: Date | null }
// The contents of the file are never selected for a list: only its name.
const SELECT = `select p.id, p.kind, p.title, p.note, p.owner_id, u.name as owner, p.share, p.giver_id, g.name as giver, p.told_at, p.told_on::text as told_on, v.version, v.id as version_id, v.name as file, v.link, v.dated_on::text as dated_on, v.valid_until::text as valid_until, v.added_by_name, v.added_at from pc_proof p
  left join "user" u on u.id = p.owner_id left join "user" g on g.id = p.giver_id left join lateral (select * from pc_proof_version x where x.proof_id = p.id order by x.version desc limit 1) v on true where p.archived_at is null`;
const today = () => dayIn(DEFAULT_ZONE); const daysTo = (day: string) => Math.round((Date.parse(day) - Date.parse(today())) / 864e5);
const load = async (id: string): Promise<Row> => { const [r] = await query<Row>(`${SELECT} and p.id = $1`, [id]); if (!r) throw notFound('Document'); return r; };

const words = z.string().trim(); const maybe = (n: number) => words.max(n).nullish().transform((v) => v || null); const day = z.iso.date('Enter a date.');
const input = z.object({ kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]), title: words.min(3, 'Title is required.').max(160), note: maybe(1000), owner_id: z.string({ error: 'Owner is required.' }).min(1, 'Owner is required.').max(80), share: z.enum(Object.keys(SHARE) as [Share, ...Share[]]), giver_id: z.string().max(80).nullish().transform((v) => v || null) });
const dates = z.object({ dated_on: day, valid_until: z.union([day, z.literal('')]).nullish().transform((v) => v || null), note: maybe(500) });
async function save(o: Operator, id: string | null, i: z.output<typeof input>): Promise<string> {
  noPerson('title', i.title); noPerson('note', i.note); await assertOperator(i.owner_id); await assertOperator(i.giver_id); if (i.share !== 'internal' && !i.giver_id) throw fieldError('giver_id', 'Who gives it out is required.');
  const old = id ? await load(id) : null; const v = [i.kind, i.title, i.note, i.owner_id, i.share, i.share === 'internal' ? null : i.giver_id, now()];
  const [r] = old ? await query<{ id: string }>(`update pc_proof set kind=$1, title=$2, note=$3, owner_id=$4, share=$5, giver_id=$6, updated_at=$7 where id=$8 returning id`, [...v, old.id]) : await query<{ id: string }>(`insert into pc_proof (kind, title, note, owner_id, share, giver_id, updated_at, created_at, created_by_name) values ($1,$2,$3,$4,$5,$6,$7,$7,$8) returning id`, [...v, o.user.name]);
  await consoleAudit(o, { action: old ? 'proof.save' : 'proof.create', area: 'proof', target: r!.id, summary: `${old ? 'Changed' : 'Added'} the document “${i.title}”.`, before: old ? { kind: old.kind, title: old.title, owner: old.owner_id, share: old.share, giver: old.giver_id } : null, after: i }); return r!.id;
}
/** The newest version counts, and its reminders begin again. */
async function addVersion(o: Operator, r: Row, i: z.output<typeof dates>, what: { name: string; mime: string; bytes: string } | { link: string }): Promise<void> {
  const file = 'bytes' in what ? what : null; const link = 'link' in what ? what.link : null;
  await atOnce(async () => {
    await query(`select 1 from pc_proof where id = $1 for update`, [r.id]); await query(`insert into pc_proof_version (proof_id, version, name, mime, bytes, link, dated_on, valid_until, note, added_by_name, added_at) select $1, coalesce(max(version), 0) + 1, $2, $3, $4, $5, $6, $7, $8, $9, $10 from pc_proof_version where proof_id = $1`, [r.id, file?.name ?? null, file?.mime ?? null, file?.bytes ?? null, link, i.dated_on, i.valid_until, i.note, o.user.name, now()]);
    await query(`update pc_proof set told_at = null, told_on = null, updated_at = $2 where id = $1`, [r.id, now()]);
  });
  await consoleAudit(o, { action: 'proof.version', area: 'proof', target: r.id, summary: `Added a new version of “${r.title}”.`, after: { dated_on: i.dated_on, valid_until: i.valid_until, kind: file ? 'file' : 'link' } });
}
function checkDates(i: z.output<typeof dates>): void { if (i.dated_on > today()) throw fieldError('dated_on', 'The date cannot be in the future.'); if (i.valid_until && i.valid_until < i.dated_on) throw fieldError('valid_until', 'The end is before the date of the document.'); noPerson('note', i.note); }

// ---------- Reminders ----------
/** The owner hears once at each step before the end, then every week until there is a new version. A server that was down catches up with one email, not with all it missed. */
export async function remindProof(): Promise<number> {
  return across('jobs', async () => {
    let told = 0;
    for (const r of await query<Row>(SELECT)) {
      if (!r.valid_until) continue; const left = daysTo(r.valid_until); const step = left < 0 ? -1 : WARN.filter((w) => w >= left).at(-1); if (step === undefined) continue;
      if (step >= 0 ? r.told_at !== null && r.told_at <= step : r.told_at === -1 && r.told_on !== null && r.told_on > addDays(today(), -7)) continue;
      // The mark and the email are kept together or not at all, and nothing is marked when nobody could be written to: the owner then hears as soon as there is somebody. Held first, so that
      // two servers do not both write. One that fails must not keep the others from it.
      try {
        told += await atOnce(async () => {
          if (!(await query(`select 1 from pc_proof where id = $1 and archived_at is null and told_at is not distinct from $2 and told_on is not distinct from $3::date for update`, [r.id, r.told_at, r.told_on])).length) return 0;
          const sent = await mailOperators([r.owner_id], left < 0 ? `${r.title} has ended` : `${r.title} ends ${left === 0 ? 'today' : `in ${count(left, 'day')}`}`, `${KINDS[r.kind]}, valid until ${usDay(r.valid_until!)}. Add the new version when you have it.`, { label: 'Open the document', path: `/console/proof?id=${r.id}` });
          if (sent) await query(`update pc_proof set told_at = $2, told_on = $3 where id = $1`, [r.id, step, today()]); return sent;
        });
      } catch (e) { logFailure(`Reminding of the document ${r.id}`)(e); }
    }
    return told;
  });
}
every(remindProof, 60 * 60_000);
addWaiting('proof', { label: 'Proof', needs: 'operations.manage', read: async (o) => (o.scopeAgencyId ? [] : (await query<Row>(SELECT)).flatMap((r): Waiting[] => {
  const base = { to: `/console/proof?id=${r.id}`, owner: r.owner, ownerId: r.owner_id };
  if (!r.version) return [{ ...base, key: `proof:${r.id}`, group: 'week' as const, title: `Add the file of “${r.title}”`, why: KINDS[r.kind] }];
  if (!r.valid_until) return []; const left = daysTo(r.valid_until); if (left > 30) return [];
  return [{ ...base, key: `proof:${r.id}`, group: left < 0 ? 'now' as const : 'week' as const, title: left < 0 ? `“${r.title}” has ended` : `Renew “${r.title}”`, why: KINDS[r.kind], due: r.valid_until, tone: left < 0 ? 'bad' as const : left <= 7 ? 'warn' as const : null }];
})) });

// ---------- Routes ----------
type P = { Params: { id: string; version: string } }; const idOf = (request: FastifyRequest<P>) => z.uuid().parse(request.params.id);
/** The locker belongs to all agencies together, so an Operator of one agency does not see it. */
async function see(request: FastifyRequest, key?: string): Promise<Operator> { const o = await requireOperator(request, key); if (o.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.'); return o; }
const may = (request: FastifyRequest) => see(request, 'operations.manage');
export async function proofRoutes(app: FastifyInstance): Promise<void> {
  const list = (o: object) => Object.entries(o).map(([value, label]) => ({ value, label: String(label) }));
  app.get('/api/console/proof', async (request) => { await see(request); return { today: today(), kinds: list(KINDS), shares: list(SHARE), operators: await operatorsFor(), documents: (await query<Row>(`${SELECT} order by v.valid_until nulls last, p.title`)).map((r) => ({ ...r, days_left: r.valid_until ? daysTo(r.valid_until) : null })), live: await liveProof() }; });
  app.get<P>('/api/console/proof/:id/versions', async (request) => { await see(request); const r = await load(idOf(request)); return { versions: await query(`select id, version, name as file, link, dated_on::text as dated_on, valid_until::text as valid_until, note, added_by_name, added_at from pc_proof_version where proof_id = $1 order by version desc`, [r.id]) }; });
  app.post('/api/console/proof', async (request) => { const o = await may(request); return { id: await save(o, null, input.parse(request.body)) }; });
  app.put<P>('/api/console/proof/:id', async (request) => { const o = await may(request); return { id: await save(o, idOf(request), input.parse(request.body)) }; });
  app.post<P>('/api/console/proof/:id/link', async (request) => {
    const o = await may(request); const r = await load(idOf(request)); const b = dates.extend({ link: words.min(1, 'Link is required.').max(500) }).parse(request.body); checkDates(b); if (!isLink(b.link)) throw fieldError('link', 'Enter a web address that starts with https, or an address in the console.'); await addVersion(o, r, b, { link: b.link }); return { ok: true };
  });
  app.post<P>('/api/console/proof/:id/file', async (request, reply) => {
    const o = await may(request); const r = await load(idOf(request)); const part = await request.file(); if (!part) throw badRequest('Choose the file.'); const received = await receive(part.file);
    try {
      // The dates stand before the file in the form, so they are here once it has been read.
      const field = (k: string) => { const f = part.fields[k]; return f && !Array.isArray(f) && f.type === 'field' ? String(f.value) : undefined; }; const i = dates.parse({ dated_on: field('dated_on'), valid_until: field('valid_until'), note: field('note') }); checkDates(i);
      if (received.truncated) throw badRequest('The file is too large.'); const name = cleanName(part.filename); const { mime } = checkFileType(name, received.head); if (/^(audio|video|message)\//.test(mime)) throw badRequest('Choose a document or a picture.'); await assertClean(received);
      await addVersion(o, r, i, { name, mime, bytes: await keepFile(null, await readFile(received.tmpPath)) }); return reply.code(201).send({ ok: true });
    } finally { await discard(received); }
  });
  app.get<P>('/api/console/proof/:id/versions/:version/file', async (request, reply) => {
    const o = await see(request); const [f] = await query<{ title: string; version: number; name: string; mime: string; bytes: Buffer }>(`select p.title, v.version, v.name, v.mime, v.bytes from pc_proof_version v join pc_proof p on p.id = v.proof_id where v.id = $1 and p.id = $2 and v.name is not null`, [z.uuid().parse(request.params.version), idOf(request)]); if (!f) throw notFound('File');
    await consoleAudit(o, { action: 'proof.download', area: 'proof', target: request.params.id, summary: `Downloaded “${f.title}”, version ${f.version}.` });
    return reply.header('content-type', f.mime).header('content-disposition', `attachment; filename="file"; filename*=UTF-8''${encodeURIComponent(f.name)}`).header('cache-control', 'private, no-store').send(f.bytes);
  });
  app.post<P>('/api/console/proof/:id/archive', async (request) => {
    const o = await may(request); const r = await load(idOf(request)); const { reason } = z.object({ reason: words.min(3, 'Reason is required.').max(500) }).parse(request.body);
    const [used] = await query<{ question: string }>(`select question from pc_bank_answer where archived_at is null and ($1 = any(proofs) or $1 = any(draft_proofs)) limit 1`, [r.id]); if (used) throw conflict(`The answer to “${used.question}” uses this document. Change the answer first.`);
    await query(`update pc_proof set archived_at = $2, archive_reason = $3 where id = $1`, [r.id, now(), reason]); await consoleAudit(o, { action: 'proof.archive', area: 'proof', target: r.id, summary: `Took the document “${r.title}” out of the locker.`, reason }); return { ok: true };
  });
  answerRoutes(app, (r) => see(r), may);
}
