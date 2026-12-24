// An agency's own domain: the address its emails are sent from, and the address of its member website. Precedent: the sender domains of Postmark and the custom domains of Shopify
// (add the domain, copy the records, check them, turn it on; checked again every day).
// A domain counts only while its records are right. Two wrong checks in a row put the agency back on SupportSync's address by itself, and right records bring its own back.
import { randomBytes } from 'node:crypto';
import { query, queryAs } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { conflict, forbidden, logFailure, notFound } from '../../lib/errors.js';
import { ownAddresses, setOwnAddresses } from '../../lib/own-addresses.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { recordSetupChange } from '../../platform/setup-history.js';
import { notifyUsers } from '../scheduling/notify.js';
import { findCname, findTxt, type Found } from './dns.js';
import { messagingSettings } from './settings.js';

registerDdl(
  `create table if not exists agency_domain (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, kind text not null check (kind in ('email', 'website')), domain text not null, mailbox text, token text not null,
     records jsonb not null default '{}', ready_at timestamptz, ready_by text, reached_at timestamptz, checks jsonb not null default '[]', checked_at timestamptz, misses int not null default 0, is_on boolean not null default false, healthy boolean not null default false, created_by text not null, created_at timestamptz not null, updated_at timestamptz not null, unique (agency_id, kind))`,
  // Two agencies may prepare the same domain; only one can use it.
  `create unique index if not exists agency_domain_used on agency_domain (kind, domain) where is_on`,
);

export type DomainKind = 'email' | 'website';
/** What an Operator enters from the email provider, or from the web server. */
export interface DomainRecords { dkimHost?: string | null; dkimValue?: string | null; bounceHost?: string | null; bounceTarget?: string | null; spfInclude?: string | null; webTarget?: string | null }
export type CheckState = 'ok' | 'missing' | 'wrong' | 'unknown';
export interface DomainCheck { key: string; label: string; type: 'TXT' | 'CNAME'; host: string; value: string; state: CheckState; found: string | null; /** Advice: the domain works without it. */ optional?: true }
export interface OwnDomain {
  id: string; agency_id: string; kind: DomainKind; domain: string; mailbox: string | null; token: string; records: DomainRecords; ready_at: string | null; ready_by: string | null; reached_at: string | null;
  checks: DomainCheck[]; checked_at: string | null; misses: number; is_on: boolean; healthy: boolean;
}
const COLUMNS = 'id, agency_id, kind, domain, mailbox, token, records, ready_at, ready_by, reached_at, checks, checked_at, misses, is_on, healthy';
export const agencyDomains = (agencyId: string) => query<OwnDomain>(`select ${COLUMNS} from agency_domain where agency_id = $1 order by kind`, [agencyId]);

