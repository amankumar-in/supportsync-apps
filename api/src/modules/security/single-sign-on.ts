// Admin, Security, Single sign-on: the agency connects its own identity providers, shows that its email domains are its own, tests the sign-in, turns it on, and may require it of all
// staff. The sign-in itself is auth/sso.ts. Precedent: "SSO with third-party IdP" of Google Workspace and the single sign-on page of Slack: settings, test, then on, and named people who
// can still get in when the provider is down.
import { randomBytes } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import { z } from 'zod';
import { acsOf, callbackOf, certificateEnds, checkIssuer, entityOf, fetchMetadata, issuerProblem, readMetadata, SsoProblem, startPageOf, type OidcConfig, type SamlConfig } from '../../auth/sso-protocols.js';
import { forgetSessionLimits, policyOf } from '../../auth/policy.js';
import { query, queryAs } from '../../db/client.js';
import { addDays, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx } from '../../lib/context.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { sealText } from '../../lib/seal.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { recordSetupChange, registerSetupItem } from '../../platform/setup-history.js';
import { notifyMany } from '../messaging/notify.js';

registerDdl(`create table if not exists sso_told (agency_id uuid not null references agency(id) on delete cascade, key text not null, at timestamptz not null, primary key (agency_id, key))`);

registerSetupItem({ kind: 'sign_on', label: 'Single sign-on', permission: 'setup.customize' });

interface Tested { at: string; by: string; ok: boolean; problem: string | null; email: string | null; name: string | null; mfa: boolean | null; fresh: boolean | null; person: string | null }
interface Row { id: string; name: string; kind: 'oidc' | 'saml'; preset: 'microsoft' | 'google' | 'okta' | 'other'; config: OidcConfig | SamlConfig; secret: string | null; secret_ends_on: string | null; status: 'draft' | 'on' | 'off'; tested: Tested | null; updated_at: Date }
interface Domain { id: string; provider_id: string; domain: string; token: string; verified_at: Date | null; checked_at: Date | null }
export const dns = { txt: resolveTxt };
const PRESETS = { microsoft: 'Microsoft Entra ID', google: 'Google Workspace', okta: 'Okta', other: 'Another provider' } as const;
const RECORD = '_supportsync-sign-in';

const rowsOf = (ctx: Ctx) => query<Row>(`select id, name, kind, preset, config, secret, secret_ends_on::text, status, tested, updated_at from sso_provider where agency_id = $1 and deleted_at is null order by created_at`, [ctx.agency.id]);
const domainsOf = (ctx: Ctx) => query<Domain>(`select id, provider_id, domain, token, verified_at, checked_at from sso_domain where agency_id = $1 order by domain`, [ctx.agency.id]);
async function rowOf(ctx: Ctx, id: string): Promise<Row> { const r = (await rowsOf(ctx)).find((x) => x.id === id); if (!r) throw notFound('Identity provider'); return r; }
/** The last day of what the provider signs or we show it: the latest certificate, or the client secret. */
const endsOn = (ctx: { agency: { timezone: string } }, r: Row): string | null => { if (r.kind === 'oidc') return r.secret_ends_on; const ends = (r.config as SamlConfig).certificates.map(certificateEnds).filter((d): d is Date => Boolean(d)).sort((a, b) => b.getTime() - a.getTime())[0]; return ends ? dayIn(ctx.agency.timezone, ends) : null; };
/** Everything of a provider that the history keeps. */
const state = (r: Row) => ({ name: r.name, kind: r.kind, preset: r.preset, status: r.status, ...(r.kind === 'oidc' ? { issuer: (r.config as OidcConfig).issuer, client_id: (r.config as OidcConfig).client_id, secret: r.secret, secret_ends_on: r.secret_ends_on } : { entity_id: (r.config as SamlConfig).entity_id, sign_in_url: (r.config as SamlConfig).sign_in_url, metadata_url: (r.config as SamlConfig).metadata_url ?? null, email_attribute: (r.config as SamlConfig).email_attribute ?? null, certificates_until: (r.config as SamlConfig).certificates.map((c) => certificateEnds(c)?.toISOString().slice(0, 10)) }) });
const record = (ctx: Ctx, before: Row | null, after: Row | null) => recordSetupChange(ctx, { kind: 'sign_on', item: (after ?? before)!.id, label: `Single sign-on: ${(after ?? before)!.name}`, before: before ? state(before) : null, after: after ? state(after) : null });
const said = (e: unknown, path: string): never => { if (e instanceof SsoProblem) throw fieldError(path, e.message); throw e; };

