// Working without a connection: which devices may keep something, and the halves of the keys the server holds. The data on a device is encrypted with a key of its own; that key is locked by two halves,
// one that never leaves the device and one from here, given only to the signed-in person whose device it is. Taking a device away deletes our half, so what is left on it can never be read again.
// Precedent: Salesforce Briefcase and Notion offline pages (chosen by the person, erased when the device is removed).
import { isTrainee } from '../../platform/staff-roles.js';
import { createHash, randomBytes } from 'node:crypto';
import { z } from 'zod';
import { factOf } from '../../auth/devices.js';
import { passwordProblem } from '../../auth/passwords.js';
import { query, queryAs } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { fieldError, forbidden, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(`create table if not exists offline_device (
    id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, name text not null, token_hash text not null unique,
    secret bytea, created_at timestamptz not null, last_seen_at timestamptz not null, removed_at timestamptz, removed_by text, removed_why text)`,
  `alter table offline_device add column if not exists staff_device_id uuid`,
  `create index if not exists offline_device_user on offline_device (agency_id, user_id)`,
  `create table if not exists offline_pack (
    id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, device_id uuid not null references offline_device(id) on delete cascade, user_id text not null,
    event_id uuid not null, occurrence text, member_id uuid, made_at timestamptz not null, expires_at timestamptz not null, ended_at timestamptz)`,
  `create index if not exists offline_pack_device on offline_pack (device_id) where ended_at is null`);

export interface Device { id: string; user_id: string; name: string; secret: Buffer | null; removed_at: Date | null }
export const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

/** A trainee's device keeps nothing (WORK-135), whatever a role was given; everybody else needs the permission, which no role has by itself (NFR-171). */
export const mayKeep = (ctx: Ctx): boolean => ctx.can('offline.use') && !isTrainee(ctx);
export function assertMayKeep(ctx: Ctx): void { if (!mayKeep(ctx)) throw forbidden(isTrainee(ctx) ? 'A trainee’s device keeps no member information.' : 'Your role cannot work offline. An administrator can allow it under Roles.'); }

/** The device this request names, when it is this person's and still allowed. */
export async function myDevice(ctx: Ctx, id: string, token: string): Promise<Device> {
  const [d] = await query<Device>(`select id, user_id, name, secret, removed_at from offline_device where agency_id = $1 and id = $2 and user_id = $3 and token_hash = $4`, [ctx.agency.id, id, ctx.user.id, hashOf(token)]);
  if (!d || d.removed_at || !d.secret) throw notFound('This device'); await query(`update offline_device set last_seen_at = $2 where id = $1`, [d.id, now()]); return d;
}

export const deviceInput = { device_id: z.uuid().describe('The device, as it was registered.'), device_token: z.string().min(20).max(200).describe('The token this device got when it was registered.') };

defineAction({
  name: 'register_offline_device', title: 'Allow offline work on this device', effect: 'change', permission: ['offline.use'], description: 'Registers the browser the person is using as a device that may keep encrypted work while there is no connection.',
  input: z.object({ name: z.string().trim().min(1).max(120).describe('What the device is called in the list, for example Chrome on Android.') }),
  run: async (ctx, i) => {
    assertMayKeep(ctx); const token = randomBytes(32).toString('base64url'); const secret = randomBytes(32); const at = now();
    const [d] = await query<{ id: string }>(`insert into offline_device (agency_id, user_id, name, token_hash, secret, created_at, last_seen_at, staff_device_id) values ($1,$2,$3,$4,$5,$6,$6,$7) returning id`, [ctx.agency.id, ctx.user.id, i.name, hashOf(token), secret, at, ctx.sessionId ? (await factOf(ctx.sessionId)).device_id : null]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: 'offline_device', recordId: d!.id, recordLabel: i.name, summary: `Allowed offline work on a device: ${i.name}`, ip: ctx.ip });
    return { device_id: d!.id, device_token: token, server_half: secret.toString('base64') };
  },
});

defineAction({
  name: 'check_offline_password', title: 'Check a password for offline work', effect: 'read', permission: ['offline.use'], description: 'Whether a password may open the work kept on a device. It is only checked here; the device keeps no copy of it, and neither do we.',
  input: z.object({ password: z.string().max(200).describe('The password the person chose for this device.') }),
  run: async (ctx, i) => { assertMayKeep(ctx); const problem = await passwordProblem(i.password, { userId: ctx.user.id }); if (problem) throw fieldError('password', problem); return { ok: true }; },
});

