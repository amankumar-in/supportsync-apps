// API keys: made by an administrator, approved by the privacy officer when they reach records about members, shown once, kept only as a hash, renewed without an outage and
// ended at once. A key acts as itself, never as a person. Precedents: Stripe's restricted keys and rolling, GitHub's fine-grained tokens with an owner's approval.
import { BlockList, isIP } from 'node:net';
import { createHash, randomBytes } from 'node:crypto';
import { query, transaction } from '../../db/client.js';
import { across, enterAgency } from '../../db/scope.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { conflict, fieldError, forbidden, HttpError, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { getRecord } from '../../platform/engine.js';
import { closeTask, createTask, notify } from '../clinical/common.js';
import { officerFor } from '../compliance/settings.js';
import { heldPermissions, isCompanyAgency } from '../platform-console/holdings.js';
import { switchedOff } from '../platform-console/switches.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { baaState } from '../workflow/destinations.js';
import { systemCtx } from '../workflow/store.js';
import { forgetListeners } from './events.js';
import { aboutMembers, cleanScopes, offered, permissionsOf, reachesFurther, type Scopes } from './catalog.js';

export type KeyState = 'waiting' | 'active' | 'declined' | 'ended';
export interface KeyRow {
  id: string; agency_id: string; name: string; purpose: string; kind: 'key' | 'explorer'; organization_id: string | null; contact: string | null; scopes: Scopes; asked: Scopes | null; networks: string[]; expires_on: string | null; state: KeyState;
  created_by: string; created_by_name: string; created_at: Date; decided_by: string | null; decided_by_name: string | null; decided_at: Date | null; decline_reason: string | null; ended_at: Date | null; ended_by_name: string | null; end_reason: string | null; last_used_at: Date | null; last_ip: string | null; warned_on: string | null;
}
const COLUMNS = `id, agency_id, name, purpose, kind, organization_id, contact, scopes, asked, networks, expires_on::text as expires_on, state, created_by, created_by_name, created_at, decided_by, decided_by_name, decided_at, decline_reason, ended_at, ended_by_name, end_reason, last_used_at, last_ip, warned_on::text as warned_on`;
export const hashOf = (secret: string): string => createHash('sha256').update(`api:${secret}`).digest('hex');
/** The start says what it is, so that a scanner for leaked secrets finds it; the last four tell two keys apart on the page. */
const fresh = (agency: AgencyRow): { secret: string; shown: string } => { const secret = `ssk_${isFictionalOnly(agency) ? 'test' : 'live'}_${randomBytes(32).toString('base64url')}`; return { secret, shown: `${secret.slice(0, 9)}…${secret.slice(-4)}` }; };
const noted = (ctx: Ctx, key: Pick<KeyRow, 'id' | 'name'>, action: string, summary: string, reason?: string | null) => { forgetListeners(ctx.agency.id); return audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object: 'api_key', recordId: key.id, recordLabel: key.name, summary, reason: reason ?? undefined, ip: ctx.ip, userAgent: ctx.userAgent }); };

export async function keyOf(ctx: Ctx, id: string): Promise<KeyRow> { const [k] = await query<KeyRow>(`select ${COLUMNS} from api_key where agency_id = $1 and id = $2 and kind = 'key'`, [ctx.agency.id, id]); if (!k) throw notFound('API key'); return k; }
export const keysOf = (agencyId: string) => query<KeyRow & { organization: string | null; secrets: Array<{ shown: string; created_at: string; ends_at: string | null; last_used_at: string | null }> }>(
  `select ${COLUMNS.split(', ').map((c) => `k.${c}`).join(', ')}, (select o.name from o_organization o where o.agency_id = k.agency_id and o.id = k.organization_id) as organization,
     (select coalesce(jsonb_agg(jsonb_build_object('shown', s.shown, 'created_at', s.created_at, 'ends_at', s.ends_at, 'last_used_at', s.last_used_at) order by s.created_at desc), '[]') from api_secret s where s.key_id = k.id and (s.ends_at is null or s.ends_at > $2)) as secrets
   from api_key k where k.agency_id = $1 and k.kind = 'key' order by k.created_at desc`, [agencyId, now()]);

