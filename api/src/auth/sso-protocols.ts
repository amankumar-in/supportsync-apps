// The two ways an agency's own identity provider answers us: OpenID Connect and SAML 2.0. What comes back is one shape, `Identity`. The protocols themselves are checked by libraries
// made for it (openid-client, node-saml); here stands what we ask for, what we accept, and whether the provider said that the person passed a second factor.
import { SAML, ValidateInResponseTo, type Profile } from '@node-saml/node-saml';
import { X509Certificate } from 'node:crypto';
import { XMLParser } from 'fast-xml-parser';
import * as oidc from 'openid-client';
import { env } from '../env.js';
import { now } from '../lib/clock.js';
import { assertPublicAddress } from '../lib/public-address.js';

export type Preset = 'microsoft' | 'google' | 'okta' | 'other';
export interface OidcConfig { issuer: string; client_id: string }
export interface SamlConfig { entity_id: string; sign_in_url: string; certificates: string[]; /** Read again every day, so that a new certificate arrives by itself. */ metadata_url?: string | null; email_attribute?: string | null }
export interface Provider { id: string; agency_id: string; kind: 'oidc' | 'saml'; preset: Preset; config: OidcConfig | SamlConfig; secret: string | null; domains: string[]; stamp: string }
export interface Identity { subject: string; email: string | null; name: string | null; /** The provider said that more than one factor was used. */ mfa: boolean; /** The person proved themselves to the provider just now, not in an earlier sign-in. */ fresh: boolean }

/** Said to the person and kept in the sign-in history. */
export class SsoProblem extends Error { constructor(readonly code: string, message: string) { super(message); } }

const base = `${env.BETTER_AUTH_URL.replace(/\/$/, '')}/api/auth/sso`;
export const callbackOf = (id: string) => `${base}/callback/${id}`;
export const acsOf = (id: string) => `${base}/acs/${id}`;
export const entityOf = (id: string) => `${base}/metadata/${id}`;
export const startPageOf = (id: string) => `${env.WEB_ORIGINS[0]}/sign-in/sso?provider=${id}`;

const FRESH_SECONDS = 5 * 60;
const fresh = (at: unknown): boolean => { const t = typeof at === 'number' ? at * 1000 : typeof at === 'string' ? Date.parse(at) : NaN; return Number.isFinite(t) && now().getTime() - t < FRESH_SECONDS * 1000 && t - now().getTime() < 120_000; };

/** Every address of a provider is typed by somebody: it is a public https address, never one of our own network, and it does not lead elsewhere. Tests put their own provider here. */
export const net: { fetch: (url: string, init: RequestInit) => Promise<Response> } = { fetch: async (url, init) => { await assertPublicAddress(url, 'the identity provider'); return fetch(url, { ...init, redirect: 'manual', signal: AbortSignal.timeout(10_000) }); } };