defineAction({
  name: 'unlock_offline_device', title: 'Open the offline store of this device', effect: 'change', permission: [], description: 'Gives the signed-in person the server’s half of the key of their own device. A device that was removed gets nothing and erases what it keeps.',
  input: z.object(deviceInput),
  run: async (ctx, i) => {
    const [d] = await query<Device>(`select id, user_id, name, secret, removed_at from offline_device where agency_id = $1 and id = $2 and user_id = $3 and token_hash = $4`, [ctx.agency.id, i.device_id, ctx.user.id, hashOf(i.device_token)]);
    if (!d || d.removed_at || !d.secret) return { erase: true as const };
    await query(`update offline_device set last_seen_at = $2 where id = $1`, [d.id, now()]);
    // A person whose role lost the right still sends what waits; the device keeps nothing new.
    const visits = (await query<{ id: string }>(`select id from offline_pack where device_id = $1 and ended_at is null and expires_at > $2`, [d.id, now()])).map((p) => p.id);
    return { erase: false as const, server_half: d.secret.toString('base64'), may_keep: mayKeep(ctx), /** Any other visit on the device is erased. */ visits: mayKeep(ctx) ? visits : [] };
  },
});

/** Takes devices away. Our half of the key goes at once, so nothing on them can be read again; what they hold is erased when they next reach us. */
export async function removeDevices(agencyId: string, userId: string, by: { id: string | null; name: string; ip?: string | null }, why: string, only?: string): Promise<number> {
  const at = now(); const rows = await query<{ id: string; name: string }>(`update offline_device set secret = null, removed_at = $3, removed_by = $4, removed_why = $5 where agency_id = $1 and user_id = $2 and removed_at is null and ($6::uuid is null or id = $6) returning id, name`, [agencyId, userId, at, by.id, why, only ?? null]);
  if (rows.length) await query(`update offline_pack set ended_at = $2 where device_id = any($1::uuid[]) and ended_at is null`, [rows.map((r) => r.id), at]);
  for (const r of rows) await audit({ agencyId, userId: by.id, userName: by.name, action: 'delete', object: 'offline_device', recordId: r.id, recordLabel: r.name, summary: `Removed a device from offline work: ${r.name}. ${why}`, ip: by.ip ?? null });
  return rows.length;
}

defineAction({
  name: 'list_offline_devices', title: 'List devices with offline work', effect: 'read', permission: [], description: 'The devices of the person, or of another staff member for an administrator, that may keep work offline: name, last use, visits kept and items held.',
  input: z.object({ user_id: z.string().max(80).optional().describe('Another staff member. Only for people who manage staff accounts.') }),
  run: async (ctx, i) => {
    const who = i.user_id ?? ctx.user.id; if (who !== ctx.user.id && !ctx.can('setup.users')) throw forbidden();
    return { items: await query(`select d.id, d.name, d.created_at, d.last_seen_at, d.removed_at, (select count(*)::int from offline_pack p where p.device_id = d.id and p.ended_at is null and p.expires_at > $3) as visits
      from offline_device d where d.agency_id = $1 and d.user_id = $2 and (d.removed_at is null or d.removed_at > $3::timestamptz - interval '30 days') order by d.removed_at nulls first, d.last_seen_at desc`, [ctx.agency.id, who, now()]) };
  },
});

defineAction({
  name: 'remove_offline_device', title: 'Remove a device from offline work', effect: 'final', permission: [], description: 'Ends offline work on a device. What it keeps can no longer be read, also what was not sent yet, and it is erased when the device next has a connection.',
  input: z.object({ id: z.uuid().describe('The device.') }),
  run: async (ctx, i) => {
    const [d] = await query<{ user_id: string }>(`select user_id from offline_device where agency_id = $1 and id = $2`, [ctx.agency.id, i.id]); if (!d) throw notFound('Device'); if (d.user_id !== ctx.user.id && !ctx.can('setup.users')) throw notFound('Device');
    return { removed: await removeDevices(ctx.agency.id, d.user_id, { ...ctx.user, ip: ctx.ip }, d.user_id === ctx.user.id ? 'Removed by the person.' : 'Removed by an administrator.', i.id) };
  },
});

/** Asked by a device without a sign-in, each time it reaches us: whether it must erase what it keeps. It answers yes for a token nobody knows, and says nothing else. */
export async function mustErase(id: string, token: string): Promise<boolean> {
  const [d] = await queryAs<{ ok: boolean }>('public', `select (d.removed_at is null and d.secret is not null and exists (select 1 from membership m where m.agency_id = d.agency_id and m.user_id = d.user_id and m.status = 'active')) as ok from offline_device d where d.id = $1 and d.token_hash = $2`, [id, hashOf(token)]);
  return !d?.ok;
}
