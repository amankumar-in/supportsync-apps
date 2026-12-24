// A person's own Google or Microsoft 365 mailbox, connected by themselves: mail they send to and receive from known
// contacts is written on those records (HubSpot's connected inbox). Mail with a member or a prospective member stays out
// unless the agency turned that on. A whole address domain can be left out, and a single message is taken off a record by
// deleting its entry, which is remembered so that it never comes back. Without the provider's client settings it says so.
import { randomBytes } from 'node:crypto';
import PostalMime from 'postal-mime';
import { z } from 'zod';
import { query, transaction } from '../../db/client.js';
import { inAgency, openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { activityLogged } from '../../platform/routes.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import { decryptSecret, encryptSecret, tokenKeyConfigured } from '../scheduling/crypto.js';
import type { Tokens } from '../scheduling/sync/adapter.js';
import { mailAdapters, type MailAdapter } from './mail-providers.js';

registerSetupItem({ kind: 'mail_logging', label: 'Email logging', permission: 'setup.customize' });
registerDdl(
  `create table if not exists mail_connection (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, provider text not null,
     address text not null, tokens_enc text not null, since timestamptz not null, last_synced_at timestamptz, last_error text, needs_sign_in boolean not null default false, created_at timestamptz not null, unique (agency_id, user_id, address))`,
  // What has been written on a record. The line stays when the entry is deleted, so the message is never written again.
  `create table if not exists mail_logged (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, external_id text not null, activity_id uuid, created_at timestamptz not null, primary key (agency_id, user_id, external_id))`,
  `create table if not exists mail_oauth_state (state text primary key, agency_id uuid not null references agency(id) on delete cascade, user_id text not null, provider text not null, redirect_uri text not null, created_at timestamptz not null)`,
);

const NAMES = { google: 'Google Workspace', microsoft: 'Microsoft 365' } as const;
type Provider = keyof typeof NAMES;
export interface MailLogSettings { members: boolean; excluded_domains: string[] }
export function mailLogSettings(settings: Record<string, unknown> | null | undefined): MailLogSettings {
  const own = (settings?.mail_log ?? {}) as Partial<MailLogSettings>;
  return { members: own.members === true, excluded_domains: Array.isArray(own.excluded_domains) ? own.excluded_domains : [] };
}

export interface MailConnection { id: string; agency_id: string; user_id: string; provider: Provider; address: string; tokens_enc: string; since: string | Date; last_synced_at: string | Date | null; last_error: string | null; needs_sign_in: boolean }

const available = (provider: Provider, adapters: Record<Provider, MailAdapter> = mailAdapters) => adapters[provider].configured() && tokenKeyConfigured();
const assertAvailable = (provider: Provider) => { if (!available(provider)) throw conflict(`${NAMES[provider]} is not connected: SupportSync has no client settings for it yet.`); };

export async function ownMail(ctx: Ctx) {
  const rows = await query<MailConnection>(`select * from mail_connection where agency_id = $1 and user_id = $2 order by address`, [ctx.agency.id, ctx.user.id]);
  return {
    providers: (Object.keys(NAMES) as Provider[]).map((p) => ({ provider: p, name: NAMES[p], available: available(p) })),
    connections: rows.map((r) => ({ id: r.id, provider: r.provider, provider_name: NAMES[r.provider], address: r.address, last_synced_at: r.last_synced_at, needs_sign_in: r.needs_sign_in, last_error: r.last_error })),
  };
}

// ---------- Writing mail on records ----------

interface Target { object: string; id: string }
const domainOf = (address: string) => address.slice(address.lastIndexOf('@') + 1);
const excluded = (address: string, domains: string[]) => domains.some((d) => domainOf(address) === d || domainOf(address).endsWith(`.${d}`));

/** The records a message belongs to. Null: it stays out as a whole. */
export async function targetsOf(agencyId: string, addresses: string[], settings: MailLogSettings): Promise<Target[] | null> {
  if (addresses.some((a) => excluded(a, settings.excluded_domains))) return null;
  // Colleagues are not contacts.
  const staff = new Set((await query<{ email: string }>(`select lower(u.email) as email from staff_account m join "user" u on u.id = m.user_id where m.agency_id = $1 and lower(u.email) = any($2)`, [agencyId, addresses])).map((r) => r.email));
  const outside = addresses.filter((a) => !staff.has(a)); if (!outside.length) return [];
  const of = async (object: string, more = '') => (await query<{ id: string }>(`select id from o_${object} where agency_id = $1 and deleted_at is null and lower(email) = any($2)${more}`, [agencyId, outside])).map((r) => ({ object, id: r.id }));
  // A sensitive lead is closed to questions; it is opened here only to see that the message is about a prospective member.
  const prospective = await openTags('follow-up', async () => of('lead', ` and type = 'member'`));
  const members = await of('member'); const helpers = await of('member_contact');
  if (!settings.members && (prospective.length || members.length || helpers.length)) return null;
  return [...await of('contact'), ...await of('organization'), ...await of('lead', ` and type is distinct from 'member'`), ...members, ...(settings.members ? await of('lead', ` and type = 'member'`) : []),
    ...(helpers.length ? (await query<{ id: string }>(`select distinct member_id as id from o_member_contact where agency_id = $1 and id = any($2::uuid[])`, [agencyId, helpers.map((h) => h.id)])).map((r) => ({ object: 'member', id: r.id })) : [])]
    .filter((t, i, all) => all.findIndex((x) => x.object === t.object && x.id === t.id) === i);
}

async function fresh(connection: MailConnection, adapter: MailAdapter): Promise<Tokens> {
  let tokens = JSON.parse(decryptSecret(connection.tokens_enc)) as Tokens;
  if (tokens.expires_at < now().getTime() + 60_000) {
    tokens = await adapter.refresh(tokens);
    await query(`update mail_connection set tokens_enc = $2 where id = $1`, [connection.id, encryptSecret(connection.agency_id, JSON.stringify(tokens))]);
  }
  return tokens;
}

/** Reads what is new in one mailbox and writes what belongs on a record. */
export async function syncMailbox(connection: MailConnection, settings: MailLogSettings, adapter: MailAdapter = mailAdapters[connection.provider]): Promise<{ logged: number }> {
  const started = now(); const tokens = await fresh(connection, adapter);
  // Read a little further back than last time: mail can arrive at the provider after the moment it carries.
  const last = connection.last_synced_at ? new Date(new Date(connection.last_synced_at).getTime() - 3_600_000) : new Date(connection.since);
  const since = last < new Date(connection.since) ? new Date(connection.since) : last;
  const ids = await adapter.list(tokens, since);
  const known = new Set((await query<{ external_id: string }>(`select external_id from mail_logged where agency_id = $1 and user_id = $2 and external_id = any($3)`, [connection.agency_id, connection.user_id, ids])).map((r) => r.external_id));
  let logged = 0;
  for (const id of ids.filter((x) => !known.has(x))) {
    const mail = await PostalMime.parse(await adapter.raw(tokens, id));
    const from = mail.from?.address?.toLowerCase(); if (!from) continue;
    const to = [...(mail.to ?? []), ...(mail.cc ?? []), ...(mail.bcc ?? [])].flatMap((a) => (a.address ? [a.address.toLowerCase()] : []));
    const others = [...new Set([from, ...to])].filter((a) => a !== connection.address);
    const targets = await targetsOf(connection.agency_id, others, settings); if (!targets?.length) continue;
    const at = mail.date && !Number.isNaN(Date.parse(mail.date)) ? new Date(mail.date) : now();
    const body = (mail.text || (mail.html ?? '').replace(/<style[\s\S]*?<\/style>|<[^>]+>/gi, ' ').replace(/[ \t]+/g, ' ')).trim().slice(0, 20_000);
    const sent = from === connection.address;
    const wrote = await transaction(async (q) => {
      const [claim] = await q<{ external_id: string }>(`insert into mail_logged (agency_id, user_id, external_id, created_at) values ($1,$2,$3,$4) on conflict do nothing returning external_id`, [connection.agency_id, connection.user_id, id, now()]);
      if (!claim) return false;
      const first = targets[0]!;
      const [activity] = await q<{ id: string }>(`insert into activity (agency_id, object, record_id, type, subject, body, meta, occurred_at, user_id, created_at, updated_at) values ($1,$2,$3,'email',$4,$5,$6,$7,$8,$9,$9) returning id`,
        [connection.agency_id, first.object, first.id, (mail.subject ?? '(No subject)').slice(0, 300), body, JSON.stringify({ direction: sent ? 'outbound' : 'inbound', from, to: to.join(', '), mail: { connection_id: connection.id } }), at, connection.user_id, now()]);
      for (const more of targets.slice(1)) await q(`insert into activity_link (activity_id, agency_id, object, record_id) values ($1,$2,$3,$4) on conflict do nothing`, [activity!.id, connection.agency_id, more.object, more.id]);
      await q(`update mail_logged set activity_id = $4 where agency_id = $1 and user_id = $2 and external_id = $3`, [connection.agency_id, connection.user_id, id, activity!.id]);
      return true;
    });
    if (!wrote) continue;
    logged++;
    for (const t of targets) await activityLogged(connection.agency_id, t.object, t.id, 'email', at);
  }
  await query(`update mail_connection set last_synced_at = $2, last_error = null, needs_sign_in = false where id = $1`, [connection.id, started]);
  return { logged };
}

async function failed(connection: MailConnection, error: unknown) {
  const status = (error as { status?: number }).status;
  await query(`update mail_connection set last_error = $2, needs_sign_in = $3 where id = $1`, [connection.id, status === 401 || status === 400 ? 'Sign in again.' : 'The mail provider did not answer. SupportSync tries again.', status === 401 || status === 400]);
}

/** Every connected mailbox, for the background job. */
export async function syncAllMail(adapters: Record<Provider, MailAdapter> = mailAdapters): Promise<number> {
  if (!tokenKeyConfigured()) return 0;
  const connections = await query<MailConnection & { settings: Record<string, unknown> }>(
    `select c.*, a.settings from mail_connection c join agency a on a.id = c.agency_id and a.status = 'active' join membership m on m.agency_id = c.agency_id and m.user_id = c.user_id and m.status = 'active' where not c.needs_sign_in`);
  let done = 0;
  for (const connection of connections) {
    const adapter = adapters[connection.provider];
    if (!adapter.configured()) continue;
    await inAgency(connection.agency_id, async () => { try { done += (await syncMailbox(connection, mailLogSettings(connection.settings), adapter)).logged; } catch (error) { await failed(connection, error); } });
  }
  return done;
}

// ---------- What a person does ----------

async function own(ctx: Ctx, id: string): Promise<MailConnection> {
  const [row] = await query<MailConnection>(`select * from mail_connection where id = $1 and agency_id = $2 and user_id = $3`, [id, ctx.agency.id, ctx.user.id]);
  if (!row) throw notFound('Mailbox');
  return row;
}

export async function startMail(ctx: Ctx, provider: Provider, redirectUri: string) {
  assertAvailable(provider);
  const state = `mail-${randomBytes(24).toString('base64url')}`;
  await query(`delete from mail_oauth_state where agency_id = $1 and created_at < $2`, [ctx.agency.id, new Date(now().getTime() - 3_600_000)]);
  await query(`insert into mail_oauth_state (state, agency_id, user_id, provider, redirect_uri, created_at) values ($1,$2,$3,$4,$5,$6)`, [state, ctx.agency.id, ctx.user.id, provider, redirectUri, now()]);
  return { url: mailAdapters[provider].authUrl(state, redirectUri), state };
}

export async function finishMail(ctx: Ctx, state: string, code: string) {
  const [pending] = await query<{ provider: Provider; redirect_uri: string }>(`delete from mail_oauth_state where state = $1 and agency_id = $2 and user_id = $3 returning provider, redirect_uri`, [state, ctx.agency.id, ctx.user.id]);
  if (!pending) throw badRequest('This connection attempt has expired. Start again.');
  const { tokens, email } = await mailAdapters[pending.provider].exchangeCode(code, pending.redirect_uri);
  if (!email) throw badRequest('The provider did not say which mailbox this is. Start again.');
  // Mail from before the connection is not read.
  const [row] = await query<{ id: string }>(`insert into mail_connection (agency_id, user_id, provider, address, tokens_enc, since, created_at) values ($1,$2,$3,$4,$5,$6,$6)
    on conflict (agency_id, user_id, address) do update set provider = excluded.provider, tokens_enc = excluded.tokens_enc, needs_sign_in = false, last_error = null returning id`,
    [ctx.agency.id, ctx.user.id, pending.provider, email, encryptSecret(ctx.agency.id, JSON.stringify(tokens)), now()]);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: 'mailbox', recordId: row!.id, recordLabel: email, summary: 'Connected a mailbox for email logging' });
  return { id: row!.id, address: email };
}

