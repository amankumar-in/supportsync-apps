// Secure file transfer (SFTP) with a plan. The address and user name are saved on the connection
// record. The password or private key is never saved in the database: the record holds only the
// NAME of a server setting (an environment variable starting EXCHANGE_SFTP_), and the value is read
// from the server's environment at the moment of connecting.
import { beforeLeaving } from '../platform-console/outside.js';
import { registerDdl } from '../../platform/ddl.js';
import { createHash } from 'node:crypto';
import path from 'node:path';
import SftpClient from 'ssh2-sftp-client';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, HttpError } from '../../lib/errors.js';
import { getRecord, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';

export interface RemoteFile { name: string; size: number; modifiedAt: number }
/** The few things this module needs from an SFTP session. Tests replace it with a fake. */
export interface Transfer {
  list(folder: string): Promise<RemoteFile[]>;
  get(remotePath: string): Promise<Buffer>;
  put(data: Buffer, remotePath: string): Promise<void>;
  exists(remotePath: string): Promise<boolean>;
  close(): Promise<void>;
}
export interface ConnectionSettings { host: string; port: number; username: string; auth: 'password' | 'key'; secret: string; hostFingerprint?: string | null }
type Connector = (settings: ConnectionSettings) => Promise<Transfer>;

const normalizeFingerprint = (text: string) => text.trim().replace(/^SHA256:/i, '').replace(/=+$/, '').replace(/:/g, '');

const realConnector: Connector = async (settings) => {
  const client = new SftpClient();
  const expected = settings.hostFingerprint ? normalizeFingerprint(settings.hostFingerprint) : null;
  const options: Parameters<SftpClient["connect"]>[0] = { host: settings.host, port: settings.port, username: settings.username, readyTimeout: 15_000 };
  if (settings.auth === 'key') options.privateKey = settings.secret.includes('BEGIN') ? settings.secret : Buffer.from(settings.secret, 'base64').toString('utf8');
  else options.password = settings.secret;
  if (expected) {
    options.hostVerifier = (key: Buffer) => {
      const base64 = createHash('sha256').update(key).digest('base64').replace(/=+$/, '');
      const hex = createHash('sha256').update(key).digest('hex');
      return base64 === expected || hex === expected.toLowerCase();
    };
  }
  await client.connect(options);
  return {
    list: async (folder) => (await client.list(folder)).filter((f) => f.type === '-').map((f) => ({ name: f.name, size: f.size, modifiedAt: f.modifyTime })),
    get: async (remotePath) => (await client.get(remotePath)) as Buffer,
    put: async (data, remotePath) => { await client.put(data, remotePath); },
    exists: async (remotePath) => Boolean(await client.exists(remotePath)),
    close: async () => { await client.end(); },
  };
};
let connector: Connector = realConnector;
/** For tests: replace the real SFTP client. Pass null to restore it. */
export const setSftpConnector = (next: Connector | null) => { connector = next ?? realConnector; };

const remoteJoin = (folder: string | null | undefined, name: string) => path.posix.join(folder?.trim() || '.', name);

/** Whether the server holds the secret a connection names. Never returns the value. */
export const secretIsSet = (name: unknown): boolean => typeof name === 'string' && /^EXCHANGE_SFTP_[A-Z0-9_]+$/.test(name) && Boolean(process.env[name]);

function settingsOf(record: RecordRow): ConnectionSettings {
  const name = String(record.secret_name ?? '');
  if (!secretIsSet(name)) throw badRequest(`The server setting ${name || '(not named)'} is not set, so this connection cannot sign in. Ask SupportSync staff to add it on the server.`);
  return { host: String(record.host), port: Number(record.port ?? 22), username: String(record.username), auth: record.auth === 'key' ? 'key' : 'password', secret: process.env[name]!, hostFingerprint: (record.host_fingerprint as string | null) ?? null };
}

/** Plain words for the usual ways an SFTP connection fails. Never includes the secret. */
function explain(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/authentication|All configured authentication methods failed/i.test(text)) return 'The server refused the user name, password or key.';
  if (/ENOTFOUND|EAI_AGAIN|getaddrinfo/i.test(text)) return 'The server address could not be found.';
  if (/ECONNREFUSED/i.test(text)) return 'The server refused the connection on that port.';
  if (/timed? ?out|ETIMEDOUT/i.test(text)) return 'The server did not answer in time.';
  if (/host.*verif|Host denied/i.test(text)) return 'The server’s fingerprint does not match the one on record. Do not send anything until the plan confirms the new fingerprint.';
  if (/No such file|ENOENT/i.test(text)) return 'The folder does not exist on the server.';
  if (/Permission denied|EACCES/i.test(text)) return 'The server did not allow access to the folder.';
  return 'The connection failed.';
}

