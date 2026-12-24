// The member's own side: download the record, connect and disconnect apps, and give someone a one-time code that opens a
// summary. Precedent: MyChart (Download my record, Linked Apps, Share Everywhere).
import type { Scope } from '../portal/access.js';
import { servicesIn, type Service } from './smart.js';
import { agencyHas } from '../platform-console/entitlements.js';
import { writeDisclosure } from '../compliance/disclosures.js';
import { randomInt } from 'node:crypto';
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { isUuid, type AgencyRow } from '../../lib/context.js';
import { badRequest, conflict, HttpError, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { sysCreate, sys } from '../clinical/common.js';
import { allowed, assertAllowed, logEvent, requireView, type View } from '../portal/service.js';
import { systemCtxFor } from '../workflow/store.js';
import { collect, labeller, senderOf, SEND_KINDS } from './collect.js';
import { detailOf, render, type OutFormat } from './send.js';
import { KIND_LABELS, type Summary } from './model.js';
import { resolveExchange } from './settings.js';
import { approve, connectionsOf, deny, disconnect, hashOf, openGrant, resourcesIn, secret } from './smart.js';
import './tables.js';

const scope = 'health' as const; const SHARE_MINUTES = 60; const TRIES = 5; const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const PLAINLY = ['general_medical', 'health_insurance'];
/** What a one-time code opens. Specially protected records stay out: they need the member's written release, not a code. */
async function forCode(agency: AgencyRow, memberId: string): Promise<Summary> {
  const s = await collect(systemCtxFor(agency), memberId, { forMember: true, sharedResultsOnly: true }); return { ...s, entries: s.entries.filter((e) => !e.sensitive && [...PLAINLY, 'mental_health'].includes(String(e.category))) };
}

/** What this person may take away: the member everything shared with them, a helper nothing restricted. */
async function own(view: View): Promise<Summary> {
  await assertAllowed(view, { scope }, 'health record'); const ctx = systemCtxFor(view.agency); const s = await collect(ctx, view.member.id, { forMember: true, sharedResultsOnly: true });
  return { ...s, entries: s.entries.filter((e) => allowed(view, { scope, sensitive: e.sensitive === true || (!view.self && !PLAINLY.includes(String(e.category))) }).allow) };
}
export async function downloadOwn(view: View, format: OutFormat, base: string) {
  if (view.preview) throw badRequest('Downloads are off in a preview.'); const s = await own(view); const day = dayIn(view.agency.timezone, now()); const file = await render(systemCtxFor(view.agency), view.member.id, s, SEND_KINDS, format, base, { from: null, to: day });
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: 'record_downloaded', detail: { format } });
  await audit({ agencyId: view.agency.id, userId: null, userName: view.actorName, action: 'export', object: 'member', recordId: view.member.id, summary: `Health record downloaded in the member website (${format.toUpperCase()})` }); return { ...file, name: `health-record-${day}.${file.ext}` };
}

export async function sharing(view: View) {
  const s = resolveExchange(view.agency.settings); const can = allowed(view, { scope }).allow; if (!can) return { available: false as const };
  const codes = view.self ? await query<{ id: string; shared_with: string; created_at: Date; expires_at: Date; opened_at: Date | null; opened_by: string | null; cancelled_at: Date | null; attempts: number }>(`select id, shared_with, created_at, expires_at, opened_at, opened_by, cancelled_at, attempts from share_code where agency_id = $1 and member_id = $2 order by created_at desc limit 20`, [view.agency.id, view.member.id]) : [];
  const state = (c: (typeof codes)[number]) => (c.opened_at ? 'opened' : c.cancelled_at ? 'cancelled' : c.attempts >= TRIES || new Date(c.expires_at) < now() ? 'expired' : 'waiting');
  return { available: true as const, self: view.self, slug: view.agency.slug, apps_on: s.member_apps, codes_on: s.share_codes && view.self, apps: (await connectionsOf(view.agency.id, { memberId: view.member.id })).filter((c) => c.by_account && (view.self || c.by_account === view.account?.id)).map((c) => ({ id: c.id, app: c.app, connected_at: c.connected_at, last_used_at: c.last_used_at, resources: c.resources, mine: c.by_account === view.account?.id })), codes: codes.map((c) => ({ id: c.id, shared_with: c.shared_with, created_at: c.created_at, expires_at: c.expires_at, opened_at: c.opened_at, opened_by: c.opened_by, state: state(c) })) };
}
export async function disconnectApp(view: View, id: string) {
  const mine = (await connectionsOf(view.agency.id, { memberId: view.member.id })).find((c) => c.id === id && c.by_account && (view.self || c.by_account === view.account?.id)); if (!mine || view.preview) throw notFound('Connected app');
  await disconnect(view.agency.id, id, view.self ? 'member' : 'helper'); await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: 'app_disconnected', detail: { app: mine.app } }); return { ok: true };
}