const tidy = (host: string) => host.trim().toLowerCase().replace(/\.$/, '');
const lastTwo = (host: string) => host.split('.').slice(-2).join('.');
const NAME = /^(?=.{4,190}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
const MAILBOX_SERVICES = new Set(['gmail.com', 'googlemail.com', 'outlook.com', 'hotmail.com', 'live.com', 'yahoo.com', 'icloud.com', 'me.com', 'aol.com', 'proton.me', 'protonmail.com', 'zoho.com']);
/** The domain as typed, or as copied from a browser: "https://www.example.org/" is "www.example.org". */
export function readDomain(kind: DomainKind, typed: string): string {
  const domain = tidy(typed.trim().replace(/^https?:\/\//i, '').replace(/[/?#].*$/, '').replace(/^.*@/, ''));
  if (!NAME.test(domain)) throw fieldError('domain', kind === 'email' ? 'Enter a domain, such as example.org.' : 'Enter an address, such as members.example.org.');
  const ours = [...env.WEB_ORIGINS, env.BETTER_AUTH_URL].map((a) => new URL(a).hostname); const mail = env.MAIL_FROM?.split('@').at(-1)?.replace(/[>\s]/g, '').toLowerCase(); if (mail) ours.push(mail);
  if (ours.some((o) => o.includes('.') && lastTwo(o) === lastTwo(domain))) throw fieldError('domain', 'This domain belongs to SupportSync. Enter your agency’s own.');
  if (MAILBOX_SERVICES.has(domain)) throw fieldError('domain', 'Email providers’ domains can’t be used. Enter your agency’s own.');
  if (kind === 'website' && domain.split('.').length < 3) throw fieldError('domain', 'Add a name in front of the domain, such as members.example.org.');
  return domain;
}

const proofValue = (d: Pick<OwnDomain, 'token'>) => `supportsync-verification=${d.token}`;
type Wanted = Omit<DomainCheck, 'state' | 'found'> & { is: (found: string) => boolean; /** Records of this kind, of which there may be only one. */ one?: (found: string) => boolean };
const squeezed = (v: string) => v.replace(/[\s"]/g, '');
const keyOf = (v: string) => /(?:^|;)p=([^;]+)/.exec(squeezed(v))?.[1] ?? null;
/** The records the domain needs. Those from the provider are in it once an Operator entered them. */
export function wantedRecords(d: Pick<OwnDomain, 'kind' | 'domain' | 'token' | 'records'>): Wanted[] {
  const r = d.records; const out: Wanted[] = [{ key: 'owner', label: 'Ownership', type: 'TXT', host: `_supportsync.${d.domain}`, value: proofValue(d), is: (f) => squeezed(f) === proofValue(d) }];
  if (d.kind === 'website') { if (r.webTarget) out.push({ key: 'address', label: 'Website address', type: 'CNAME', host: d.domain, value: r.webTarget, is: (f) => tidy(f) === tidy(r.webTarget!) }); return out; }
  if (r.dkimHost && r.dkimValue) out.push({ key: 'dkim', label: 'Signature (DKIM)', type: 'TXT', host: r.dkimHost, value: r.dkimValue, is: (f) => keyOf(f) !== null && keyOf(f) === keyOf(r.dkimValue!) });
  if (r.bounceHost && r.bounceTarget) out.push({ key: 'bounce', label: 'Undelivered email', type: 'CNAME', host: r.bounceHost, value: r.bounceTarget, is: (f) => tidy(f) === tidy(r.bounceTarget!) });
  const spf = (f: string) => /^"?v=spf1(\s|$)/i.test(f.trim());
  if (r.spfInclude) out.push({ key: 'spf', label: 'Allowed senders (SPF)', type: 'TXT', host: d.domain, value: `v=spf1 include:${r.spfInclude} ~all`, one: spf, is: (f) => spf(f) && f.toLowerCase().split(/\s+/).includes(`include:${r.spfInclude!.toLowerCase()}`) });
  out.push({ key: 'dmarc', label: 'Protection from misuse (DMARC)', type: 'TXT', host: `_dmarc.${d.domain}`, value: 'v=DMARC1; p=none', optional: true, is: (f) => /^"?v=DMARC1\s*;/i.test(f.trim()) });
  return out;
}
/** Whether everything that somebody else has to do is done: our part at the provider, and for a website that it answers under the address. */
export const isPrepared = (d: Pick<OwnDomain, 'kind' | 'records' | 'ready_at'>): boolean => Boolean(d.ready_at) && (d.kind === 'email' ? Boolean(d.records.dkimHost && d.records.dkimValue && d.records.bounceHost && d.records.bounceTarget) : Boolean(d.records.webTarget));

export async function lookUp(d: OwnDomain): Promise<DomainCheck[]> {
  return Promise.all(wantedRecords(d).map(async ({ is, one, ...w }) => {
    const before = d.checks.find((c) => c.key === w.key && c.host === w.host && c.value === w.value);
    let found: Found; try { found = w.type === 'TXT' ? await findTxt(w.host) : await findCname(w.host); } catch { return { ...w, state: before?.state ?? 'unknown', found: before?.found ?? null }; } // the name server did not answer: nothing is known, so nothing changes
    const same = one ? found.filter(one) : found; const right = same.filter(is);
    if (right.length && (!one || same.length === 1)) return { ...w, state: 'ok' as const, found: right[0]! };
    // A name can hold other TXT records; only one that means the same is a wrong one.
    const near = one ? same : w.type === 'CNAME' ? found : found.filter((f) => /supportsync-verification|v=dkim1|p=|v=dmarc1/i.test(f));
    return { ...w, state: near.length ? 'wrong' as const : 'missing' as const, found: near.length ? near.join(' | ').slice(0, 600) : null };
  }));
}
const passed = (d: OwnDomain, checks: DomainCheck[]) => isPrepared(d) && (d.kind === 'email' || Boolean(d.reached_at)) && checks.every((c) => c.optional || c.state === 'ok');

/** Looks at the records now. `byHand`: somebody is watching, so one wrong answer already counts. */
async function recheck(d: OwnDomain, byHand: boolean): Promise<OwnDomain> {
  const checks = await lookUp(d); const good = passed(d, checks); const misses = good ? 0 : d.misses + 1; const healthy = good || (d.healthy && !byHand && misses < 2);
  const [row] = await query<OwnDomain>(`update agency_domain set checks = $3, checked_at = $4, misses = $5, healthy = $6 where agency_id = $1 and id = $2 and records = $7::jsonb and domain = $8 returning ${COLUMNS}`, [d.agency_id, d.id, JSON.stringify(checks), now(), misses, healthy, JSON.stringify(d.records), d.domain]);
  if (!row) return (await agencyDomains(d.agency_id)).find((x) => x.id === d.id) ?? d; // changed meanwhile: the next check looks at the new values
  if (d.is_on && d.healthy !== row.healthy) {
    await refreshOwnAddresses(); const what = d.kind === 'email' ? 'Emails' : 'Links to the member website';
    await audit({ agencyId: d.agency_id, action: 'setup', summary: row.healthy ? `${what} use ${d.domain} again` : `The records of ${d.domain} are wrong. ${what} use the SupportSync address` });
    const people = await query<{ user_id: string }>(`select m.user_id from membership m where m.agency_id = $1 and m.status = 'active' and 'setup.agency' = any(held_permissions(m.agency_id, m.user_id))`, [d.agency_id]);
    if (!row.healthy) await notifyUsers(d.agency_id, people.map((p) => p.user_id), { kind: 'action', title: `${d.domain} needs attention`, body: `${what} use the SupportSync address until its DNS records are correct.`, link: '/setup/messaging?tab=domain' });
  }
  return row;
}
/** Every day, and an hour after a check that failed. */
export async function recheckDomains(): Promise<void> {
  const due = await query<OwnDomain>(`select ${COLUMNS} from agency_domain where is_on and (checked_at is null or checked_at < $1 or (misses > 0 and checked_at < $2))`, [new Date(now().getTime() - 22 * 3_600_000), new Date(now().getTime() - 55 * 60_000)]);
  for (const d of due) await inAgency(d.agency_id, async () => { await recheck(d, false); });
  await refreshOwnAddresses();
}

// ----- What the rest of the product asks -----
/** An agency that sends under a neutral name must not be given away by its address. */
const named = (agency: Pick<AgencyRow, 'name' | 'phone' | 'settings' | 'slug'>) => messagingSettings(agency as AgencyRow).displayName === agency.name.trim();
/** The address an agency's emails are sent from, or null for the SupportSync address. */
export async function ownSender(agency: AgencyRow): Promise<string | null> {
  if (!named(agency)) return null;
  const [d] = await query<{ domain: string; mailbox: string }>(`select domain, mailbox from agency_domain where agency_id = $1 and kind = 'email' and is_on and healthy`, [agency.id]); return d ? `${d.mailbox}@${d.domain}` : null;
}
/** Reads which own website addresses are in use. A failed question keeps the ones known. */
export async function refreshOwnAddresses(): Promise<void> {
  const rows = await queryAs<{ domain: string } & AgencyRow>('public', `select d.domain, a.id, a.slug, a.name, a.phone, a.settings from agency_domain d join agency a on a.id = d.agency_id where d.kind = 'website' and d.is_on and d.healthy and a.status <> 'closed'`);
  setOwnAddresses(rows.map((r) => ({ host: r.domain, slug: r.slug, links: named(r) })));
}
let read = 0; let reading: Promise<void> | null = null;
/** Asked before each request, and read again at most once a minute, because another server or a timer may have changed it. */
export async function freshOwnAddresses(): Promise<void> {
  if (Date.now() - read < 60_000) return; const first = read === 0;
  reading ??= refreshOwnAddresses().then(() => { read = Date.now(); }).catch((e: unknown) => { read = Date.now() - 50_000; logFailure('The own addresses could not be read')(e); }).finally(() => { reading = null; });
  if (first) await reading; // later requests use the known ones meanwhile
}
/** The member website was asked for under this address, which proves that the address leads here. */
export async function noteReached(host: string): Promise<{ slug: string | null }> {
  await queryAs('public', `update agency_domain set reached_at = $2 where kind = 'website' and domain = $1 and ready_at is not null and reached_at is null`, [host, now()]);
  return { slug: ownAddresses.at(host)?.slug ?? null };
}

// ----- What people do -----
const mayManage = (ctx: Ctx) => { if (!ctx.can('setup.integrations') && !ctx.can('setup.agency')) throw forbidden('Your role cannot change domains.'); };
const known = (d: OwnDomain) => ({ domain: d.domain, mailbox: d.mailbox, is_on: d.is_on });
const mine = async (ctx: Ctx, kind: DomainKind) => { const d = (await agencyDomains(ctx.agency.id)).find((x) => x.kind === kind); if (!d) throw notFound('Domain'); return d; };
const NAMES = { email: 'Email domain', website: 'Member website address' } as const;
const said = async (ctx: Ctx, kind: DomainKind, before: OwnDomain | null, after: OwnDomain | null, summary: string) => {
  await recordSetupChange(ctx, { kind: 'messaging', item: `domain:${kind}`, label: NAMES[kind], before: before && known(before), after: after && known(after) });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary, ip: ctx.ip });
};
/** What the setup screen shows. The records from the provider stay "waiting" until an Operator entered them. */
export function present(d: OwnDomain, agency: AgencyRow) {
  const checks = wantedRecords(d).map(({ is: _is, one: _one, ...w }) => d.checks.find((c) => c.key === w.key && c.host === w.host && c.value === w.value) ?? { ...w, state: null, found: null });
  return { kind: d.kind, domain: d.domain, mailbox: d.mailbox, checks, checked_at: d.checked_at, prepared: isPrepared(d), reached: Boolean(d.reached_at), can_turn_on: passed(d, d.checks) && d.checks.length > 0, is_on: d.is_on, healthy: d.healthy, neutral_name: !named(agency) };
}
export async function saveDomain(ctx: Ctx, input: { kind: DomainKind; domain: string; mailbox?: string | null }): Promise<OwnDomain> {
  mayManage(ctx); const domain = readDomain(input.kind, input.domain); const mailbox = input.kind === 'email' ? (input.mailbox ?? '').trim().toLowerCase() : null;
  if (mailbox !== null && !/^[a-z0-9](?:[a-z0-9._-]{0,60}[a-z0-9])?$/.test(mailbox)) throw fieldError('mailbox', 'Use letters, numbers, dots or hyphens, such as notices.');
  const before = (await agencyDomains(ctx.agency.id)).find((d) => d.kind === input.kind) ?? null; const at = now();
  // Another domain starts from nothing: its records, its proof and what an Operator set up belong to the old one.
  const [row] = before && before.domain === domain
    ? await query<OwnDomain>(`update agency_domain set mailbox = $3, updated_at = $4 where agency_id = $1 and id = $2 returning ${COLUMNS}`, [ctx.agency.id, before.id, mailbox, at])
    : await query<OwnDomain>(`insert into agency_domain (agency_id, kind, domain, mailbox, token, created_by, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$7)
        on conflict (agency_id, kind) do update set domain = excluded.domain, mailbox = excluded.mailbox, token = excluded.token, records = '{}', ready_at = null, ready_by = null, reached_at = null, checks = '[]', checked_at = null, misses = 0, is_on = false, healthy = false, created_by = excluded.created_by, updated_at = excluded.updated_at returning ${COLUMNS}`, [ctx.agency.id, input.kind, domain, mailbox, randomBytes(18).toString('hex'), ctx.user.id, at]);
  if (before?.is_on) await refreshOwnAddresses();
  await said(ctx, input.kind, before, row!, before ? `Changed the ${NAMES[input.kind].toLowerCase()} to ${domain}` : `Added the ${NAMES[input.kind].toLowerCase()} ${domain}`); return row!;
}
export async function checkDomain(ctx: Ctx, kind: DomainKind): Promise<OwnDomain> { mayManage(ctx); return recheck(await mine(ctx, kind), true); }
export async function turnDomain(ctx: Ctx, kind: DomainKind, on: boolean): Promise<OwnDomain> {
  mayManage(ctx); let d = await mine(ctx, kind); if (d.is_on === on) return d;
  if (on) { d = await recheck(d, true); if (!d.healthy) throw conflict(isPrepared(d) ? 'Some DNS records are missing or wrong. Correct them, and then try again.' : 'SupportSync has not finished setting up this domain.'); }
  const [row] = await query<OwnDomain>(`update agency_domain set is_on = $3, updated_at = $4 where agency_id = $1 and id = $2 returning ${COLUMNS}`, [ctx.agency.id, d.id, on, now()])
    .catch((e: { code?: string }) => { if (e.code === '23505') throw conflict('Another agency already uses this domain. Contact SupportSync if it is yours.'); throw e; });
  await refreshOwnAddresses(); await said(ctx, kind, d, row!, on ? `Turned on ${d.domain} for ${kind === 'email' ? 'emails' : 'the member website'}` : `Turned off ${d.domain}`); return row!;
}
export async function removeDomain(ctx: Ctx, kind: DomainKind): Promise<{ ok: true }> {
  mayManage(ctx); const d = await mine(ctx, kind); await query(`delete from agency_domain where agency_id = $1 and id = $2`, [ctx.agency.id, d.id]); await refreshOwnAddresses(); await said(ctx, kind, d, null, `Removed the ${NAMES[kind].toLowerCase()} ${d.domain}`); return { ok: true };
}

// ----- SupportSync's part, in the console -----
const HOST = /^(?:[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/;
export async function prepareDomain(agencyId: string, id: string, input: DomainRecords & { ready: boolean }, by: string): Promise<{ before: OwnDomain; after: OwnDomain }> {
  const before = (await agencyDomains(agencyId)).find((d) => d.id === id); if (!before) throw notFound('Domain'); const { ready, ...typed } = input;
  const host = (key: keyof DomainRecords) => { const v = typed[key]?.trim(); if (!v) return null; const h = tidy(v); if (!HOST.test(h)) throw fieldError(key, 'Enter a full name, such as mail.example.org.'); return h; };
  // A provider often shows only the start of a host, such as "bounce". A record outside the domain would prove nothing about it.
  const within = (key: keyof DomainRecords) => { const v = typed[key]?.trim(); if (!v) return null; const h = tidy(v); const full = h.endsWith(`.${before.domain}`) ? h : `${h}.${before.domain}`; if (!HOST.test(full)) throw fieldError(key, 'Enter a name inside the domain.'); return full; };
  const records: DomainRecords = before.kind === 'website' ? { webTarget: host('webTarget') } : { dkimHost: within('dkimHost'), dkimValue: typed.dkimValue?.replace(/["\r\n]/g, '').trim() || null, bounceHost: within('bounceHost'), bounceTarget: host('bounceTarget'), spfInclude: host('spfInclude') };
  if (records.dkimValue && !keyOf(records.dkimValue)) throw fieldError('dkimValue', 'The DKIM value must contain its key (p=).');
  if (records.dkimHost && !records.dkimHost.includes('._domainkey.')) throw fieldError('dkimHost', 'The DKIM host must contain ._domainkey.');
  const at = now(); if (ready && !isPrepared({ kind: before.kind, records, ready_at: at.toISOString() })) throw fieldError(before.kind === 'website' ? 'webTarget' : 'dkimValue', 'Enter all records first.');
  const [row] = await query<OwnDomain>(`update agency_domain set records = $3, ready_at = $4, ready_by = $5, updated_at = $6 where agency_id = $1 and id = $2 returning ${COLUMNS}`, [agencyId, id, JSON.stringify(records), ready ? (before.ready_at ?? at) : null, ready ? by : null, at]);
  return { before, after: await recheck(row!, true) };
}