/** Administrators who could be named to get in without the provider: they manage users and have a passkey. */
const localChoices = (ctx: Ctx) => queryAs<{ id: string; name: string; passkeys: number }>('sign-in', `select u.id, u.name, (select count(*)::int from passkey k where k.user_id = u.id) as passkeys from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' and 'setup.users' = any(held_permissions(m.agency_id, m.user_id)) order by u.name`, [ctx.agency.id]);

export async function signOn(ctx: Ctx) {
  const [rows, domains, admins] = [await rowsOf(ctx), await domainsOf(ctx), await localChoices(ctx)]; const policy = policyOf(ctx.agency); const today = dayIn(ctx.agency.timezone, now());
  const links = new Map((await query<{ provider_id: string; n: number }>(`select l.provider_id, count(*)::int as n from sso_link l join membership m on m.agency_id = l.agency_id and m.user_id = l.user_id and m.status = 'active' where l.agency_id = $1 group by 1`, [ctx.agency.id])).map((l) => [l.provider_id, l.n]));
  const [staff] = await query<{ n: number }>(`select count(*)::int as n from membership where agency_id = $1 and status = 'active'`, [ctx.agency.id]);
  return {
    required: policy.ssoRequired, local_admins: policy.ssoLocalAdmins, admins, staff: staff!.n, can_edit: ctx.can('setup.customize'),
    providers: rows.map((r) => { const mine = domains.filter((d) => d.provider_id === r.id); const ends = endsOn(ctx, r); return {
      id: r.id, name: r.name, kind: r.kind, preset: r.preset, preset_name: PRESETS[r.preset], status: r.status, tested: r.tested, people: links.get(r.id) ?? 0, ends_on: ends, ends_soon: Boolean(ends && ends <= addDays(today, 30)), ended: Boolean(ends && ends < today), missing: missing(r, mine),
      settings: r.kind === 'oidc' ? { ...(r.config as OidcConfig), has_secret: Boolean(r.secret), secret_ends_on: r.secret_ends_on } : { entity_id: (r.config as SamlConfig).entity_id, sign_in_url: (r.config as SamlConfig).sign_in_url, metadata_url: (r.config as SamlConfig).metadata_url ?? null, email_attribute: (r.config as SamlConfig).email_attribute ?? null },
      ours: r.kind === 'oidc' ? { redirect: callbackOf(r.id), start: startPageOf(r.id) } : { acs: acsOf(r.id), entity: entityOf(r.id), metadata: entityOf(r.id), start: startPageOf(r.id) },
      domains: mine.map((d) => ({ id: d.id, domain: d.domain, verified: Boolean(d.verified_at), checked_at: d.checked_at, record: { type: 'TXT', name: `${RECORD}.${d.domain}`, value: `supportsync=${d.token}` } })) }; }),
  };
}
/** What stands between a provider and being turned on, in the order it is done. */
const missing = (r: Row, domains: Domain[]): string[] => [...(domains.some((d) => d.verified_at) ? [] : ['Verify an email domain']), ...(r.tested?.ok ? (r.tested.person ? [] : ['Test it with an account whose email is on your staff list']) : ['Test the sign-in'])];