defineAction({
  name: 'list_own_mail_logging', title: 'List your connected mailboxes', effect: 'read', permission: [], description: 'Your own mailboxes connected for email logging, and which providers can be connected.',
  input: z.object({}), run: async (ctx) => ownMail(ctx),
});
defineAction({
  name: 'start_mail_logging', title: 'Connect your mailbox', effect: 'change', permission: [], description: 'Starts connecting your own Google or Microsoft 365 mailbox, so that mail with known contacts is logged on their records. Returns the address of the provider’s sign-in page.',
  input: z.object({ provider: z.enum(['google', 'microsoft']).describe('google for Gmail or Google Workspace, microsoft for Microsoft 365.'), redirect_uri: z.url().max(300).describe('The page the provider sends you back to.') }),
  run: async (ctx, i) => startMail(ctx, i.provider, i.redirect_uri),
});
defineAction({
  name: 'finish_mail_logging', title: 'Finish connecting your mailbox', effect: 'change', permission: [], description: 'Finishes the connection when the provider sends you back.',
  input: z.object({ state: z.string().max(100).describe('From the provider’s answer.'), code: z.string().max(2000).describe('From the provider’s answer.') }),
  run: async (ctx, i) => finishMail(ctx, i.state, i.code),
});
defineAction({
  name: 'sync_mail_logging', title: 'Read new email now', effect: 'change', permission: [], description: 'Reads the new mail of your connected mailbox now and logs what belongs on a record.',
  input: z.object({ id: z.uuid().describe('Your connection.') }),
  run: async (ctx, i) => {
    const connection = await own(ctx, i.id); assertAvailable(connection.provider);
    try { return await syncMailbox(connection, mailLogSettings(ctx.agency.settings)); } catch (error) { await failed(connection, error); throw conflict('The mail provider did not answer. Try again, or sign in again.'); }
  },
});
defineAction({
  name: 'disconnect_mail_logging', title: 'Disconnect your mailbox', effect: 'final', permission: [], description: 'Stops logging from a mailbox and deletes the stored access. What is already on records stays.',
  input: z.object({ id: z.uuid().describe('Your connection.') }),
  run: async (ctx, i) => {
    const connection = await own(ctx, i.id);
    await query(`delete from mail_connection where id = $1 and agency_id = $2`, [connection.id, ctx.agency.id]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'delete', object: 'mailbox', recordId: connection.id, recordLabel: connection.address, summary: 'Disconnected a mailbox from email logging' });
    return { ok: true };
  },
});

