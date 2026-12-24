// The door for a scanner's folder, and for a fax or mail service: each gets a key of its own that can only hand files in. A file lands in
// the unfiled queue, or with the member its cover sheet names, as if the person who made the key had uploaded it.
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { enterAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { HttpError, forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { defineAction } from '../../platform/actions.js';
import { mayFile, type Source } from './intake.js';

const hashOf = (key: string) => createHash('sha256').update(key).digest('hex');
const refused = () => new HttpError(401, 'key_refused', 'This key does not work. Make a new one in Admin, Documents.');

/** Whose key this is, as the person files are received for. The key works only while that person still may file documents. */
export async function openIntakeKey(header: string | undefined): Promise<{ ctx: Ctx; keyId: string; source: Source; name: string }> {
  const key = /^Bearer (ssk_[A-Za-z0-9_-]{20,100})$/.exec(header ?? '')?.[1];
  const [row] = key ? await query<{ id: string; agency_id: string; user_id: string; name: string; source: Source }>(`select id, agency_id, user_id, name, source from doc_intake_key where key_hash = $1 and revoked_at is null`, [hashOf(key)]) : [];
  if (!row) throw refused();
  enterAgency(row.agency_id, row.user_id);
  const { ctxForUser } = await import('../reports/store.js');
  const ctx = await ctxForUser(row.agency_id, row.user_id);
  if (!ctx || !mayFile(ctx)) throw refused();
  return { ctx, keyId: row.id, source: row.source, name: row.name };
}
export const countIntake = (keyId: string, files: number) => query(`update doc_intake_key set files = files + $2, last_used_at = $3 where id = $1`, [keyId, files, now()]);

const log = (ctx: Ctx, id: string, summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup_change', object: 'document', recordId: id, summary, ip: ctx.ip, userAgent: ctx.userAgent });
defineAction({
  name: 'list_intake_keys', title: 'See connected scanners and fax services', effect: 'read', permission: ['setup.customize'], description: 'Scanner folders and services that hand in files, with when each was last used.', input: z.object({}),
  run: async (ctx) => ({ keys: await query(`select k.id, k.name, k.source, k.created_at, k.last_used_at, k.files, k.revoked_at, u.name as by_name from doc_intake_key k left join "user" u on u.id = k.user_id where k.agency_id = $1 order by k.revoked_at nulls first, k.created_at desc`, [ctx.agency.id]) }),
});
defineAction({
  name: 'make_intake_key', title: 'Connect a scanner or fax service', effect: 'final', permission: ['setup.customize', 'document.create', 'member.view'], description: 'Makes a key with which one scanner folder or service can hand files in. The key is shown once.',
  input: z.object({ name: z.string().trim().min(1, 'Name is required.').max(80).describe('For example Front desk scanner.'), source: z.enum(['scan', 'fax', 'email']).describe('What arrives this way.') }),
  run: async (ctx, i) => {
    if (!mayFile(ctx)) throw forbidden('Only somebody who files documents can connect a scanner.');
    const key = `ssk_${randomBytes(32).toString('base64url')}`;
    const [row] = await query<{ id: string }>(`insert into doc_intake_key (agency_id, name, source, key_hash, user_id, created_at) values ($1,$2,$3,$4,$5,$6) returning id`, [ctx.agency.id, i.name, i.source, hashOf(key), ctx.user.id, now()]);
    await log(ctx, row!.id, `Connected ${i.name}`);
    return { id: row!.id, key };
  },
});
defineAction({
  name: 'revoke_intake_key', title: 'Disconnect a scanner or fax service', effect: 'final', permission: ['setup.customize'], description: 'The key stops working at once. Files that arrived stay.', input: z.object({ id: z.string().uuid().describe('The connection.') }),
  run: async (ctx, i) => {
    const [row] = await query<{ name: string }>(`update doc_intake_key set revoked_at = $3 where id = $1 and agency_id = $2 and revoked_at is null returning name`, [i.id, ctx.agency.id, now()]);
    if (!row) throw notFound('Connection');
    await log(ctx, i.id, `Disconnected ${row.name}`);
    return { ok: true };
  },
});