defineAction({ name: 'show_single_sign_on', title: 'Show single sign-on', effect: 'read', permission: ['setup.customize', 'setup.users'], description: 'Shows the identity providers staff can sign in with, their state, email domains, the last test, and whether single sign-on is required.', input: z.object({}), run: async (ctx) => signOn(ctx) });

defineAction({
  name: 'prepare_identity_provider', title: 'Addresses for a new identity provider', effect: 'read', permission: ['setup.customize'], description: 'Gives the ID and our addresses for an identity provider that is about to be added. The provider asks for these addresses before it gives its own settings.', input: z.object({}),
  run: async () => { const id = crypto.randomUUID(); return { id, ours: { redirect: callbackOf(id), acs: acsOf(id), entity: entityOf(id), start: startPageOf(id) } }; },
});
defineAction({
  name: 'save_identity_provider', title: 'Save identity provider', effect: 'final', permission: ['setup.customize'], description: 'Adds an identity provider for the sign-in of staff, or changes its settings. A new one is turned on only after its domain is verified and it was tested.',
  input: z.object({
    id: z.uuid().nullish().describe('The provider to change, or the ID from prepare_identity_provider for a new one'), name: z.string().trim().min(1, 'Name is required.').max(60).describe('What staff see on the sign-in page, such as “Harbor Microsoft account”'), preset: z.enum(['microsoft', 'google', 'okta', 'other']).describe('Which product it is'), kind: z.enum(['oidc', 'saml']).describe('OpenID Connect or SAML 2.0'),
    issuer: z.string().trim().max(500).nullish().describe('OpenID Connect: the issuer address'), client_id: z.string().trim().max(300).nullish().describe('OpenID Connect: the client ID'), secret: z.string().max(1000).nullish().describe('OpenID Connect: the client secret. Empty keeps the one on file'), secret_ends_on: z.iso.date().nullish().describe('The last day of the client secret'),
    metadata_url: z.string().trim().max(1000).nullish().describe('SAML: the address of the provider’s metadata'), metadata: z.string().max(2_000_000).nullish().describe('SAML: the metadata itself, as XML'), email_attribute: z.string().trim().max(300).nullish().describe('SAML: the attribute that holds the email, when it is not one of the usual ones'),
  }),
  run: async (ctx, i) => {
    const before = (await rowsOf(ctx)).find((r) => r.id === i.id) ?? null; if (before && before.kind !== i.kind) throw fieldError('kind', 'Add a new provider to change the method.');
    const id = i.id ?? crypto.randomUUID(); let config: OidcConfig | SamlConfig; let secret = before?.secret ?? null;
    if (i.kind === 'oidc') {
      if (!i.issuer) throw fieldError('issuer', 'Issuer is required.'); if (!i.client_id) throw fieldError('client_id', 'Client ID is required.'); if (!i.secret && !secret) throw fieldError('secret', 'Client secret is required.');
      const was = before?.config as OidcConfig | undefined; const wrong = issuerProblem(i.issuer) ?? (was?.issuer === i.issuer ? null : await checkIssuer(i.issuer)); if (wrong) throw fieldError('issuer', wrong);
      config = { issuer: i.issuer, client_id: i.client_id }; if (i.secret) secret = sealText('sso-secret', id, i.secret.trim());
    } else {
      const was = before?.config as SamlConfig | undefined; let read = was ? { entity_id: was.entity_id, sign_in_url: was.sign_in_url, certificates: was.certificates } : null;
      if (i.metadata) { try { read = readMetadata(i.metadata); } catch (e) { said(e, 'metadata'); } } else if (i.metadata_url && (i.metadata_url !== was?.metadata_url || !read)) { try { read = await fetchMetadata(i.metadata_url); } catch (e) { said(e, 'metadata_url'); } }
      if (!read) throw fieldError('metadata_url', 'Metadata address is required, or the metadata itself.');
      config = { ...read, metadata_url: i.metadata_url || null, email_attribute: i.email_attribute || null };
    }
    const settled = before && JSON.stringify([config, secret]) === JSON.stringify([before.config, before.secret]);
    await query(`insert into sso_provider (id, agency_id, name, kind, preset, config, secret, secret_ends_on, created_by, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10)
      on conflict (id) do update set name = excluded.name, preset = excluded.preset, config = excluded.config, secret = excluded.secret, secret_ends_on = excluded.secret_ends_on, updated_at = excluded.updated_at, tested = case when $11 then sso_provider.tested end where sso_provider.agency_id = excluded.agency_id and sso_provider.deleted_at is null`, [id, ctx.agency.id, i.name, i.kind, i.preset, JSON.stringify(config), secret, i.kind === 'oidc' ? i.secret_ends_on ?? null : null, ctx.user.id, now(), Boolean(settled)]);
    await record(ctx, before, await rowOf(ctx, id)); return { id };
  },
});