const DOMAIN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
defineAction({
  name: 'get_mail_logging_rules', title: 'See the email logging rules', effect: 'read', permission: ['setup.customize'], description: 'Whether mail with members and prospective members is logged, and the address domains that are left out.',
  input: z.object({}), run: async (ctx) => mailLogSettings(ctx.agency.settings),
});
defineAction({
  name: 'set_mail_logging_rules', title: 'Set the email logging rules', effect: 'final', permission: ['setup.customize'], description: 'Turns logging of mail with members and prospective members on or off, and sets the address domains that are never logged.',
  input: z.object({ members: z.boolean().describe('Log mail to and from members, prospective members and their families.'), excluded_domains: z.array(z.string().max(200)).max(200).describe('Address domains such as example.org. Mail with any of them is not logged.') }),
  run: async (ctx, i) => {
    if (!ctx.can('setup.customize')) throw forbidden();
    const domains = [...new Set(i.excluded_domains.map((d) => d.trim().toLowerCase().replace(/^.*@/, '')).filter(Boolean))];
    const wrong = domains.find((d) => !DOMAIN.test(d)); if (wrong) throw fieldError('excluded_domains', `${wrong} is not an address domain. Write it like example.org.`);
    const before = mailLogSettings(ctx.agency.settings); const after = { members: i.members, excluded_domains: domains };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{mail_log}', $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify(after)]);
    invalidateAgencySetup(ctx.agency.id);
    await recordSetupChange(ctx, { kind: 'mail_logging', item: 'rules', label: 'Email logging', before: { ...before }, after: { ...after } });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'agency', recordId: ctx.agency.id, recordLabel: 'Email logging', summary: 'Changed the email logging rules' });
    return after;
  },
});