export interface KeyInput { name: string; purpose: string; organization_id?: string | null; contact?: string | null; scopes: Scopes; networks?: string[]; expires_on?: string | null }
function networksOf(list: string[] | undefined): string[] {
  const out = [...new Set((list ?? []).map((n) => n.trim()).filter(Boolean))];
  for (const n of out) { const [ip, bits, more] = n.split('/'); const v = isIP(ip ?? ''); if (!v || more !== undefined || (bits !== undefined && !(/^\d{1,3}$/.test(bits) && Number(bits) <= (v === 4 ? 32 : 128)))) throw fieldError('networks', `“${n}” is not an IP address or range, such as 203.0.113.7 or 203.0.113.0/24.`); }
  return out;
}
async function checked(ctx: Ctx, i: KeyInput): Promise<KeyInput & { networks: string[] }> {
  const name = i.name.trim(); const purpose = i.purpose.trim(); if (!name) throw fieldError('name', 'Name is required.'); if (!purpose) throw fieldError('purpose', 'What it is for is required.');
  const scopes = cleanScopes(i.scopes, await offered(ctx.agency)); if (!Object.keys(scopes.records).length) throw fieldError('scopes', 'Choose at least one record type.');
  if (i.expires_on && i.expires_on < dayIn(ctx.agency.timezone, now())) throw fieldError('expires_on', 'Expires: choose a day that is not over.');
  if (i.organization_id) await getRecord(ctx, 'organization', i.organization_id); await assertAgreement(ctx.agency, i.organization_id ?? null, scopes, 'organization_id');
  return { ...i, name, purpose, scopes, contact: i.contact?.trim() || null, networks: networksOf(i.networks) };
}
/** Another organization's system reads about members only while a business associate agreement with it is in effect. */
async function assertAgreement(agency: AgencyRow, organizationId: string | null, scopes: Scopes, field: string): Promise<void> {
  if (organizationId && aboutMembers(scopes) && !(await baaState(agency.id, organizationId, dayIn(agency.timezone, now()))).current) throw fieldError(field, 'Organization: no business associate agreement with this organization is in effect. Add it on the organization first, or leave out records about members.');
}
const sourceKey = (id: string) => `api_key:${id}:decide`;
async function askOfficer(ctx: Ctx, key: KeyRow): Promise<void> {
  const system = await systemCtx(ctx.agency.id); const officer = await officerFor(ctx.agency.id, [ctx.user.id]); if (!officer) return;
  await createTask(system, { subject: `Approve or decline the API key “${key.name}”`, assignee_id: officer, due_date: null, source: 'API key', source_key: sourceKey(key.id) }); await notify(system, officer, `${ctx.user.name} asks for an API key`, `“${key.name}” would reach records about members. Open it to approve or decline.`, `/admin/api?key=${key.id}`);
}