// ----- OpenID Connect -----
/** What an answer of `amr` says about factors (RFC 8176). Two of different kinds are as good as the word "mfa". */
const FACTOR: Record<string, 'know' | 'have' | 'are'> = { pwd: 'know', pin: 'know', kba: 'know', otp: 'have', hwk: 'have', swk: 'have', sms: 'have', tel: 'have', sc: 'have', face: 'are', fpt: 'are', iris: 'are', retina: 'are', vbm: 'are' };
const MFA_LEVELS = new Set(['phr', 'phrh', 'phishing-resistant', 'urn:okta:loa:2fa:any', 'urn:okta:loa:2fa:any:ifpossible-verified', 'http://schemas.openid.net/pape/policies/2007/06/multi-factor', 'https://refeds.org/profile/mfa', 'http://schemas.microsoft.com/claims/multipleauthn', 'urn:oasis:names:tc:SAML:2.0:ac:classes:MobileTwoFactorContract']);
export function saysMfa(methods: unknown, level: unknown): boolean {
  const amr = (Array.isArray(methods) ? methods : typeof methods === 'string' ? [methods] : []).map(String); const levels = (Array.isArray(level) ? level : [level]).map(String);
  return amr.includes('mfa') || amr.some((m) => MFA_LEVELS.has(m)) || levels.some((l) => MFA_LEVELS.has(l)) || new Set(amr.map((m) => FACTOR[m.toLowerCase()]).filter(Boolean)).size > 1;
}
/** A sign-in service that is shared by everybody would let any organization in. */
export function issuerProblem(issuer: string): string | null {
  let u: URL; try { u = new URL(issuer); } catch { return 'Enter an address that starts with https://'; }
  if (u.protocol !== 'https:' || u.search || u.hash) return 'Enter an address that starts with https://';
  if (/(^|\.)login\.microsoftonline\.(com|us)$/.test(u.hostname) && !/^\/[0-9a-f]{8}-[0-9a-f-]{27}\/v2\.0\/?$/i.test(u.pathname)) return 'Use the address with your own tenant ID, ending in /v2.0. A shared address would let in people of other organizations.';
  return null;
}
const configs = new Map<string, { at: number; value: Promise<oidc.Configuration> }>();
async function configuration(p: Provider): Promise<oidc.Configuration> {
  const key = `${p.id}:${p.stamp}`; const hit = configs.get(key); if (hit && Date.now() - hit.at < 60 * 60_000) return hit.value;
  const c = p.config as OidcConfig; const get: oidc.CustomFetch = (url, init) => net.fetch(url, init as RequestInit);
  const value = oidc.discovery(new URL(c.issuer), c.client_id, undefined, oidc.ClientSecretPost(p.secret ?? ''), { [oidc.customFetch]: get, timeout: 10 }).then((x) => { x[oidc.customFetch] = get; return x; });
  configs.set(key, { at: Date.now(), value }); value.catch(() => configs.delete(key));
  return value;
}
const reach = (e: unknown): never => { if (e instanceof SsoProblem) throw e; throw new SsoProblem('provider_unreachable', 'The identity provider did not answer as expected. Try again, or tell your administrator.'); };

export async function oidcStart(p: Provider, ask: { state: string; nonce: string; verifier: string; again: boolean; email: string | null }): Promise<string> {
  const c = await configuration(p).catch(reach);
  return oidc.buildAuthorizationUrl(c, { redirect_uri: callbackOf(p.id), scope: 'openid email profile', state: ask.state, nonce: ask.nonce, code_challenge: await oidc.calculatePKCECodeChallenge(ask.verifier), code_challenge_method: 'S256',
    ...(ask.email ? { login_hint: ask.email } : {}), ...(p.preset === 'google' && p.domains.length === 1 ? { hd: p.domains[0]! } : {}), ...(ask.again ? { prompt: 'login', max_age: '0' } : {}) }).toString();
}
export async function oidcReceive(p: Provider, search: string, kept: { state: string; nonce: string; verifier: string }): Promise<Identity> {
  const said = new URLSearchParams(search); if (said.get('error')) throw new SsoProblem('provider_refused', said.get('error') === 'access_denied' ? 'The identity provider did not let you in. Ask your administrator to assign SupportSync to you there.' : 'The identity provider did not finish the sign-in. Try again.');
  const c = await configuration(p).catch(reach);
  const tokens = await oidc.authorizationCodeGrant(c, new URL(`${callbackOf(p.id)}?${search}`), { expectedState: kept.state, expectedNonce: kept.nonce, pkceCodeVerifier: kept.verifier, idTokenExpected: true }).catch(() => { throw new SsoProblem('not_valid', 'The answer of the identity provider could not be checked. Your administrator can test the connection.'); });
  const t = tokens.claims()!; let email = typeof t.email === 'string' ? t.email : null; let verified = t.email_verified;
  if (!email && c.serverMetadata().userinfo_endpoint) { const more = await oidc.fetchUserInfo(c, tokens.access_token, t.sub).catch(() => null); if (typeof more?.email === 'string') { email = more.email; verified = more.email_verified; } }
  // Entra leaves the email out unless it is asked for in its own setup; the sign-in name stands in the same domain.
  if (!email && p.preset === 'microsoft' && typeof t.preferred_username === 'string' && t.preferred_username.includes('@')) email = t.preferred_username;
  if (verified === false || verified === 'false') throw new SsoProblem('email_not_verified', 'The identity provider has not verified your email. Ask your administrator.');
  // Every Google account has the same issuer, so the organization is checked by its own claim.
  if (/^https:\/\/accounts\.google\.com\/?$/.test((p.config as OidcConfig).issuer) && !(typeof t.hd === 'string' && p.domains.includes(t.hd.toLowerCase()))) throw new SsoProblem('other_organization', 'Sign in with your work account, not a personal one.');
  return { subject: t.sub, email: email?.toLowerCase() ?? null, name: typeof t.name === 'string' ? t.name : null, mfa: saysMfa(t.amr, t.acr), fresh: fresh(t.auth_time) };
}
/** Asks the provider for its own description, so that a wrong address is told while it is typed. */
export async function checkIssuer(issuer: string): Promise<string | null> {
  const wrong = issuerProblem(issuer); if (wrong) return wrong;
  try {
    const r = await net.fetch(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, { headers: { accept: 'application/json' } }); const said = r.ok ? await r.json() as { issuer?: string } : null;
    if (!said?.issuer) return 'No identity provider answers at this address.';
    return said.issuer.replace(/\/$/, '') === issuer.replace(/\/$/, '') ? null : 'The provider at this address calls itself by another address. Copy the issuer from its setup page.';
  } catch { return 'No identity provider answers at this address.'; }
}