const domainName = z.string().trim().toLowerCase().transform((v) => v.replace(/^@/, '')).pipe(z.string().regex(/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/, 'Enter a domain such as example.org.'));
defineAction({
  name: 'add_sign_on_domain', title: 'Add email domain', effect: 'change', permission: ['setup.customize'], description: 'Adds an email domain of the agency to an identity provider and gives the line that proves the domain is the agency’s own.', input: z.object({ provider_id: z.uuid().describe('The identity provider'), domain: domainName.describe('The email domain, such as example.org') }),
  run: async (ctx, i) => {
    const p = await rowOf(ctx, i.provider_id); if ((await domainsOf(ctx)).some((d) => d.provider_id === p.id && d.domain === i.domain)) throw fieldError('domain', 'This domain is already added.');
    // Shown once to be the agency's own, it is so for its other provider too.
    const [known] = await query<{ token: string; verified_at: Date | null }>(`select token, verified_at from sso_domain where agency_id = $1 and domain = $2 order by verified_at nulls last limit 1`, [ctx.agency.id, i.domain]);
    await query(`insert into sso_domain (agency_id, provider_id, domain, token, verified_at, created_at) values ($1,$2,$3,$4,$5,$6)`, [ctx.agency.id, p.id, i.domain, known?.token ?? randomBytes(16).toString('hex'), known?.verified_at ?? null, now()]);
    await recordSetupChange(ctx, { kind: 'sign_on', item: `${p.id}:${i.domain}`, label: `Single sign-on: domain ${i.domain}`, before: null, after: { domain: i.domain, provider: p.name } }); return { verified: Boolean(known?.verified_at) };
  },
});
defineAction({
  name: 'verify_sign_on_domain', title: 'Verify email domain', effect: 'change', permission: ['setup.customize'], description: 'Looks for the agreed line in the public settings (DNS) of an email domain. When it is there, staff with that email can use the identity provider.', input: z.object({ id: z.uuid().describe('The domain') }),
  run: async (ctx, i) => {
    const d = (await domainsOf(ctx)).find((x) => x.id === i.id); if (!d) throw notFound('Domain'); if (d.verified_at) return { verified: true, message: null };
    const found = (await dns.txt(`${RECORD}.${d.domain}`).catch(() => [] as string[][])).some((r) => r.join('').trim() === `supportsync=${d.token}`); await query(`update sso_domain set checked_at = $2 where id = $1`, [d.id, now()]);
    if (!found) return { verified: false, message: 'The record is not there yet. After you add it, it can take up to an hour until it is seen.' };
    await query(`update sso_domain set verified_at = $3 where agency_id = $1 and domain = $2 and verified_at is null`, [ctx.agency.id, d.domain, now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'security', summary: `Verified the email domain ${d.domain}`, ip: ctx.ip }); return { verified: true, message: null };
  },
});
defineAction({
  name: 'remove_sign_on_domain', title: 'Remove email domain', effect: 'final', permission: ['setup.customize'], description: 'Takes an email domain away from an identity provider. New staff with that email can no longer use it.', input: z.object({ id: z.uuid().describe('The domain') }),
  run: async (ctx, i) => {
    const all = await domainsOf(ctx); const d = all.find((x) => x.id === i.id); if (!d) throw notFound('Domain'); const p = await rowOf(ctx, d.provider_id);
    if (p.status === 'on' && !all.some((x) => x.provider_id === p.id && x.id !== d.id && x.verified_at)) throw conflict('This is the only verified domain of a provider that is on. Turn the provider off first.');
    await query(`delete from sso_domain where id = $1 and agency_id = $2`, [d.id, ctx.agency.id]); await recordSetupChange(ctx, { kind: 'sign_on', item: `${p.id}:${d.domain}`, label: `Single sign-on: domain ${d.domain}`, before: { domain: d.domain, provider: p.name }, after: null }); return { ok: true };
  },
});