export async function createKey(ctx: Ctx, input: KeyInput): Promise<{ key: KeyRow; secret: string }> {
  const i = await checked(ctx, input); const wait = aboutMembers(i.scopes); const s = fresh(ctx.agency);
  if ((await query(`select 1 from api_key where agency_id = $1 and kind = 'key' and state in ('waiting', 'active') and lower(name) = lower($2)`, [ctx.agency.id, i.name])).length) throw fieldError('name', 'Another key has this name.');
  const key = await transaction(async (q) => {
    const [k] = await q<KeyRow>(`insert into api_key (agency_id, name, purpose, organization_id, contact, scopes, networks, expires_on, state, created_by, created_by_name, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning ${COLUMNS}`,
      [ctx.agency.id, i.name, i.purpose, i.organization_id ?? null, i.contact ?? null, JSON.stringify(i.scopes), i.networks, i.expires_on ?? null, wait ? 'waiting' : 'active', ctx.user.id, ctx.user.name, now()]);
    await q(`insert into api_secret (agency_id, key_id, hash, shown, created_at) values ($1,$2,$3,$4,$5)`, [ctx.agency.id, k!.id, hashOf(s.secret), s.shown, now()]); return k!;
  });
  await noted(ctx, key, 'create', wait ? 'Made an API key, which waits for approval' : 'Made an API key'); if (wait) await askOfficer(ctx, key); return { key, secret: s.secret };
}
export async function changeKey(ctx: Ctx, id: string, input: KeyInput): Promise<KeyRow> {
  const k = await keyOf(ctx, id); if (!['waiting', 'active'].includes(k.state)) throw conflict('This key has ended. Make a new one.'); const i = await checked(ctx, input);
  const more = k.state === 'active' && (reachesFurther(k.scopes, i.scopes) || (aboutMembers(i.scopes) && (i.organization_id ?? null) !== k.organization_id));
  if (more && (i.organization_id ?? null) !== k.organization_id) throw fieldError('organization_id', 'Make a new key for another organization. This one is approved for the organization it has.');
  const [n] = await query<KeyRow>(`update api_key set name = $3, purpose = $4, organization_id = $5, contact = $6, scopes = $7, asked = $8, networks = $9, expires_on = $10, state = $11, warned_on = null where agency_id = $1 and id = $2 returning ${COLUMNS}`,
    [ctx.agency.id, id, i.name, i.purpose, i.organization_id ?? null, i.contact ?? null, JSON.stringify(more ? k.scopes : i.scopes), more ? JSON.stringify(i.scopes) : null, i.networks, i.expires_on ?? null, k.state === 'waiting' && !aboutMembers(i.scopes) ? 'active' : k.state]);
  if (n!.state === 'active' && k.state === 'waiting') await closeTask(await systemCtx(ctx.agency.id), sourceKey(id));
  await noted(ctx, n!, 'update', more ? 'Asked for more access for an API key' : 'Changed an API key'); if (more) await askOfficer(ctx, n!); return n!;
}
export const mayDecide = (ctx: Ctx, k: KeyRow): boolean => ctx.can('privacy.grant_sensitive') && k.created_by !== ctx.user.id;
export async function decideKey(ctx: Ctx, id: string, approve: boolean, reason: string | null): Promise<KeyRow> {
  const k = await keyOf(ctx, id); if (k.state !== 'waiting' && !k.asked) throw conflict('This key is not waiting for a decision.'); if (k.created_by === ctx.user.id) throw forbidden('Another person must approve a key that you made.'); if (!ctx.can('privacy.grant_sensitive')) throw forbidden();
  if (!approve && !reason?.trim()) throw fieldError('reason', 'Reason is required.'); if (approve) await assertAgreement(ctx.agency, k.organization_id, k.asked ?? k.scopes, 'approve');
  // Asking for more and being declined leaves the key as it was.
  const [n] = await query<KeyRow>(`update api_key set state = $3, scopes = $4, asked = null, decided_by = $5, decided_by_name = $6, decided_at = $7, decline_reason = $8 where agency_id = $1 and id = $2 returning ${COLUMNS}`,
    [ctx.agency.id, id, approve || k.state === 'active' ? 'active' : 'declined', JSON.stringify(approve ? k.asked ?? k.scopes : k.scopes), ctx.user.id, ctx.user.name, now(), approve ? null : reason]);
  await noted(ctx, n!, approve ? 'approve' : 'decline', approve ? 'Approved an API key' : 'Declined an API key', reason); await closeTask(await systemCtx(ctx.agency.id), sourceKey(id));
  await notify(ctx, k.created_by, approve ? `The API key “${k.name}” was approved` : `The API key “${k.name}” was declined`, approve ? 'It works from now on.' : reason!, `/admin/api?key=${id}`); return n!;
}
/** A new secret beside the old one, which goes on working for the chosen time, so that the other system can change over without an outage. */
export async function renewKey(ctx: Ctx, id: string, hours: number): Promise<{ key: KeyRow; secret: string }> {
  const k = await keyOf(ctx, id); if (!['waiting', 'active'].includes(k.state)) throw conflict('This key has ended. Make a new one.'); const s = fresh(ctx.agency); const at = now(); const ends = new Date(at.getTime() + hours * 3_600_000);
  await transaction(async (q) => { await q(`update api_secret set ends_at = $2 where key_id = $1 and (ends_at is null or ends_at > $2)`, [id, ends]); await q(`insert into api_secret (agency_id, key_id, hash, shown, created_at) values ($1,$2,$3,$4,$5)`, [ctx.agency.id, id, hashOf(s.secret), s.shown, at]); });
  await noted(ctx, k, 'update', hours ? `Renewed the secret of an API key; the old one works for ${hours} more hours` : 'Renewed the secret of an API key; the old one stopped at once'); return { key: k, secret: s.secret };
}
export async function endKey(ctx: Ctx, id: string, reason: string): Promise<KeyRow> {
  const k = await keyOf(ctx, id); if (k.state === 'ended') return k;
  const [n] = await query<KeyRow>(`update api_key set state = 'ended', asked = null, ended_at = $3, ended_by_name = $4, end_reason = $5 where agency_id = $1 and id = $2 returning ${COLUMNS}`, [ctx.agency.id, id, now(), ctx.user.name, reason]); await query(`delete from api_secret where key_id = $1`, [id]);
  await query(`update api_job set state = 'stopped', body = null, finished_at = $2, problem = 'The key was ended.' where key_id = $1 and state in ('queued', 'running')`, [id, now()]); await noted(ctx, n!, 'revoke', 'Ended an API key', reason); await closeTask(await systemCtx(ctx.agency.id), sourceKey(id)); return n!;
}
/** The key of the explorer: only at an agency whose records are all made up, for an hour. */
export async function explorerKey(ctx: Ctx): Promise<{ secret: string; ends_at: Date }> {
  if (!isFictionalOnly(ctx.agency)) throw conflict('Requests are tried only at an agency with made-up records.'); const all = await offered(ctx.agency); const s = fresh(ctx.agency); const ends = new Date(now().getTime() + 3_600_000);
  const scopes: Scopes = { records: Object.fromEntries([...all].map(([k, o]) => [k, o.write ? 'write' : 'read'])), load: true, extract: true, amounts: true };
  const [old] = await query<{ id: string }>(`select id from api_key where agency_id = $1 and kind = 'explorer' and created_by = $2`, [ctx.agency.id, ctx.user.id]);
  const [k] = old ? await query<{ id: string }>(`update api_key set scopes = $2 where id = $1 returning id`, [old.id, JSON.stringify(scopes)]) : await query<{ id: string }>(`insert into api_key (agency_id, name, purpose, kind, scopes, state, created_by, created_by_name, created_at) values ($1,$2,'Trying requests in the explorer','explorer',$3,'active',$4,$5,$6) returning id`, [ctx.agency.id, `Explorer, ${ctx.user.name}`, JSON.stringify(scopes), ctx.user.id, ctx.user.name, now()]);
  await query(`delete from api_secret where key_id = $1`, [k!.id]); await query(`insert into api_secret (agency_id, key_id, hash, shown, created_at, ends_at) values ($1,$2,$3,$4,$5,$6)`, [ctx.agency.id, k!.id, hashOf(s.secret), s.shown, now(), ends]);
  return { secret: s.secret, ends_at: ends };
}