/** The connection a payer uses for a kind of file: the one that lists it, else the payer's only connection when that lists nothing. Never the oldest of several: a file would go to the wrong place. */
export async function connectionFor(ctx: Ctx, payerId: string, transaction: string): Promise<RecordRow | null> {
  const rows = await query<{ id: string; transactions: unknown }>(`select id, transactions from o_exchange_connection where agency_id = $1 and payer_id = $2 and deleted_at is null and coalesce(status, 'active') = 'active' order by created_at`, [ctx.agency.id, payerId]);
  const listed = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? v.replace(/[{}"]/g, '').split(',').filter(Boolean) : []);
  const row = rows.find((x) => listed(x.transactions).includes(transaction)) ?? (rows.length === 1 && !listed(rows[0]!.transactions).length ? rows[0] : undefined);
  return row ? getRecord(ctx, 'exchange_connection', row.id, { system: true }) : null;
}

async function withTransfer<T>(record: RecordRow, run: (t: Transfer) => Promise<T>): Promise<T> {
  await beforeLeaving(String(record.agency_id), 'plan_files');
  const settings = settingsOf(record);
  let transfer: Transfer;
  try { transfer = await connector(settings); } catch (error) { throw badRequest(explain(error)); }
  try { return await run(transfer); } catch (error) {
    if (error instanceof HttpError) throw error;
    throw badRequest(explain(error));
  } finally { await transfer.close().catch(() => undefined); }
}

/** Signs in and lists both folders. The result is saved on the connection so the screen can show it. */
export async function testConnection(ctx: Ctx, id: string): Promise<{ ok: boolean; message: string; inboundFiles: number | null }> {
  const record = await getRecord(ctx, 'exchange_connection', id, { system: true });
  let outcome: { ok: boolean; message: string; inboundFiles: number | null };
  try {
    outcome = await withTransfer(record, async (t) => {
      const inbound = record.inbound_folder ? await t.list(String(record.inbound_folder)) : null;
      if (record.outbound_folder) await t.list(String(record.outbound_folder));
      return { ok: true, message: `Connected. ${inbound ? `${inbound.length} file${inbound.length === 1 ? '' : 's'} in the plan’s folder.` : 'No inbound folder is set.'}`, inboundFiles: inbound?.length ?? null };
    });
  } catch (error) {
    outcome = { ok: false, message: error instanceof Error ? error.message : 'The connection failed.', inboundFiles: null };
  }
  await updateRecord(ctx, 'exchange_connection', id, { last_tested_at: now().toISOString(), last_test_ok: outcome.ok, last_test_message: outcome.message.slice(0, 250) }, { system: true });
  return outcome;
}

registerDdl(`create table if not exists exchange_claim (agency_id uuid not null, key text not null, at timestamptz not null, primary key (agency_id, key))`);
/** One run takes a file at a time: a second run, or a slow one still working, gets nothing. An abandoned claim can be taken again after half an hour. */
export async function claim(agencyId: string, key: string, minutes = 30): Promise<boolean> {
  const at = now(); return (await query(`insert into exchange_claim (agency_id, key, at) values ($1, $2, $3) on conflict (agency_id, key) do update set at = excluded.at where exchange_claim.at < $3::timestamptz - make_interval(mins => $4) returning 1`, [agencyId, key, at, minutes])).length > 0;
}
export const release = (agencyId: string, key: string) => query(`delete from exchange_claim where agency_id = $1 and key = $2`, [agencyId, key]);
export const pullKey = (connectionId: string, remotePath: string) => `pull:${connectionId}:${remotePath}`;

/** Lists and downloads the files in the plan's folder that have not been fetched before (by name, size and date). */
export async function pullFiles(ctx: Ctx, connection: RecordRow, options: { nameContains?: string | null; /** Leaves every other file in the folder for the part of the product that reads it. */ only?: (data: Buffer) => boolean; /** Judged by the name before anything is downloaded. What it refuses stays in the folder and is named in `left`. */ accept?: (name: string) => boolean; left?: string[] } = {}): Promise<Array<{ name: string; remotePath: string; data: Buffer }>> {
  const folder = String(connection.inbound_folder ?? '').trim();
  if (!folder) throw badRequest('This connection has no folder to collect files from. Add the folder the plan puts files in.');
  const already = new Set((await query<{ remote_path: string }>(
    `select remote_path from o_exchange_file where agency_id = $1 and payer_id = $2 and direction = 'inbound' and remote_path is not null
     union select reference from edi_transfer where agency_id = $1 and connection_id = $3 and direction = 'in' and ok and reference is not null`, [ctx.agency.id, connection.payer_id, connection.id])).map((r) => r.remote_path));
  const files = await withTransfer(connection, async (t) => {
    const out: Array<{ name: string; remotePath: string; data: Buffer }> = [];
    for (const f of (await t.list(folder)).sort((a, b) => a.modifiedAt - b.modifiedAt)) {
      if (!/\.(csv|xlsx|txt|x12|edi|dat|835|999|277|834|278|271)$/i.test(f.name)) continue;
      if (options.only && /\.(csv|xlsx)$/i.test(f.name)) continue;
      if (options.nameContains && !f.name.toLowerCase().includes(options.nameContains.toLowerCase())) continue;
      const remotePath = `${remoteJoin(folder, f.name)}#${f.size}-${f.modifiedAt}`;
      if (options.accept && !options.accept(f.name)) { if (!already.has(remotePath) && /\.(csv|xlsx|txt)$/i.test(f.name)) options.left?.push(f.name); continue; }
      if (already.has(remotePath) || !(await claim(ctx.agency.id, pullKey(connection.id, remotePath)))) continue;
      try { const data = await t.get(remoteJoin(folder, f.name)); if (options.only && !options.only(data)) { await release(ctx.agency.id, pullKey(connection.id, remotePath)); continue; } out.push({ name: f.name, remotePath, data }); } catch (error) { await release(ctx.agency.id, pullKey(connection.id, remotePath)); throw error; }
      if (out.length >= 25) break;
    }
    return out;
  });
  await updateRecord(ctx, 'exchange_connection', connection.id, { last_pull_at: now().toISOString() }, { system: true });
  return files;
}

/** Puts a file in the plan's folder. A file of the same name already there is never overwritten. */
export async function pushFile(connection: RecordRow, fileName: string, data: Buffer): Promise<string> {
  const folder = String(connection.outbound_folder ?? '').trim();
  if (!folder) throw badRequest('This connection has no folder to send files to. Add the folder the plan gave you for your files.');
  const remotePath = remoteJoin(folder, fileName);
  return withTransfer(connection, async (t) => {
    if (await t.exists(remotePath)) throw conflict(`A file named ${fileName} is already in the plan’s folder. It was not overwritten.`);
    await t.put(data, remotePath);
    return remotePath;
  });
}