defineAction({
  name: 'set_identity_provider_on', title: 'Turn single sign-on on or off', effect: 'final', permission: ['setup.customize'], description: 'Turns an identity provider on or off for the sign-in of staff. Turned off, whoever is signed in through it is signed out and uses a passkey.', input: z.object({ id: z.uuid().describe('The identity provider'), on: z.boolean().describe('On or off') }),
  run: async (ctx, i) => {
    const p = await rowOf(ctx, i.id); if ((p.status === 'on') === i.on) return { ok: true };
    if (i.on) { const lacks = missing(p, (await domainsOf(ctx)).filter((d) => d.provider_id === p.id)); if (lacks.length) throw badRequest(`Before you turn it on: ${lacks.map((l) => l[0]!.toLowerCase() + l.slice(1)).join('; ')}.`); }
    else await refuseLast(ctx, p);
    await query(`update sso_provider set status = $3, updated_at = $4 where id = $1 and agency_id = $2`, [p.id, ctx.agency.id, i.on ? 'on' : 'off', now()]); if (!i.on) await endThrough(p.id);
    await record(ctx, p, await rowOf(ctx, p.id)); return { ok: true };
  },
});
defineAction({
  name: 'remove_identity_provider', title: 'Remove identity provider', effect: 'final', permission: ['setup.customize'], description: 'Removes an identity provider and forgets its secret and certificates. Whoever is signed in through it is signed out.', input: z.object({ id: z.uuid().describe('The identity provider') }),
  run: async (ctx, i) => {
    const p = await rowOf(ctx, i.id); if (p.status === 'on') await refuseLast(ctx, p);
    await query(`update sso_provider set deleted_at = $3, status = 'off', secret = null, config = '{}'::jsonb where id = $1 and agency_id = $2`, [p.id, ctx.agency.id, now()]); await query(`delete from sso_domain where provider_id = $1`, [p.id]); await query(`delete from sso_link where provider_id = $1`, [p.id]); await endThrough(p.id);
    await record(ctx, p, null); return { ok: true };
  },
});
const endThrough = (providerId: string) => queryAs('sign-in', `delete from session where id in (select session_id from session_fact where sso_provider = $1)`, [providerId]);
async function refuseLast(ctx: Ctx, p: Row): Promise<void> { if (policyOf(ctx.agency).ssoRequired && !(await rowsOf(ctx)).some((x) => x.id !== p.id && x.status === 'on')) throw conflict('Single sign-on is required of all staff and this is the only provider. Stop requiring it first.'); }