// ----- SAML 2.0 -----
export const pem = (cert: string): string => { const body = cert.replace(/-----[A-Z ]+-----/g, '').replace(/\s+/g, ''); return `-----BEGIN CERTIFICATE-----\n${(body.match(/.{1,64}/g) ?? []).join('\n')}\n-----END CERTIFICATE-----\n`; };
/** The last day of a certificate, or null when it is none. */
export function certificateEnds(cert: string): Date | null { try { return new Date(new X509Certificate(pem(cert)).validTo); } catch { return null; } }

const service = (p: Provider, request: { save?: (id: string) => void; id?: string | null; at?: Date }, again = false) => { const c = p.config as SamlConfig; return new SAML({
  callbackUrl: acsOf(p.id), entryPoint: c.sign_in_url, issuer: entityOf(p.id), audience: entityOf(p.id), idpCert: c.certificates.map(pem), idpIssuer: c.entity_id,
  // The assertion itself is signed, whatever the envelope around it is. An answer counts only for a question that we asked.
  wantAssertionsSigned: true, wantAuthnResponseSigned: false, validateInResponseTo: ValidateInResponseTo.always, disableRequestedAuthnContext: true, identifierFormat: null, acceptedClockSkewMs: 120_000, forceAuthn: again,
  cacheProvider: { saveAsync: async (key) => { request.save?.(key); return { value: key, createdAt: Date.now() }; }, getAsync: async (key) => (request.id && key === request.id ? (request.at ?? new Date()).toISOString() : null), removeAsync: async (key) => key },
}); };
export async function samlStart(p: Provider, ask: { state: string; again: boolean }): Promise<{ url: string; requestId: string }> {
  let requestId = ''; const url = await service(p, { save: (id) => { requestId = id; } }, ask.again).getAuthorizeUrlAsync(ask.state, {}); return { url, requestId };
}
const one = (v: unknown): string | null => { const x = Array.isArray(v) ? v[0] : v; return typeof x === 'string' && x.trim() ? x.trim() : null; };
const EMAIL_NAMES = ['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress', 'urn:oid:0.9.2342.19200300.100.1.3', 'email', 'mail', 'Email', 'emailAddress'];
export async function samlReceive(p: Provider, answer: string, kept: { requestId: string; at: Date }): Promise<Identity> {
  let profile: Profile | null; const c = p.config as SamlConfig;
  try { profile = (await service(p, { id: kept.requestId, at: kept.at }).validatePostResponseAsync({ SAMLResponse: answer })).profile; }
  catch (e) { const said = (e as Error).message; throw /denied|RequestDenied|AuthnFailed|NoAuthnContext/i.test(said) ? new SsoProblem('provider_refused', 'The identity provider did not let you in. Ask your administrator to assign SupportSync to you there.')
    : new SsoProblem('not_valid', /signature/i.test(said) ? 'The signature of the identity provider does not match its certificate here. Your administrator can renew the certificate.' : /audience/i.test(said) ? 'The identity provider answered for another application. Your administrator can check the entity ID there.' : 'The answer of the identity provider could not be checked. Your administrator can test the connection.'); }
  if (!profile?.nameID) throw new SsoProblem('not_valid', 'The identity provider did not say who you are. Your administrator can check its name ID.');
  const all = profile as unknown as Record<string, unknown>; const email = one(c.email_attribute ? all[c.email_attribute] : null) ?? EMAIL_NAMES.map((n) => one(all[n])).find((v) => v?.includes('@')) ?? (profile.nameID.includes('@') ? profile.nameID : null);
  const statement = (((profile.getAssertion?.() as { Assertion?: { AuthnStatement?: Array<{ $?: { AuthnInstant?: string }; AuthnContext?: Array<{ AuthnContextClassRef?: Array<{ _?: string } | string> }> }> } } | undefined)?.Assertion?.AuthnStatement) ?? [])[0];
  const context = (statement?.AuthnContext?.[0]?.AuthnContextClassRef ?? []).map((x) => (typeof x === 'string' ? x : x._ ?? '').trim());
  // A name ID that changes each time names nobody: the email does then.
  const passing = /:transient$/.test(profile.nameIDFormat ?? ''); if (passing && !email) throw new SsoProblem('not_valid', 'The identity provider did not say who you are. Your administrator can check its name ID.');
  const name = one(all['http://schemas.microsoft.com/identity/claims/displayname']) ?? one(all.displayName) ?? ([one(all.firstName) ?? one(all['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname']), one(all.lastName) ?? one(all['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname'])].filter(Boolean).join(' ') || null);
  return { subject: passing ? email!.toLowerCase() : profile.nameID, email: email?.toLowerCase() ?? null, name, mfa: saysMfa(all['http://schemas.microsoft.com/claims/authnmethodsreferences'], context), fresh: fresh(statement?.$?.AuthnInstant) };
}
/** What we are to a SAML provider, for its "upload metadata" button. */
export const ourMetadata = (id: string): string => `<?xml version="1.0"?>
<EntityDescriptor xmlns="urn:oasis:names:tc:SAML:2.0:metadata" entityID="${entityOf(id)}"><SPSSODescriptor AuthnRequestsSigned="false" WantAssertionsSigned="true" protocolSupportEnumeration="urn:oasis:names:tc:SAML:2.0:protocol"><NameIDFormat>urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress</NameIDFormat><AssertionConsumerService Binding="urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST" Location="${acsOf(id)}" index="0" isDefault="true"/></SPSSODescriptor></EntityDescriptor>
`;
const list = <T,>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v]);
/** The settings of a provider from the metadata it gives out. */
export function readMetadata(xml: string): Pick<SamlConfig, 'entity_id' | 'sign_in_url' | 'certificates'> {
  const wrong = () => new SsoProblem('metadata', 'This is not the metadata of an identity provider. Download it again from the provider’s setup page.');
  if (xml.length > 2_000_000 || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw wrong();
  interface Key { '@use'?: string; KeyInfo?: { X509Data?: { X509Certificate?: string | string[] } | Array<{ X509Certificate?: string | string[] }> } }
  interface Entity { '@entityID'?: string; IDPSSODescriptor?: { KeyDescriptor?: Key | Key[]; SingleSignOnService?: { '@Binding'?: string; '@Location'?: string } | Array<{ '@Binding'?: string; '@Location'?: string }> } }
  let root: { EntityDescriptor?: Entity; EntitiesDescriptor?: { EntityDescriptor?: Entity | Entity[] } };
  try { root = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@', removeNSPrefix: true, parseTagValue: false, processEntities: false }).parse(xml) as typeof root; } catch { throw wrong(); }
  const e = [...list(root.EntityDescriptor), ...list(root.EntitiesDescriptor?.EntityDescriptor)].find((x) => x.IDPSSODescriptor); const idp = e?.IDPSSODescriptor;
  const url = list(idp?.SingleSignOnService).find((s) => s['@Binding']?.endsWith(':HTTP-Redirect'))?.['@Location']; const certificates = list(idp?.KeyDescriptor).filter((k) => k['@use'] !== 'encryption').flatMap((k) => list(k.KeyInfo?.X509Data).flatMap((d) => list(d.X509Certificate))).map((c) => pem(c)).filter((c) => certificateEnds(c));
  if (!e?.['@entityID'] || !url || !certificates.length) throw wrong();
  return { entity_id: e['@entityID'], sign_in_url: url.replaceAll('&amp;', '&'), certificates: [...new Set(certificates)] };
}
export async function fetchMetadata(url: string): Promise<ReturnType<typeof readMetadata>> {
  let text: string; try { const r = await net.fetch(url, { headers: { accept: 'application/samlmetadata+xml, application/xml, text/xml' } }); if (!r.ok) throw new Error(String(r.status)); text = await r.text(); } catch { throw new SsoProblem('metadata', 'No metadata could be read at this address.'); }
  return readMetadata(text);
}
