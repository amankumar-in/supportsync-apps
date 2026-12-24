// A plan's connection beyond its address: the password or key, the server's own key, file encryption and whether files may leave by themselves.
// Precedent: the managed file transfer of an integration engine (Rhapsody): a credential is written and never read back, a changed server key
// stops the route until an administrator accepts it, and every use is on the connection's log.
import { createMessage, decrypt, encrypt, generateKey, readKey, readMessage, readPrivateKey, type PublicKey } from 'openpgp';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, sysUpdate, todayOf } from '../clinical/common.js';
import { openFor, sealFor } from '../migration/agency-key.js';

type Who = Pick<Ctx, 'user'> | null;
/** Every sign-in, transfer and change of a connection, with who did it. */
export async function logUse(c: { id: string; agency_id?: unknown }, agencyId: string, who: Who, action: string, ok: boolean, summary: string): Promise<void> {
  await query(`insert into exchange_connection_event (agency_id, connection_id, at, user_id, user_name, action, ok, summary) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [agencyId, c.id, now(), who?.user.id ?? null, who?.user.name ?? 'SupportSync', action, ok, summary.slice(0, 500)]);
}
const changed = async (ctx: Ctx, c: RecordRow, action: string, summary: string) => {
  await logUse(c, ctx.agency.id, ctx, action, true, summary);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'exchange_connection', recordId: c.id, recordLabel: String(c.name), summary, ip: ctx.ip, userAgent: ctx.userAgent });
};

// ---------- the password or key ----------
const NAMED = /^EXCHANGE_SFTP_[A-Z0-9_]+$/;
const onServer = (name: unknown): string | null => (typeof name === 'string' && NAMED.test(name) ? process.env[name] || null : null);
/** What the connection signs in with: what was typed here, else the older server setting. For the sign-in only; no answer ever carries it. */
export async function secretOf(c: RecordRow): Promise<string | null> {
  const [row] = await query<{ sealed: Buffer }>(`select sealed from exchange_secret where agency_id = $1 and connection_id = $2`, [c.agency_id, c.id]);
  return row ? (await openFor(String(c.agency_id), `connection:${c.id}`, row.sealed)).toString('utf8') : onServer(c.secret_name);
}
/** Which of these connections have something to sign in with. */
export async function withSecret(agencyId: string, list: Array<{ id: string; secret_name?: unknown }>): Promise<Set<string>> {
  const kept = await query<{ connection_id: string }>(`select connection_id from exchange_secret where agency_id = $1`, [agencyId]);
  return new Set([...kept.map((k) => k.connection_id), ...list.filter((c) => onServer(c.secret_name)).map((c) => c.id)]);
}
/** Writes or replaces the password or key. The old one is gone at once, and the connection is tested again before anything leaves by itself. */
export async function saveSecret(ctx: Ctx, id: string, secret: string): Promise<{ set_on: string }> {
  const c = await getRecord(ctx, 'exchange_connection', id); const at = now(); const [had] = await query(`select 1 from exchange_secret where agency_id = $1 and connection_id = $2`, [ctx.agency.id, id]);
  if (c.auth === 'key' && !/BEGIN [A-Z ]*PRIVATE KEY/.test(secret)) throw fieldError('secret', 'Paste the whole private key, with its first and last line.');
  await query(`insert into exchange_secret (connection_id, agency_id, sealed, set_by, set_at) values ($1,$2,$3,$4,$5) on conflict (connection_id) do update set sealed = excluded.sealed, set_by = excluded.set_by, set_at = excluded.set_at`, [id, ctx.agency.id, sealFor(ctx.agency.id, `connection:${id}`, Buffer.from(secret, 'utf8')), ctx.user.id, at]);
  await sysUpdate(ctx, 'exchange_connection', id, { secret_set_at: at.toISOString(), secret_set_by: ctx.user.id, last_test_ok: null, last_test_message: null });
  await changed(ctx, c, 'credential_changed', `${c.auth === 'key' ? 'Private key' : 'Password'} ${had ? 'replaced' : 'added'}`); return { set_on: at.toISOString() };
}

/** Takes the password or key away. Nothing signs in with it again until a new one is added; an older server setting is let go too. */
export async function removeSecret(ctx: Ctx, id: string): Promise<{ removed: true }> {
  const c = await getRecord(ctx, 'exchange_connection', id);
  const had = await query(`delete from exchange_secret where agency_id = $1 and connection_id = $2 returning connection_id`, [ctx.agency.id, id]);
  if (!had.length && !onServer(c.secret_name)) throw conflict('No password or key is saved for this connection.');
  await sysUpdate(ctx, 'exchange_connection', id, { secret_name: null, secret_set_at: null, secret_set_by: null, last_test_ok: null, last_test_message: null });
  await changed(ctx, c, 'credential_changed', `${c.auth === 'key' ? 'Private key' : 'Password'} removed`); return { removed: true };
}

// ---------- the server's own key ----------
/** Submission methods with folders on the payer's server. Plan files leave through the first two; the third is a clearinghouse's mailbox. */
export const FOLDER_ROUTES = ['sftp', 'ftps', 'availity']; export const FILE_ROUTES = ['sftp', 'ftps'];
export const plainFingerprint = (text: string) => text.trim().replace(/^SHA256:/i, '').replace(/=+$/, '').replace(/:/g, '');
/** The server showed a key nobody has accepted, before any password was sent. */
export class HostKeyError extends Error { constructor(public readonly offered: string) { super('Host key not accepted'); } }
defineAction({
  name: 'approve_plan_host_key', title: 'Approve a server fingerprint', effect: 'final', permission: ['exchange_connection.edit', 'plan_files.manage'], description: 'Accepts the fingerprint a health plan’s file server showed, after comparing it with the one the plan gave. Until then the connection is refused.',
  input: z.object({ connection_id: z.uuid().describe('The connection.'), fingerprint: z.string().trim().min(1, 'Fingerprint is required.').max(200).describe('The fingerprint the server showed.'), how: z.string().trim().min(3, 'Say how the plan confirmed it.').max(500).describe('Who at the plan confirmed it, how and when.') }),
  run: async (ctx, i) => {
    const c = await getRecord(ctx, 'exchange_connection', i.connection_id); if (!c.offered_fingerprint) throw conflict('The server has shown no new fingerprint. Test the connection first.');
    if (plainFingerprint(String(c.offered_fingerprint)) !== plainFingerprint(i.fingerprint)) throw conflict('The server has shown another fingerprint since. Compare it again.');
    await sysUpdate(ctx, 'exchange_connection', c.id, { host_fingerprint: c.offered_fingerprint, offered_fingerprint: null, offered_on: null }); await closeTask(ctx, `exchange_connection:${c.id}:host_key`);
    await changed(ctx, c, 'host_key_approved', `Server fingerprint approved: ${i.how}`); return { fingerprint: c.offered_fingerprint };
  },
});

// ---------- file encryption ----------
/** The plan's public key, read once when it is saved: a private key, a broken one or one that cannot encrypt is refused with the reason. */
export async function readPlanKey(armored: string): Promise<{ key: PublicKey; fingerprint: string; expiresOn: string | null }> {
  const key = await readKey({ armoredKey: armored.trim() }).catch(() => { throw fieldError('pgp_key', 'This is not a public key. Paste the whole block, from BEGIN PGP PUBLIC KEY BLOCK to END PGP PUBLIC KEY BLOCK.'); });
  if (key.isPrivate()) throw fieldError('pgp_key', 'This is a private key. Paste the plan’s public key, and tell the plan that its private key was sent.');
  await key.getEncryptionKey(undefined, now()).catch(() => { throw fieldError('pgp_key', 'This key cannot be used to encrypt: it has expired, was revoked or is for signing only. Ask the plan for its current key.'); });
  const until = await key.getExpirationTime(); return { key: key.toPublic(), fingerprint: key.getFingerprint().toUpperCase(), expiresOn: until instanceof Date ? dayIn('UTC', until) : null };
}
export async function encryptForPlan(armored: string, data: Buffer): Promise<Buffer> {
  const { key } = await readPlanKey(armored); return Buffer.from(await encrypt({ message: await createMessage({ binary: new Uint8Array(data), date: now() }), encryptionKeys: key, format: 'binary', date: now() }) as Uint8Array);
}

// ---------- our own key, for files the plan sends us encrypted ----------
/** Opens a file the plan encrypted to our key. A file that is not encrypted comes back as it is; one that cannot be opened stays as it came, for a person. */
export async function openFromPlan(c: RecordRow, data: Buffer): Promise<Buffer> {
  const armored = data.subarray(0, 27).toString('latin1') === '-----BEGIN PGP MESSAGE-----';
  if (!armored && !((data[0] ?? 0) & 0x80)) return data;
  const [row] = await query<{ sealed: Buffer }>(`select sealed from exchange_file_key where agency_id = $1 and connection_id = $2`, [c.agency_id, c.id]);
  if (!row) return data;
  try {
    const key = await readPrivateKey({ armoredKey: (await openFor(String(c.agency_id), `file key:${c.id}`, row.sealed)).toString('utf8') });
    const message = armored ? await readMessage({ armoredMessage: data.toString('utf8') }) : await readMessage({ binaryMessage: new Uint8Array(data) });
    const opened = await decrypt({ message, decryptionKeys: key, format: 'binary', date: now() });
    return Buffer.from(opened.data as Uint8Array);
  } catch { return data; }
}
defineAction({
  name: 'make_our_file_key', title: 'Make our key for encrypted files', effect: 'final', permission: ['exchange_connection.edit', 'plan_files.manage'], description: 'Makes the key pair a health plan uses to encrypt the files it sends us on this connection. The private half stays here, encrypted; the public half is shown to send to the plan. Making a new one replaces the old.',
  input: z.object({ connection_id: z.uuid().describe('The connection.') }),
  run: async (ctx, i) => {
    const c = await getRecord(ctx, 'exchange_connection', i.connection_id);
    const { privateKey, publicKey } = await generateKey({ type: 'rsa', rsaBits: 3072, userIDs: [{ name: `${ctx.agency.name} eligibility and claim files` }], format: 'armored', date: now() });
    await query(`insert into exchange_file_key (connection_id, agency_id, sealed, made_by, made_at) values ($1,$2,$3,$4,$5) on conflict (connection_id) do update set sealed = excluded.sealed, made_by = excluded.made_by, made_at = excluded.made_at`, [c.id, ctx.agency.id, sealFor(ctx.agency.id, `file key:${c.id}`, Buffer.from(privateKey, 'utf8')), ctx.user.id, now()]);
    await sysUpdate(ctx, 'exchange_connection', c.id, { our_public_key: publicKey });
    await changed(ctx, c, 'file_key_made', 'Our key for encrypted files was made');
    return { public_key: publicKey };
  },
});

// ---------- what a save of the connection may change ----------
const ROUTE = ['host', 'port', 'username', 'auth', 'outbound_folder', 'route', 'file_encryption', 'pgp_key', 'payer_id'] as const;
/** Part of the connection's own save: a new server needs its own key, and a changed route is switched off until it was checked again. */
export async function checkConnection(next: Record<string, unknown>, before: RecordRow | null, bySystem: boolean): Promise<void> {
  const val = (k: string) => (next[k] !== undefined ? next[k] : before?.[k]) ?? null; const differs = (k: string) => next[k] !== undefined && String(next[k] ?? '') !== String(before?.[k] ?? '');
  if (before && (differs('host') || differs('port'))) { if (!differs('host_fingerprint')) next.host_fingerprint = null; Object.assign(next, { offered_fingerprint: null, offered_on: null, last_test_ok: null, last_test_message: null }); }
  else if (before?.host_fingerprint && !bySystem && next.host_fingerprint !== undefined && plainFingerprint(String(next.host_fingerprint ?? '')) !== plainFingerprint(String(before.host_fingerprint))) throw fieldError('host_fingerprint', 'The fingerprint of this server changes only when the server shows a new one and it is approved. Test the connection.');
  if (differs('pgp_key') || (differs('file_encryption') && val('file_encryption') === 'pgp')) {
    if (val('pgp_key')) { const k = await readPlanKey(String(val('pgp_key'))); Object.assign(next, { pgp_fingerprint: k.fingerprint, pgp_expires_on: k.expiresOn }); } else Object.assign(next, { pgp_fingerprint: null, pgp_expires_on: null });
  }
  if (differs('file_encryption') || differs('pgp_key')) {
    if (val('file_encryption') === 'pgp' && !val('pgp_key')) throw fieldError('pgp_key', 'Public key of the plan is required.');
    if (['none', 'pgp'].includes(String(val('file_encryption'))) && !String(val('encryption_confirmed_by') ?? '').trim()) throw fieldError('encryption_confirmed_by', 'Say who at the plan confirmed this.');
  }
  if (before && before.send_plan_files && before.send_plan_files !== 'off' && next.send_plan_files === undefined && (ROUTE.some(differs) || (differs('status') && next.status !== 'active'))) Object.assign(next, { send_plan_files: 'off', plan_approved_on: null, plan_approval_id: null });
}

// ---------- sending from SupportSync ----------
/** What still stands between this connection and a file that leaves from here. Empty when it may be used. */
export function sendingGaps(c: RecordRow, signIn: boolean): string[] {
  return [!FILE_ROUTES.includes(String(c.route)) ? 'secure file transfer as the submission method' : '', !String(c.outbound_folder ?? '').trim() ? 'outbound folder' : '', !signIn ? 'password or key' : '', c.route !== 'ftps' && !c.host_fingerprint ? 'approved server fingerprint' : '', c.last_test_ok !== true ? 'successful test' : '',
    !['none', 'pgp'].includes(String(c.file_encryption ?? '')) ? 'file encryption confirmed by the plan' : ''].filter(Boolean);
}
defineAction({
  name: 'set_plan_file_sending', title: 'Switch sending from SupportSync', effect: 'final', permission: ['exchange_connection.edit', 'plan_files.manage'], description: 'Switches on or off that approved plan files leave through this connection. Switching it on needs a tested connection, the plan’s written approval and the agency’s written authorization.',
  input: z.object({
    connection_id: z.uuid().describe('The connection.'), mode: z.enum(['off', 'ask', 'made'], { error: 'Choose how files are sent.' }).describe('off: staff send files themselves. ask: a person sends each file from here. made: a file leaves as soon as it is made.'),
    plan_approved_on: z.iso.date().nullish().describe('Day of the plan’s written approval of this connection for real files.'), plan_approval_id: z.uuid().nullish().describe('That approval, uploaded as a document.'),
    agency_authorized_on: z.iso.date().nullish().describe('Day the agency authorized SupportSync in writing to send for it.'), agency_authorization_id: z.uuid().nullish().describe('That authorization, uploaded as a document.'),
  }),
  run: async (ctx, i) => {
    const c = await getRecord(ctx, 'exchange_connection', i.connection_id);
    if (i.mode === 'off') { await sysUpdate(ctx, 'exchange_connection', c.id, { send_plan_files: 'off' }); await changed(ctx, c, 'sending_off', 'Sending from SupportSync switched off'); return { mode: 'off' }; }
    const gaps = sendingGaps(c, (await withSecret(ctx.agency.id, [{ id: c.id, secret_name: c.secret_name }])).has(c.id)); if (gaps.length) throw badRequest(`Still missing: ${gaps.join('; ')}.`);
    const v = { plan_approved_on: i.plan_approved_on ?? c.plan_approved_on, plan_approval_id: i.plan_approval_id ?? c.plan_approval_id, agency_authorized_on: i.agency_authorized_on ?? c.agency_authorized_on, agency_authorization_id: i.agency_authorization_id ?? c.agency_authorization_id };
    for (const [key, label] of [['plan_approved_on', 'Date of the plan’s approval'], ['plan_approval_id', 'The plan’s approval'], ['agency_authorized_on', 'Date of your authorization'], ['agency_authorization_id', 'Your authorization']] as const) if (!v[key]) throw fieldError(key, `${label} is required.`);
    for (const key of ['plan_approved_on', 'agency_authorized_on'] as const) if (String(v[key]).slice(0, 10) > todayOf(ctx)) throw fieldError(key, 'This date can’t be in the future.');
    for (const key of ['plan_approval_id', 'agency_authorization_id'] as const) if (i[key]) await getRecord(ctx, 'document', String(v[key]));
    await sysUpdate(ctx, 'exchange_connection', c.id, { ...v, send_plan_files: i.mode, sending_on_by: ctx.user.id, sending_on_at: now().toISOString() });
    await changed(ctx, c, 'sending_on', `Sending from SupportSync switched on: ${i.mode === 'made' ? 'as soon as a file is made' : 'when a person sends it'}. Plan’s approval ${usDay(String(v.plan_approved_on).slice(0, 10))}, agency’s authorization ${usDay(String(v.agency_authorized_on).slice(0, 10))}`); return { mode: i.mode };
  },
});
defineAction({
  name: 'show_plan_connection', title: 'Show a plan connection', effect: 'read', permission: ['exchange_connection.view'], description: 'Shows what a connection still needs before files can be sent from here, and its log.',
  input: z.object({ connection_id: z.uuid().describe('The connection.') }),
  run: async (ctx, i) => {
    const c = await getRecord(ctx, 'exchange_connection', i.connection_id); const signIn = (await withSecret(ctx.agency.id, [{ id: c.id, secret_name: c.secret_name }])).has(c.id); const names = await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[c.secret_set_by, c.sending_on_by].filter(Boolean)]);
    const who = (id: unknown) => names.find((n) => n.id === id)?.name ?? null; const { secret_name, ...rest } = c;
    return { connection: rest, credential: { set: signIn, on_server: Boolean(onServer(secret_name)), at: c.secret_set_at ?? null, by: who(c.secret_set_by) }, sending: { gaps: sendingGaps(c, signIn), by: who(c.sending_on_by), at: c.sending_on_at ?? null }, log: await query(`select id, at, user_name, action, ok, summary from exchange_connection_event where agency_id = $1 and connection_id = $2 order by at desc limit 100`, [ctx.agency.id, c.id]) };
  },
});