// ---------- Allowing an app ----------

/** The part of the member website each service belongs to. */
export const SCOPE_OF_SERVICE: Record<Service, Scope> = { forms: 'todos', appointments: 'appointments', messages: 'messages', visits: 'appointments', documents: 'documents' };
const wantedServices = (view: View, asked: string): Service[] => (agencyHas(view.agency, 'portal.interfaces') ? servicesIn(asked) : []);
/** The page an app sends a member to: who asks, for what, and whose records this person may choose. */
export async function memberConsentPage(view: View, grantId: string) {
  const { grant, app } = await openGrant(grantId); if (app.kind !== 'member' || app.agency_id !== view.agency.id) throw notFound('Sign-in request'); if (!resolveExchange(view.agency.settings).member_apps) throw new HttpError(403, 'not_available', 'Connecting apps is turned off. Call your care team.');
  return { app: app.name, agency: view.agency.name, resources: [...resourcesIn(grant.asked), ...wantedServices(view, grant.asked)], keeps_access: /\boffline_access\b/.test(grant.asked), people: view.people.filter((p) => (resourcesIn(grant.asked).length > 0 && p.scopes.includes(scope)) || wantedServices(view, grant.asked).some((x) => p.scopes.includes(SCOPE_OF_SERVICE[x]))).map((p) => ({ id: p.member_id, name: p.name, self: p.self })) };
}
export async function answerMember(view: View, grantId: string, input: { allow: boolean; resources: string[] }) {
  const { grant, app } = await openGrant(grantId); if (app.kind !== 'member' || app.agency_id !== view.agency.id || view.preview || !view.account || !view.user) throw notFound('Sign-in request'); if (!input.allow) return { redirect: await deny(grant) };
  if (!resolveExchange(view.agency.settings).member_apps) throw new HttpError(403, 'not_available', 'Connecting apps is turned off. Call your care team.'); const services = wantedServices(view, grant.asked).filter((x) => input.resources.includes(x));
  // What this person may not see themselves, they cannot give to an app.
  if (resourcesIn(grant.asked).some((r) => input.resources.includes(r))) await assertAllowed(view, { scope }, 'health record'); for (const x of services) await assertAllowed(view, { scope: SCOPE_OF_SERVICE[x] }, x);
  const scopes = grant.asked.split(' ').filter((s) => !s.includes('/') || s === 'launch/patient' || (s.startsWith('member/') ? services.some((x) => s === `member/${x}`) : input.resources.includes(s.replace(/^\w+\//, '').replace(/\.rs$/, '')))); if (!resourcesIn(scopes.join(' ')).length && !services.length) throw badRequest('Choose at least one kind of information.');
  const redirect = await approve(grant, { userId: view.user.id, accountId: view.account.id, memberId: view.member.id, scopes }); await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: 'app_connected', detail: { app: app.name } });
  await audit({ agencyId: view.agency.id, userId: null, userName: view.actorName, action: 'share', object: 'member', recordId: view.member.id, summary: `App connected to the health record by ${view.self ? 'the member' : 'a helper'}: ${app.name}` }); return { redirect };
}

// ---------- One-time codes ----------

export async function makeCode(view: View, sharedWith: string): Promise<{ code: string; expires_at: Date }> {
  if (!view.self || view.preview) throw notFound('Page'); if (!resolveExchange(view.agency.settings).share_codes) throw new HttpError(403, 'not_available', 'Sharing with a code is turned off. Call your care team.');
  const at = now(); const [open] = await query<{ n: number }>(`select count(*)::int as n from share_code where agency_id = $1 and member_id = $2 and created_at > $3`, [view.agency.id, view.member.id, new Date(at.getTime() - 86_400_000)]); if (open!.n >= 10) throw conflict('You made ten codes today. Try again tomorrow.');
  const code = Array.from({ length: 8 }, () => LETTERS[randomInt(LETTERS.length)]).join(''); const expires = new Date(at.getTime() + SHARE_MINUTES * 60_000);
  await query(`update share_code set cancelled_at = $3 where agency_id = $1 and member_id = $2 and opened_at is null and cancelled_at is null`, [view.agency.id, view.member.id, at]);
  await query(`insert into share_code (agency_id, member_id, account_id, code_hash, shared_with, created_at, expires_at) values ($1,$2,$3,$4,$5,$6,$7)`, [view.agency.id, view.member.id, view.account?.id ?? null, codeHash(view.agency.id, code, view.member.date_of_birth), sharedWith, at, expires]);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'share_code_made', detail: { shared_with: sharedWith } }); return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expires_at: expires };
}
export async function cancelCode(view: View, id: string) { if (!view.self || !isUuid(id)) throw notFound('Code'); await query(`update share_code set cancelled_at = $4 where agency_id = $1 and member_id = $2 and id = $3 and opened_at is null and cancelled_at is null`, [view.agency.id, view.member.id, id, now()]); return { ok: true }; }