defineAction({
  name: 'require_single_sign_on', title: 'Require single sign-on', effect: 'final', permission: ['setup.customize'], description: 'Decides whether all staff must sign in through the agency’s identity provider, and which administrators can still use their own passkey when the provider is down.',
  input: z.object({ required: z.boolean().describe('Whether everybody must use it'), local_admins: z.array(z.string()).max(10).default([]).describe('The administrators who keep their passkey') }),
  run: async (ctx, i) => {
    const before = policyOf(ctx.agency); const admins = await localChoices(ctx);
    if (i.required) {
      if (!(await rowsOf(ctx)).some((p) => p.status === 'on')) throw badRequest('Turn on an identity provider first.');
      if (!i.local_admins.length) throw fieldError('local_admins', 'Administrators who can sign in without it is required.');
      for (const a of i.local_admins) { const who = admins.find((x) => x.id === a); if (!who) throw fieldError('local_admins', 'Choose people who manage users.'); if (!who.passkeys) throw fieldError('local_admins', `${who.name} has no passkey yet.`); }
    }
    const next = { ssoRequired: i.required, ssoLocalAdmins: i.local_admins.filter((a) => admins.some((x) => x.id === a)) };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{security}', coalesce(settings->'security', '{}'::jsonb) || $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]); forgetSessionLimits(); invalidateAgencySetup(ctx.agency.id);
    const names = (ids: string[]) => ids.map((a) => admins.find((x) => x.id === a)?.name ?? 'Former staff member').sort();
    await recordSetupChange(ctx, { kind: 'sign_on', item: 'required', label: 'Single sign-on: required of all staff', before: { required: before.ssoRequired, can_sign_in_without_it: names(before.ssoLocalAdmins) }, after: { required: next.ssoRequired, can_sign_in_without_it: names(next.ssoLocalAdmins) } }); return { ok: true };
  },
});

/** Once a day: a provider's new certificate is taken over, and administrators hear of a certificate or secret that ends, and of a required sign-on that nobody could get past any more. */
export async function tendSignOn(agency: AgencyRow): Promise<void> {
  const ctx = { agency } as Ctx; const today = dayIn(agency.timezone, now()); const rows = (await rowsOf(ctx)).filter((r) => r.status === 'on'); if (!rows.length) return;
  const admins = (await query<{ user_id: string }>(`select user_id from membership m where agency_id = $1 and status = 'active' and 'setup.customize' = any(held_permissions(m.agency_id, m.user_id))`, [agency.id])).map((a) => a.user_id);
  const tell = async (key: string, title: string, body: string) => { if ((await query(`insert into sso_told (agency_id, key, at) values ($1,$2,$3) on conflict do nothing returning key`, [agency.id, key, now()])).length) await notifyMany(agency.id, admins, { event: 'integration.trouble', kind: 'integration', title, body, link: '/admin/security?tab=single-sign-on' }); };
  for (const r of rows) {
    const c = r.config as SamlConfig;
    if (r.kind === 'saml' && c.metadata_url) { const read = await fetchMetadata(c.metadata_url).catch(() => null); if (read && read.entity_id === c.entity_id && JSON.stringify(read.certificates) !== JSON.stringify(c.certificates)) { r.config = { ...c, certificates: read.certificates, sign_in_url: read.sign_in_url }; await query(`update sso_provider set config = $2, updated_at = $3 where id = $1`, [r.id, JSON.stringify(r.config), now()]); await audit({ agencyId: agency.id, userId: null, userName: 'SupportSync', action: 'setup', object: 'security', summary: `Took over the new certificate of ${r.name}` }); } }
    const ends = endsOn(ctx, r); if (!ends) continue; const left = Math.round((Date.parse(ends) - Date.parse(today)) / 86_400_000); const step = left < 0 ? 'ended' : left <= 7 ? '7' : left <= 30 ? '30' : null; const what = r.kind === 'saml' ? 'certificate' : 'client secret';
    if (step) await tell(`${r.id}:${ends}:${step}`, left < 0 ? `The ${what} of ${r.name} has expired` : `The ${what} of ${r.name} expires in ${count(left, 'day')}`, `Staff cannot sign in through it after that. Renew it at the provider and save it here.`);
  }
  const policy = policyOf(agency); if (policy.ssoRequired) { const able = new Set((await localChoices(ctx)).filter((a) => a.passkeys).map((a) => a.id)); if (!policy.ssoLocalAdmins.some((a) => able.has(a))) await tell(`local:${today}`, 'Nobody can sign in when the identity provider is down', 'None of the administrators named for this still manages users with a passkey. Name another one.'); }
}