// ---------- A call with a key ----------
export interface Caller { key: KeyRow; ctx: Ctx; agency: AgencyRow }
const refuse = (status: number, code: string, message: string) => new HttpError(status, code, message);
export function insideNetworks(ip: string, networks: string[]): boolean {
  if (!networks.length) return true; const plain = ip.replace(/^::ffff:/i, ''); const v = isIP(plain); if (!v) return false; const list = new BlockList();
  for (const n of networks) { const [at, bits] = n.split('/'); const type = isIP(at!) === 6 ? 'ipv6' : 'ipv4'; if (bits === undefined) list.addAddress(at!, type); else list.addSubnet(at!, Number(bits), type); } return list.check(plain, v === 6 ? 'ipv6' : 'ipv4');
}
/** What a key may do now, as somebody at work in the agency. It sees every member, no restricted record, and only the record types it was given. */
export async function ctxOfKey(agency: AgencyRow, key: Pick<KeyRow, 'id' | 'name' | 'scopes'>, ip = '', userAgent = ''): Promise<Ctx> {
  const { permissions, withheld } = heldPermissions(agency, permissionsOf(key.scopes), (await switchedOff('read_only', agency.id))?.message); const name = `${key.name} (API)`;
  return { user: { id: `api:${key.id}`, name, email: '' }, agency, membership: { id: '', role_id: '', team_id: null, title: null, credentials: null, preferences: {} }, role: { id: '', key: 'api', name: 'API key', record_access: 'all' }, permissions, withheld, can: (p) => permissions.has(p), ip, userAgent, api: { keyId: key.id } };
}
export async function callerFor(authorization: string | undefined, ip: string, userAgent: string): Promise<Caller> {
  const secret = /^Bearer\s+(ssk_[\w-]{20,200})$/.exec(authorization ?? '')?.[1]; const none = () => refuse(401, 'unauthenticated', 'Send a valid API key in the Authorization header: Bearer ssk_…'); if (!secret) throw none();
  const [found] = await across('connected-app', () => query<{ secret_id: string; ends_at: Date | null; key: KeyRow; agency: AgencyRow }>(`select s.id as secret_id, s.ends_at, row_to_json(k) as key, row_to_json(a) as agency from api_secret s join api_key k on k.id = s.key_id join agency a on a.id = k.agency_id where s.hash = $1`, [hashOf(secret)]));
  if (!found || (found.ends_at && new Date(found.ends_at) <= now())) throw none(); const { key, agency } = found; enterAgency(agency.id, undefined, { role: 'API key', session: null });
  // Our own sales has no way in for other systems.
  if (isCompanyAgency(agency)) throw none();
  if (agency.status === 'closed' || agency.status === 'suspended') throw refuse(403, 'agency_closed', 'This agency’s access is not active.');
  if (key.state === 'waiting') throw refuse(403, 'key_waiting', 'This key waits for approval at the agency.'); if (key.state !== 'active') throw none();
  if (key.expires_on && String(key.expires_on).slice(0, 10) < dayIn(agency.timezone, now())) throw refuse(401, 'key_expired', 'This key has expired. The agency can give it a later date or make a new one.');
  if (key.kind === 'explorer' && !isFictionalOnly(agency)) throw none(); if (!insideNetworks(ip, key.networks)) throw refuse(403, 'network_not_allowed', 'This key cannot be used from this address.');
  if (key.organization_id && aboutMembers(key.scopes) && !(await baaState(agency.id, key.organization_id, dayIn(agency.timezone, now()))).current) throw refuse(403, 'agreement_ended', 'The business associate agreement with the organization of this key is not in effect.');
  // The last use is kept to the minute, so that a busy key does not write at every call.
  const at = now(); if (!key.last_used_at || at.getTime() - new Date(key.last_used_at).getTime() > 60_000 || key.last_ip !== ip) { await query(`update api_key set last_used_at = $2, last_ip = $3 where id = $1`, [key.id, at, ip]); await query(`update api_secret set last_used_at = $2 where id = $1`, [found.secret_id, at]); }
  return { key, agency, ctx: await ctxOfKey(agency, key, ip, userAgent) };
}