/** The code alone opens nothing: the birth date is part of what is checked. */
const codeHash = (agencyId: string, code: string, dob: string | null) => hashOf(`share:${agencyId}:${code.toUpperCase().replace(/[^A-Z0-9]/g, '')}:${dob}`);
const tries = new Map<string, { n: number; until: number }>();
export async function openCode(agency: AgencyRow, input: { code: string; date_of_birth: string; name: string; organization: string }, ip: string) {
  const at = now(); const key = `${agency.id}:${ip}`; const seen = tries.get(key); if (seen && seen.until > at.getTime() && seen.n >= TRIES) throw new HttpError(429, 'too_many', 'Too many tries. Wait 15 minutes, then ask the member for a new code.');
  const wrong = () => { const n = seen && seen.until > at.getTime() ? seen.n + 1 : 1; tries.set(key, { n, until: at.getTime() + 15 * 60_000 }); return new HttpError(404, 'wrong_code', 'The code or birth date is not right, or the code has expired. Ask the member for a new code.'); };
  if (!resolveExchange(agency.settings).share_codes) throw wrong(); const token = secret(); const until = new Date(at.getTime() + SHARE_MINUTES * 60_000); const by = `${input.name}, ${input.organization}`.slice(0, 300);
  const [row] = await query<{ id: string; member_id: string; shared_with: string }>(`update share_code set opened_at = $3, opened_by = $4, view_hash = $5, view_expires_at = $6 where agency_id = $1 and code_hash = $2 and opened_at is null and cancelled_at is null and expires_at > $3 returning id, member_id, shared_with`, [agency.id, codeHash(agency.id, input.code, input.date_of_birth), at, by, hashOf(token), until]); if (!row) throw wrong();
  tries.delete(key); const ctx = systemCtxFor(agency);
  // The member asked for this one disclosure themselves; it goes on the list the member can ask for.
  await writeDisclosure(ctx, { memberId: row.member_id, recipientName: by, purpose: 'member_request', categories: [...new Set(['general_medical', ...(await forCode(agency, row.member_id)).entries.map((e) => e.category).filter((x) => x && x !== 'unsorted').map(String)])], description: 'Health summary opened with a one-time code the member made', route: 'member_website', legalBasis: 'member_request', basisDetail: `The member made the code for ${row.shared_with}.` });
  await logEvent({ agencyId: agency.id, memberId: row.member_id, actorKind: 'system', actorName: by, action: 'share_code_opened' }); return { token, expires_at: until };
}
async function openedView(agency: AgencyRow, token: string) { const [row] = await query<{ member_id: string; view_expires_at: Date }>(`select member_id, view_expires_at from share_code where agency_id = $1 and view_hash = $2 and view_expires_at > $3`, [agency.id, hashOf(token), now()]); if (!row) throw new HttpError(410, 'expired', 'This page has closed. Ask the member for a new code.'); return row; }
export async function sharedPage(agency: AgencyRow, token: string) {
  const row = await openedView(agency, token); const ctx = systemCtxFor(agency); const s = await forCode(agency, row.member_id); const label = await labeller(agency.id); const sender = senderOf(ctx);
  return { agency: sender.name, phone: sender.phone, closes_at: row.view_expires_at, person: { name: `${s.person!.first_name} ${s.person!.last_name}`, date_of_birth: s.person!.date_of_birth, number: s.person!.ids[0]?.value ?? null }, groups: SEND_KINDS.map((k) => ({ kind: k, label: KIND_LABELS[k], entries: s.entries.filter((e) => e.kind === k).map((e) => ({ name: e.name, detail: detailOf(e, label), date: e.date ?? null })) })).filter((g) => g.entries.length) };
}
export async function sharedFile(agency: AgencyRow, token: string, format: OutFormat, base: string) { const row = await openedView(agency, token); const ctx = systemCtxFor(agency); const s = await forCode(agency, row.member_id); const day = dayIn(agency.timezone, now()); return { ...(await render(ctx, row.member_id, s, SEND_KINDS, format, base, { from: null, to: day })), name: `health-summary-${day}` }; }
export { requireView };
