// The member app's own data: accounts, invitations, helper grants, to-dos, messages and choices.
// Authorization is decided in access.ts; this file loads the facts, asks access.ts, then reads or writes.
import { usDays } from '../../lib/words.js';
import { count, keepTally, type Door, type Tally } from './visibility.js';
import { refuseWhileReadOnly } from '../platform-console/read-only.js';
import { switchedOff } from '../platform-console/switches.js';
import { typedKey } from '../../lib/typed-key.js';
import { factOf, onlyFor } from '../../auth/devices.js';
import { optionsIn, screenLanguage } from '../setup/translations.js';
import { heldIds } from '../../platform/staff-roles.js';
import { emancipatedOf } from '../documents/who-signs.js';
import { messagingSettings } from '../messaging/settings.js';
import { programNameSql } from '../../platform/program-name.js';
import { addEvent } from '../messaging/service.js';
import { addDays } from '../../lib/agency-date.js';
import { callFacts } from '../messaging/call-instead.js';
import { taskLines } from '../../platform/task-lines.js';
import { noticeRows, withChoices, type NoticeChoices } from '../messaging/notices.js';
import { teamRole } from './team.js';
import { memberLink, memberPath } from './links.js';
import { dayIn } from '../../lib/agency-date.js';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyRequest } from 'fastify';
import { passwordProblem } from '../../auth/passwords.js';
import { auth } from '../../auth/auth.js';
import { query, queryAs } from '../../db/client.js';
import { across, enterAgency, inAgency, enterTags, enterWay } from '../../db/scope.js';
import { TAG_KEYS } from '../../platform/sensitive.js';
import { now } from '../../lib/clock.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { nameInLog } from '../../lib/safe-log.js';
import { spanishIn } from '../languages/review.js';
import { isUuid, requireUser, type AgencyRow, type Ctx, type SessionUser } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, logFailure, notFound, needs } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, normalizePhone, picklistOptions, updateRecord, visibleIds } from '../../platform/engine.js';
import { closeTask, createTask } from '../clinical/common.js';
import { agencyHas } from '../platform-console/entitlements.js';
import {
  decide, effectiveScopes, GRANT_BASES, inviteUsable, MAX_INVITE_ATTEMPTS, isScope, memberMayHaveAccount, responseProblem, SCOPES, scopeCeiling, todoCanRespond, todoDecision, todoIsOpen, visibleTodos, TODO_FACTS, TODO_KINDS, type TodoFact, type UploadCategory,
  DEFAULT_MIN_MEMBER_AGE, type ContactFacts, type Decision, type GrantBasis, type GrantFacts, type Item, type MemberFacts, type Scope, type Viewer, ageOn, contactProblem, mayDiscussCare,
} from './access.js';
import { sendToPerson } from '../messaging/send.js';
import { readUpload } from './wired.js';
import { pendingChange } from './changes.js';
import { STANDARD_TODOS, standardSpanish } from './standard-todos.js';
import { addressOf, addressState, loadPerson } from '../messaging/people.js';
import { itemWords, langOf } from '../messaging/rules.js';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { keepSealed } from '../../platform/kept-files.js';
import { env } from '../../env.js';
import { isAway } from '../messaging/rules.js';
import { userSetting } from '../messaging/settings.js';
import { takeForMessage } from './uploads.js';
import { appMarkRead, appMessages, appUnread, fromApp, mayWrite, sentAlready, staffRead, toApp, type AppPerson } from '../messaging/member-app.js';
import './tables.js';
import { canDisclose } from '../clinical/consents.js';
import { helperLimitedSql, isAbout, limitsOf } from '../compliance/limits.js';
import type { DisclosureCategory } from '../clinical/rules.js';
import { approveAsked, askForApproval, mayApprove, mayDoBoth, withdrawApproval } from '../members/grant-approval.js';
import { sensitiveEpisodes } from '../members/episode-privacy.js';
import { systemCtxFor } from '../workflow/store.js';
import { fieldError } from '../../platform/actions.js';

// ---------- Settings (every value is a setting, none is a confirmed rule) ----------

export interface PortalSettings {
  /** The person who checks a helper's proof and the person who approves the grant are different (research proposal, not confirmed). */
  two_people: boolean;
  /** The documents the agency accepts as proof, per basis. None is shipped as fact. */
  proof_policy: Partial<Record<GrantBasis, string>>;
  /** Days before a grant ends that staff get a task. Research default 30, not confirmed. */
  grant_reminder_days: number;
  /** Hours a link invitation stays usable. Research default 72, not confirmed. */
  invite_hours: number;
  /** Minutes an assisted set-up started on a staff device stays usable. Not confirmed. */
  assisted_minutes: number;
  /** Youngest age for a member's own sign-in. Research default 12, a design choice, not statute. */
  min_member_age: number;
  /** Staff send member to-dos from templates only (PORT-096). */
  todo_templates_only: boolean; show_conditions?: boolean; show_notes?: boolean; notes_off_types?: string[]; notes_off_programs?: string[]; note_delay_days?: number; note_delay_programs?: Record<string, number | null>; invite_tries?: number; note_delay_types?: Record<string, number>;
  /** Assessments whose total score members see, with the agency's plain explanation. */
  score_forms?: Array<{ form_id: string; explain_en: string; explain_es?: string }>; /** Why the agency leaves these kinds out. */ notes_off_reason?: string; message_topics?: boolean; /** Days before a visit that the website asks the member to get ready. 0: off. */ prepare_days?: number;
  privacy_notice?: string;
  privacy_notice_es?: string;
  /** Sentence shown above the message box about how fast the team answers. Empty until the agency writes one. */
  response_time_text: string;
  /** Parts of the app the agency does not show (settings.ts names the ones it may hide). */
  hidden: string[];
  /** Members may ask for a medication refill. */
  refills: boolean;
  response_time_text_es: string;
  /** The agency’s own words of welcome, on the member’s first page. */
  welcome_text?: string; welcome_text_es?: string;
  refill_to?: string | null;
  /** The agency's Spanish words for members: who last wrote them, and the second person's approval of exactly those words. */
  spanish_written_by?: { id: string; name: string } | null;
  spanish_approved?: { words: string; by: string; at: string } | null;
  review_skip?: string[];
  second_step?: boolean;
  remember_days?: number;
  /** Per to-do template: days until due when staff give no date, and the staff roles that may use it (none chosen: all). */
  todo_rules?: Record<string, { due_days?: number | null; roles?: string[] }>;
  /** Parts not shown to the members of a program, and the agency's own name for a part. */
  hidden_by_program?: Record<string, string[]>;
  labels?: Record<string, { en?: string; es?: string }>;
  name_before_sign_in?: boolean; help_line?: string;
  /** Version label of the terms of use and privacy notice shown at set-up. */
  terms_version: string;
}
export const DEFAULT_SETTINGS: PortalSettings = { show_conditions: true, show_notes: true, notes_off_types: [], notes_off_programs: [], note_delay_programs: {}, invite_tries: 5, invite_hours: 72, assisted_minutes: 30, min_member_age: DEFAULT_MIN_MEMBER_AGE, hidden: [], two_people: true, proof_policy: {}, grant_reminder_days: 30, refills: true, response_time_text_es: '', response_time_text: '', terms_version: 'draft-1', todo_templates_only: false };
/** The agency's Spanish words as one string, so that an approval stands only for what was read. */
export const spanishWords = (s: Pick<PortalSettings, 'labels' | 'welcome_text_es' | 'response_time_text_es' | 'score_forms'>) => JSON.stringify([(s.score_forms ?? []).map((f) => [f.form_id, f.explain_es?.trim() ?? '']).filter(([, v]) => v), Object.entries(s.labels ?? {}).map(([part, l]) => [part, l.es?.trim() ?? '']).filter(([, v]) => v).sort(), s.welcome_text_es?.trim() ?? '', s.response_time_text_es?.trim() ?? '']);
export const spanishApproved = (s: PortalSettings) => s.spanish_approved?.words === spanishWords(s);
export const portalSettings = (agency: Pick<AgencyRow, 'settings'>): PortalSettings => ({ ...DEFAULT_SETTINGS, ...((agency.settings?.portal as Partial<PortalSettings> | undefined) ?? {}) });

// ---------- Small helpers ----------

export const NEUTRAL = 'There is nothing to show right now.';
export const NOT_AVAILABLE = 'This is not available right now. Please call your care team.';
export const neutral = () => new HttpError(403, 'nothing_to_show', NEUTRAL);
const notAvailable = () => new HttpError(403, 'not_available', NOT_AVAILABLE);
export const EXPIRED_LINK = 'This link has expired. Please call us.';
const expiredLink = () => new HttpError(410, 'link_expired', EXPIRED_LINK);

export const todayIn = dayIn;
const formatDay = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

const fullName = (c: { first_name: string; last_name: string }) => `${c.first_name} ${c.last_name}`.trim();

/** Has the member signed permission for this helper to receive this kind of information? A release naming the helper, in force today. */
async function permits(ctx: Ctx, memberId: string, contact: ContactRow, category: DisclosureCategory): Promise<boolean> {
  const answer = await canDisclose(ctx, { memberId, category, recipientName: fullName(contact), recipientContactId: contact.id, purpose: 'patient_request' });
  return answer.allowed && answer.basis === 'release_of_information';
}

/**
 * Whether staff may talk with each helper about the member, and why (MEMB-049). It rests on the member's signed release or on verified
 * legal authority, never on website access, which counts only for the member website.
 */
export async function mayBeTold(ctx: Ctx, memberId: string): Promise<Map<string, { words: string; basis: 'consent' | 'authority' | 'emergency' | 'none' }>> {
  const out = new Map<string, { words: string; basis: 'consent' | 'authority' | 'emergency' | 'none' }>();
  const member = await loadMember(ctx.agency.id, memberId);
  if (!member) return out;
  const today = todayIn(ctx.agency.timezone);
  const contacts = await query<ContactRow & { emergency: boolean | null; verified_on: string | null; outside_safety_hold: boolean | null; authority_covers: string | null }>(`select ${CONTACT_COLUMNS}, authority_covers, outside_safety_hold, is_emergency as emergency, to_char(authority_verified_on, 'YYYY-MM-DD') as verified_on from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null`, [ctx.agency.id, memberId]);
  const [birth] = await query<{ adult: boolean }>(`select coalesce(date_of_birth <= ($3::date - interval '18 years'), true) as adult from o_member where agency_id = $1 and id = $2`, [ctx.agency.id, memberId, today]);
  const limits = await limitsOf(ctx.agency.id, memberId);
  for (const contact of contacts) {
    const facts = { safety_hold: member.safety_hold, is_minor_consent: member.is_minor_consent, adult: (birth?.adult ?? true) || Boolean(emancipatedOf(member, today)) };
    const answer = mayDiscussCare({ ...contact, authority_verified_on: contact.verified_on }, facts, today, await permits(ctx, memberId, contact, 'general_medical'));
    let basis: 'consent' | 'authority' | 'emergency' | 'none' = answer.basis;
    let words = `May discuss care: ${answer.yes ? 'yes' : 'no'}, ${answer.why}.`;
    const held = Boolean(member.safety_hold) && !contact.outside_safety_hold;
    if (!answer.yes && contact.may_schedule && !held && !contactProblem(contact, today)) words += ' May make appointments.';
    // A limit on some topics only: the topics stand with the member's documents, because naming them here would tell what they are.
    if (answer.yes && limits.some((l) => isAbout(l, { contactId: contact.id, name: fullName(contact) }))) words += ' The member asked us not to share some topics with them: see Documents.';
    // Calling somebody in an emergency needs no permission; it is said first, and is no warning.
    if (contact.emergency && !answer.yes && !held) { basis = 'emergency'; words = `Call in an emergency. ${words}`; }
    out.set(contact.id, { basis, words });
  }
  return out;
}

/** Of the sensitive Episodes a grant names, those the member's permission on file covers today. A withdrawn permission ends the access. */
async function sensitiveAllowed(agency: AgencyRow, grant: GrantRow, contact: ContactRow): Promise<string[]> {
  if (grant.basis !== 'member_choice' || !grant.episodes?.length) return [];
  const sensitive = await sensitiveEpisodes(agency.id, grant.member_id);
  const ctx = portalCtx(agency, 'Member website');
  const out: string[] = [];
  for (const id of grant.episodes) {
    const info = sensitive.get(id);
    if (!info || info.never) continue;
    const answers = await Promise.all(info.categories.map((c) => permits(ctx, grant.member_id, contact, c)));
    if (answers.every(Boolean)) out.push(id);
  }
  return out;
}
const hashToken = (token: string) => createHash('sha256').update(`portal:${token}`).digest('hex');
const clip = (value: unknown, max: number) => String(value ?? '').trim().slice(0, max);

export interface MemberRow extends MemberFacts {
  agency_id: string; first_name: string; last_name: string; preferred_name: string | null; phone: string | null; email: string | null;
  care_manager_id: string | null; backup_care_manager_id: string | null; safe_phone: string | null; unsafe_to_text: boolean | null; discreet_notices: boolean | null; staff_assisted: boolean | null; notices_off: string[] | null; ok_voicemail: boolean | null; ok_text: boolean | null; ok_email: boolean | null; ok_mail: boolean | null;
  quiet_start: string | null; quiet_end: string | null; spoken_language: string | null; written_language: string | null; preferred_contact: string | null; best_time: string | null;
}
const MEMBER_COLUMNS = `id, agency_id, first_name, last_name, preferred_name, date_of_birth::text as date_of_birth, coalesce(safety_hold, false) as safety_hold, coalesce(is_minor_consent, false) as is_minor_consent, emancipated_basis, emancipated_on::text as emancipated_on,
  phone, email, care_manager_id, backup_care_manager_id, safe_phone, unsafe_to_text, discreet_notices, staff_assisted, notices_off, ok_voicemail, ok_text, ok_email, ok_mail, quiet_start::text as quiet_start, quiet_end::text as quiet_end, spoken_language, written_language, preferred_contact, best_time`;

export async function loadMember(agencyId: string, id: string): Promise<MemberRow | null> {
  if (!isUuid(id)) return null;
  const [row] = await query<MemberRow>(`select ${MEMBER_COLUMNS} from o_member where agency_id = $1 and id = $2 and deleted_at is null`, [agencyId, id]);
  return row ?? null;
}
export const displayName = (member: Pick<MemberRow, 'first_name' | 'last_name' | 'preferred_name'>) => `${member.preferred_name?.trim() || member.first_name} ${member.last_name}`.trim();

const CONTACT_COLUMNS = `id, member_id, first_name, last_name, relationship, email, coalesce(is_guardian, false) as is_guardian, coalesce(may_discuss, false) as may_discuss, coalesce(may_schedule, false) as may_schedule,
  coalesce(may_receive_messages, false) as may_receive_messages, coalesce(may_sign, false) as may_sign, authority_basis, valid_from::text as valid_from, valid_until::text as valid_until, revoked_on::text as revoked_on, (deleted_at is not null) as deleted, ${helperLimitedSql('o_member_contact')} as limited`;
export interface ContactRow extends ContactFacts { first_name: string; last_name: string; relationship: string | null; email: string | null; authority_basis: string | null }

const GRANT_COLUMNS = `g.id, g.member_id, g.contact_id, g.account_id, g.scopes, g.basis, g.starts_on::text as starts_on, g.expires_on::text as expires_on, g.revoked_at, g.revoked_by_name, g.revoked_reason, g.created_by_name, g.created_at,
  g.episodes, g.proof, g.checked_by, g.checked_by_name, g.approved_at, g.approved_by_name`;
export interface GrantRow extends GrantFacts { revoked_by_name: string | null; revoked_reason: string | null; created_by_name: string; created_at: Date; episodes: string[]; proof: string | null; checked_by: string | null; checked_by_name: string | null; approved_at: Date | null; approved_by_name: string | null }

export interface AccountRow {
  id: string; agency_id: string; user_id: string; kind: 'member' | 'helper'; member_id: string | null; contact_name: string | null; status: string; lang: string;
  enrolled_channel: string | null; identity_method: string | null; enrolled_by_name: string | null; terms_version: string | null; terms_accepted_at: Date | null; contact_confirmed_at?: Date | null;
  last_seen_at: Date | null; closed_at: Date | null; closed_reason: string | null; created_at: Date;
}

/** A stand-in "who did it" for record changes made from the member app. The history shows the name given here. */
export function portalCtx(agency: AgencyRow, name: string, ip = '', responsibleUserId?: string | null, permissions: string[] = []): Ctx {
  const set = new Set(permissions);
  return { from: name, user: { id: responsibleUserId || 'system', name, email: '' }, agency, membership: { id: '', role_id: '', team_id: null, title: null, credentials: null, preferences: {} }, role: { id: '', key: 'system', name, record_access: 'all' }, permissions: set, can: (p) => set.has(p), ip, userAgent: 'member website' };
}

export async function logEvent(entry: { agencyId: string; memberId?: string | null; accountId?: string | null; actorKind: 'member' | 'helper' | 'staff' | 'system'; actorName?: string | null; action: string; detail?: Record<string, unknown> }): Promise<void> {
  await query(`insert into portal_event (agency_id, member_id, account_id, actor_kind, actor_name, action, detail, at) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [entry.agencyId, entry.memberId ?? null, entry.accountId ?? null, entry.actorKind, entry.actorName ?? null, entry.action, JSON.stringify(entry.detail ?? {}), now()]);
}

// ---------- Who is signed in, and for whom they are acting ----------

export interface Person { member_id: string; name: string; self: boolean; scopes: Scope[]; grant_id: string | null }

/** Everything one request needs to know about the person using the member app. */
export interface View {
  agency: AgencyRow;
  settings: PortalSettings;
  /** Null in a staff preview. */
  account: AccountRow | null;
  user: SessionUser | null;
  member: MemberRow;
  viewer: Viewer;
  self: boolean;
  scopes: Scope[];
  people: Person[];
  /** The person's accounts at other organizations, kept apart; each is opened by its own name (PORT-231). */
  places?: Array<{ id: string; name: string }>;
  today: string;
  actorName: string;
  ip: string;
  preview: boolean;
  /** The language the screen is set to. */
  lang: 'en' | 'es';
  /** What the check answered while this request was served, with its reasons; kept when it ends (visibility.ts). */
  seen?: Tally;
  /** Set when a connected app asks, so that the answers are kept under that door. */
  door?: Door;
}
const views = new WeakMap<FastifyRequest, View>();
/** The view this request worked with, if it had one. */
export const viewOn = (request: FastifyRequest): View | undefined => views.get(request);
/** Called as each answer leaves: keeps what was shown and refused, and why. */
export async function keepSeen(request: FastifyRequest): Promise<void> {
  const v = views.get(request); if (!v?.seen?.size || v.preview) return;
  await keepTally(v.agency.id, v.member.id, { key: v.account?.id ?? 'member', name: v.actorName }, v.seen);
}

export async function grantsForAccount(agencyId: string, accountId: string): Promise<Array<{ grant: GrantRow; contact: ContactRow | null; member: MemberRow | null }>> {
  const grants = await query<GrantRow>(`select ${GRANT_COLUMNS} from portal_grant g where g.agency_id = $1 and g.account_id = $2 order by g.created_at`, [agencyId, accountId]);
  const out: Array<{ grant: GrantRow; contact: ContactRow | null; member: MemberRow | null }> = [];
  for (const grant of grants) {
    const [contact] = await query<ContactRow>(`select ${CONTACT_COLUMNS} from o_member_contact where agency_id = $1 and id = $2`, [agencyId, grant.contact_id]);
    out.push({ grant, contact: contact ?? null, member: await loadMember(agencyId, grant.member_id) });
  }
  return out;
}

/**
 * Resolves the session for a member-app request. A person with no member-app account is refused here, so a staff
 * sign-in on its own never opens member data through these routes.
 */
export async function requireView(request: FastifyRequest): Promise<View> {
  const view = await across('member-website', () => viewOf(request)); await refuseWhileReadOnly(request, view.agency.id);
  view.seen = views.get(request)?.seen ?? new Map(); views.set(request, view);
  enterAgency(view.agency.id); nameInLog(request, view.agency.id, view.viewer.kind === 'member' ? view.viewer.memberId : view.viewer.accountId);
  // The member reads their own records, tagged or not. A helper, and staff looking at the page, never do.
  if (view.viewer.kind === 'member') enterTags(view.member.id, TAG_KEYS);
  return view;
}
/** The same view for an app this person connected: their account, for the one member the connection is about (PORT-242). */
export async function viewOfConnection(agencyId: string, accountId: string, memberId: string, from: { ip: string; lang?: unknown }): Promise<View> {
  const accounts = await query<AccountRow & { agency: AgencyRow }>(`select pa.*, row_to_json(a) as agency from portal_account pa join agency a on a.id = pa.agency_id where pa.agency_id = $1 and pa.id = $2 and pa.status = 'active'`, [agencyId, accountId]);
  const [user] = accounts.length ? await query<SessionUser>(`select id, name, email from "user" where id = $1`, [accounts[0]!.user_id]) : []; if (!user) throw neutral();
  const view = await viewFor(user, accounts, { member: memberId, lang: from.lang, ip: from.ip }); if (view.member.id !== memberId) throw neutral();
  view.door = 'app'; view.seen = new Map(); if (view.viewer.kind === 'member') enterTags(view.member.id, TAG_KEYS); return view;
}
async function viewOf(request: FastifyRequest): Promise<View> {
  const user = await requireUser(request);
  if (onlyFor(await factOf(request.staff!.sessionId))) throw new HttpError(403, 'sso_elsewhere', 'Sign in with your own password or passkey to open the member website.');
  const wantedAccount = request.headers['x-portal-account'];
  const accounts = await query<AccountRow & { agency: AgencyRow }>(
    `select pa.*, row_to_json(a) as agency from portal_account pa join agency a on a.id = pa.agency_id where pa.user_id = $1 and pa.status = 'active' order by pa.created_at`, [user.id]);
  const account = accounts.find((a) => a.id === wantedAccount) ?? accounts[0]; if (account) request.outsider = { agencyId: account.agency.id, id: user.id, name: user.name, kind: 'member website' };
  return viewFor(user, accounts, { account: wantedAccount, member: request.headers['x-portal-member'], lang: request.headers['x-language'], ip: request.ip, signedIn: (agency) => { request.outsider = { agencyId: agency.id, id: user.id, name: user.name, kind: 'member website' }; } });
}
async function viewFor(user: SessionUser, accounts: Array<AccountRow & { agency: AgencyRow }>, from: { account?: unknown; member?: unknown; lang?: unknown; ip: string; signedIn?: (agency: AgencyRow) => void }): Promise<View> {
  const account = accounts.find((a) => a.id === from.account) ?? accounts[0];
  if (!account) throw new HttpError(403, 'no_portal_account', 'This sign-in is not set up for the member website. Please call your care team.');
  const agency = account.agency; from.signedIn?.(agency);
  if (agency.status === 'suspended' || !agencyHas(agency, 'portal')) throw notAvailable();
  const today = todayIn(agency.timezone);

  const people: Person[] = [];
  let own: MemberRow | null = null;
  if (account.kind === 'member' && account.member_id) {
    own = await loadMember(agency.id, account.member_id);
    if (own) people.push({ member_id: own.id, name: displayName(own), self: true, scopes: shownOf(agency, SCOPES), grant_id: null });
  }
  const helping = await grantsForAccount(agency.id, account.id);
  const usable = new Map<string, { grant: GrantRow; contact: ContactRow; member: MemberRow; scopes: Scope[] }>();
  for (const { grant, contact, member } of helping) {
    if (!contact || !member || member.id === own?.id) continue;
    const scopes = effectiveScopes(grant, contact, member, today);
    if (!scopes.length) continue;
    grant.sensitive_ok = await sensitiveAllowed(agency, grant, contact);
    usable.set(member.id, { grant, contact, member, scopes });
    people.push({ member_id: member.id, name: displayName(member), self: false, scopes: shownOf(agency, scopes), grant_id: grant.id });
  }

  const wantedMember = from.member;
  const screen = from.lang;
  const lang = (screen === 'es' || screen === 'en' ? screen : account.lang) === 'es' && spanishIn('site', agency.id) ? 'es' as const : 'en' as const;
  const places = accounts.map((a) => ({ id: a.id, name: a.agency.name }));
  const base = { agency, settings: portalSettings(agency), account, user, today, actorName: user.name, ip: from.ip, preview: false, people, lang, places };
  if (isUuid(wantedMember) && wantedMember !== own?.id) {
    const found = usable.get(wantedMember);
    // The same answer whether the grant ended, was taken back, is on hold or never existed.
    if (!found) {
      await logEvent({ agencyId: agency.id, memberId: wantedMember, accountId: account.id, actorKind: 'helper', actorName: user.name, action: 'refused', detail: { reason: 'no_usable_grant' } });
      throw neutral();
    }
    const theirs = await forMember(agency, found.member.id);
    return { ...base, agency: theirs, settings: portalSettings(theirs), member: found.member, viewer: { kind: 'helper', accountId: account.id, grant: found.grant, contact: found.contact }, self: false, scopes: shownOf(theirs, found.scopes) };
  }
  if (own) {
    const theirs = await forMember(agency, own.id);
    return { ...base, agency: theirs, settings: portalSettings(theirs), member: own, viewer: { kind: 'member', memberId: own.id }, self: true, scopes: shownOf(theirs, SCOPES) };
  }
  const first = [...usable.values()][0];
  if (!first) throw neutral();
  const theirs = await forMember(agency, first.member.id);
  return { ...base, agency: theirs, settings: portalSettings(theirs), member: first.member, viewer: { kind: 'helper', accountId: account.id, grant: first.grant, contact: first.contact }, self: false, scopes: shownOf(theirs, first.scopes) };
}

/** A helper whose access a second person has not approved yet. Said plainly, and only when approval is the one thing missing. */
async function awaitingApproval(userId: string): Promise<boolean> {
  const rows = await queryAs('member-website', `select 1 from portal_account pa
    join portal_grant g on g.agency_id = pa.agency_id and g.account_id = pa.id and g.revoked_at is null and g.approved_at is null
    join o_member m on m.agency_id = g.agency_id and m.id = g.member_id and m.deleted_at is null
   where pa.user_id = $1 and pa.status = 'active' and g.expires_on > agency_day(pa.agency_id, $2::timestamptz)
     and coalesce(m.safety_hold, false) = false and coalesce(m.is_minor_consent, false) = false limit 1`, [userId, now()]);
  return rows.length > 0;
}

export async function acceptTerms(view: View) {
  noPreview(view);
  const account = view.account!; const version = view.settings.terms_version;
  await query(`update portal_account set terms_version = $2, terms_accepted_at = $3 where id = $1`, [account.id, version, now()]);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: account.id, actorKind: actorKind(view), actorName: view.actorName, action: 'terms_accepted', detail: { terms_version: version } });
  return { ok: true };
}

export async function confirmContact(view: View) {
  noPreview(view);
  if (!view.self) throw neutral();
  await query(`update portal_account set contact_confirmed_at = $2 where id = $1`, [view.account!.id, now()]);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'contact_choices_confirmed', detail: {} });
  return { ok: true };
}

/** A helper with an account but nobody to help right now still gets a calm screen, not an error page. */
export async function describeMe(request: FastifyRequest) {
  let view: View;
  try { view = await requireView(request); }
  catch (error) {
    if (error instanceof HttpError && error.code === 'nothing_to_show' && !isUuid(request.headers['x-portal-member'])) {
      const user = await requireUser(request); enterWay('sign-in'); // signed in, and nothing here is theirs: an answer, not a refusal
      return { signed_in: true, name: user.name, nothing: true, message: NEUTRAL, waiting: await awaitingApproval(user.id), people: [], acting: null };
    }
    throw error;
  }
  const account = view.account!;
  if (!account.last_seen_at || now().getTime() - new Date(account.last_seen_at).getTime() > 5 * 60_000) await query(`update portal_account set last_seen_at = $2 where id = $1`, [account.id, now()]);
  return {
    /** Only this agency: when it is everybody, the notice at the top says it already (PublicService). */
    read_only: !(await switchedOff('read_only', null)) && Boolean(await switchedOff('read_only', view.agency.id)),
    typed_key: typedKey(account.user_id!), signed_in: true, nothing: false, name: view.actorName, kind: account.kind, lang: account.lang,
    agency: { slug: view.agency.slug, timezone: view.agency.timezone, name: view.agency.name, logo: (view.agency.branding as { logoUrl?: string | null } | null)?.logoUrl ?? null, logo_named: view.agency.branding?.logoNamed === true, phone: view.agency.phone, color: view.agency.branding?.primaryColor ?? null, icon: view.agency.branding?.iconUrl || null },
    places: (view.places?.length ?? 0) > 1 ? view.places : [], place: view.account!.id,
    people: view.people, acting: { member_id: view.member.id, name: displayName(view.member), self: view.self, scopes: view.scopes },
    labels: Object.fromEntries(Object.entries(view.settings.labels ?? {}).map(([part, l]) => [part, (view.lang === 'es' ? (spanishApproved(view.settings) ? l.es : null) : l.en)?.trim() || null]).filter(([, v]) => v)),
    privacy_notice: (view.lang === 'es' && view.settings.privacy_notice_es) || view.settings.privacy_notice || null, response_time_text: view.settings.response_time_text, refills: view.settings.refills,
    // A newer version of the terms than the one this person accepted is shown again (PORT-022).
    terms_due: Boolean(account.terms_version) && account.terms_version !== view.settings.terms_version,
    // Spanish readers see the Spanish words or nothing: no English is put in front of them as the agency’s welcome.
    welcome_text: (view.lang === 'es' ? (spanishApproved(view.settings) ? view.settings.welcome_text_es : null) : view.settings.welcome_text) || null,
    /** The Spanish about a member's rights that a named person read. A real agency shows only those words; made-up records see everything. */
    rights_spanish: spanishIn('rights', view.agency.id),
    confirm_contact: view.self && !account.contact_confirmed_at,
    is_adult: !view.self ? null : memberMayHaveAccount(view.member.date_of_birth, view.today, 18),
    // The Bills tab is offered only where the agency bills members at all.
    billing: await (await import('../billing/portal-billing.js')).memberSeesBills(view),
  };
}

/** The parts this person may open, less what the agency does not show. */
/** A part is left out for a member when every program they are in leaves it out (PORT-232). */
export async function forMember(agency: AgencyRow, memberId: string): Promise<AgencyRow> {
  const by = portalSettings(agency).hidden_by_program ?? {};
  if (!Object.values(by).some((parts) => parts.length)) return agency;
  const programs = await query<{ id: string }>(`select distinct program_id as id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and program_id is not null and stage is distinct from 'closed'`, [agency.id, memberId]);
  const [first, ...rest] = programs.map((p) => by[p.id] ?? []);
  const off = (first ?? []).filter((part) => rest.every((r) => r.includes(part)));
  return off.length ? { ...agency, settings: { ...agency.settings, portal: { ...(agency.settings?.portal as object), hidden: [...new Set([...portalSettings(agency).hidden, ...off])] } } } : agency;
}
const shownOf = (agency: Pick<AgencyRow, 'settings'>, scopes: readonly Scope[]): Scope[] => { const hidden = portalSettings(agency).hidden; return scopes.filter((s) => !hidden.includes(s)); };
export function allowed(view: Pick<View, 'agency' | 'viewer' | 'today' | 'seen' | 'door'> & { member: MemberFacts }, item: Item, door: Door = view.door ?? 'website'): Decision {
  const d: Decision = item.scope && portalSettings(view.agency).hidden.includes(item.scope) ? { allow: false, reason: 'not_shown' } : decide(view.viewer, view.member, item, view.today);
  return view.seen ? count(view.seen, door, item, d) : d;
}
/** For one named thing a person asked for. A refusal is logged with its reason and answered with the neutral message. */
export async function assertAllowed(view: View, item: Item, what: string): Promise<void> {
  const decision = allowed(view, item);
  if (decision.allow) return;
  if (!view.preview) await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: view.self ? 'member' : 'helper', actorName: view.actorName, action: 'refused', detail: { what, reason: decision.reason } });
  throw neutral();
}
/** What a helper's access covers by Episode (modules/members/episode-privacy.ts). Every item that belongs to one is asked through decide(). */
export async function episodeRules(view: View) {
  const sensitive = view.self ? null : await sensitiveEpisodes(view.agency.id, view.member.id);
  const see = (scope: Scope, ...ids: Array<string | null | undefined>) => allowed(view, { scope }).allow
    && ids.every((id) => !id || allowed(view, { scope, episodeId: id, episodeSensitive: Boolean(sensitive?.has(id)) }).allow);
  return { see };
}
/** The two facts decide() asks about the Episode of one item, so a refusal is logged with its true reason. */
export async function episodeItem(view: View, episodeId: string | null | undefined): Promise<Pick<Item, 'episodeId' | 'episodeSensitive'>> {
  if (!episodeId || view.self) return {};
  return { episodeId, episodeSensitive: (await sensitiveEpisodes(view.agency.id, view.member.id)).has(episodeId) };
}
const actorKind = (view: View): 'member' | 'helper' => (view.self ? 'member' : 'helper');
export const noPreview = (view: View) => { if (view.preview) throw badRequest('The preview is read-only.'); };

/** A follow-up for the care team. One task, assigned to the member's care manager when there is one. */
export async function followUp(view: Pick<View, 'agency' | 'member' | 'actorName' | 'self' | 'ip'>, subject: string, detail: string, type: 'follow_up' | 'call' = 'follow_up', key?: string, fallback?: string | null, to?: string | null, again?: string | null): Promise<string | null> {
  // "queue:<id>" puts the task in a team's queue, for whoever of them takes it.
  const queue = to?.startsWith('queue:') ? to.slice(6) : null;
  try {
    const who = view.self ? 'the member' : `${view.actorName} (helper) for the member`;
    if (key) { const [open] = await query<{ id: string }>(`select id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled') limit 1`, [view.agency.id, key]); if (open) {
      // Asked again while the task is open: one task, and new words are added to it.
      if (again?.trim()) { const system = portalCtx(view.agency, 'Member (member website)', view.ip, view.member.care_manager_id); const task = await getRecord(system, 'task', open.id, { system: true }); const said = again.trim().slice(0, 1000); if (!String(task.description ?? '').includes(said)) await updateRecord(system, 'task', open.id, { description_rich: `${String(task.description_rich ?? '') || taskLines([String(task.description ?? '')])}${taskLines([[`Asked again by ${who}`, said]])}` }, { system: true }); }
      return open.id;
    } }
    const facts = type === 'call' ? await callFacts(view.agency.id, view.member.id) : [];
    const ctx = portalCtx(view.agency, view.self ? 'Member (member website)' : `${view.actorName} (entered by proxy, member website)`, view.ip, view.member.care_manager_id);
    const task = await createRecord(ctx, 'task', {
      subject: subject.slice(0, 200), type, status: 'open', priority: 'normal', member_id: view.member.id, assignee_id: queue ? null : to ?? view.member.care_manager_id ?? view.member.backup_care_manager_id ?? fallback ?? null, ...(queue ? { queue_id: queue } : {}),
      due_date: view.agency ? todayIn(view.agency.timezone) : null, description_rich: taskLines([detail, ...facts, view.self ? 'Entered by the member on the member website.' : `Entered by ${view.actorName} (helper) for the member on the member website. Not verified.`]), source: 'Member website', ...(key ? { source_key: key } : {}),
    }, { system: true });
    return task.id;
  } catch (error) { console.error('Member website: could not create the follow-up task', error); return null; }
}

/** A person who cannot read the electronic documents terms, and whose device cannot read them aloud, asks to hear them (PORT-105). */
/** Somebody whose language the website does not show asks to be called in it (NFR-183). The task gives their spoken language and whether they need an interpreter. */
export async function askLanguageCall(view: View) {
  noPreview(view);
  const task = await followUp(view, 'Call the member in their language', 'The member asked for a call because a page is in English only.', 'call', `language_call:${view.member.id}`);
  if (!task) throw conflict(view.lang === 'es' ? 'No pudimos enviarlo. Llame a su equipo de atención.' : 'We could not send this. Please call your care team.');
  return { ok: true };
}
export async function askTermsCall(view: View) {
  noPreview(view);
  const task = await followUp(view, 'Call the member about electronic documents', `The member asked to hear the electronic document terms in ${view.lang === 'es' ? 'Spanish' : 'English'}.`, 'call', `terms_call:${view.member.id}`);
  if (!task) throw conflict(view.lang === 'es' ? 'No pudimos enviarlo. Llame a su equipo de atención.' : 'We could not send this. Please call your care team.');
  return { ok: true };
}

// ---------- To-dos ----------

/** The staff work a to-do can ask for: check what was sent, call the member, act on a change they reported, reach them
 *  because it is overdue. Each has one open task, and it closes when the to-do moves past it. */
type TodoWork = 'check' | 'call' | 'change' | 'overdue' | 'ask';
/** A step from the care plan is named by what it says; the member stands beside the task. */
export const askSubject = (question: string): string => `Ask about “${clip(question, 160).replace(/\.$/, '')}”`;
const todoKey = (id: string, work: TodoWork) => (work === 'overdue' ? `todo_overdue:${id}` : `todo:${id}:${work}`);
async function closeTodoWork(ctx: Ctx, todoId: string, work: readonly TodoWork[]): Promise<void> {
  for (const one of work) await closeTask(ctx, todoKey(todoId, one));
}
const ALL_TODO_WORK = ['check', 'call', 'change', 'overdue', 'ask'] as const;

/** The member's own number or email, only when somebody confirmed it is theirs. Anything else is not a fact we show back (PORT-079). */
export async function verifiedFact(agencyId: string, memberId: string, fact: TodoFact): Promise<string | null> {
  const person = await loadPerson(agencyId, 'member', memberId);
  if (!person) return null;
  const channel = fact === 'phone' ? 'sms' : 'email';
  const address = addressOf(person, channel);
  return address && (await addressState(agencyId, channel, address, { object: 'member', id: memberId })).verified ? (fact === 'phone' ? person.phone : person.email) : null;
}

/** An open or returned to-do that has passed its due date gets exactly one staff follow-up with the reason "overdue", however
 *  often this runs. To-dos in any other state get none. No reply is never recorded as a decline. */
export async function flagOverdueTodos(): Promise<number> {
  const due = await query<{ id: string; agency_id: string; member_id: string; title: string; due_on: string; created_by: string }>(
    `select t.id, t.agency_id, t.member_id, t.title, t.due_on::text as due_on, t.created_by from portal_todo t join agency a on a.id = t.agency_id
      where t.status in ('open', 'returned') and t.due_on is not null and t.overdue_task_id is null and t.due_on < agency_day(t.agency_id, $1::timestamptz) limit 500`, [now()]);
  let made = 0;
  for (const todo of due) await inAgency(todo.agency_id, async () => {
    const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [todo.agency_id]);
    const member = agency ? await loadMember(agency.id, todo.member_id) : null;
    if (!agency || !member) return;
    const ctx = portalCtx(agency, 'Member website', '', member.care_manager_id);
    const task = await createRecord(ctx, 'task', {
      subject: `Reach the member about the overdue to-do “${todo.title}”`.slice(0, 200), type: 'follow_up', status: 'open', priority: 'normal', member_id: member.id, assignee_id: member.care_manager_id ?? member.backup_care_manager_id ?? todo.created_by,
      due_date: todayIn(agency.timezone), description: `It was due ${usDays(String(todo.due_on))} and has no answer. That is not a no: try to reach them another way.`, source: 'Member website', source_key: todoKey(todo.id, 'overdue'),
    }, { system: true });
    const claimed = await query(`update portal_todo set overdue_task_id = $2 where id = $1 and overdue_task_id is null returning id`, [todo.id, task.id]);
    if (claimed.length) made += 1;
  });
  return made;
}

export interface TodoRow {
  id: string; agency_id: string; member_id: string; kind: string; title: string; detail: string | null; question: string | null; due_on: string | null; status: string; only_member: boolean;
  /** The approved Spanish of the template it was made from. Empty for wording staff typed. */ spanish: { title: string; question: string | null; detail: string | null } | null;
  response: { text?: string; choice?: string; category?: UploadCategory; file?: { name: string; mime: string; size: number; sha256: string; document_id?: string | null }; /** Finished by staff with the member. */ method?: 'in_person' | 'phone'; present?: string } | null;
  responded_at: Date | null; responded_as: string | null; responded_name: string | null; verified_by_name: string | null; verified_at: Date | null; return_reason: string | null; cancel_reason: string | null;
  episode_id: string | null; fact: TodoFact | null; source_task_id: string | null; notice: TodoNotice | null; call_requested_at: Date | null; task_id: string | null; created_by: string; created_by_name: string; created_at: Date; updated_at: Date;
}
const TODO_COLUMNS = `id, agency_id, member_id, kind, title, detail, question, due_on::text as due_on, status, only_member, spanish, response, responded_at, responded_as, responded_name, verified_by_name, verified_at, return_reason, cancel_reason, call_requested_at, task_id, created_by, created_by_name, created_at, updated_at, notice, episode_id, fact, source_task_id`;

export const memberTodos = (agencyId: string, memberId: string) => query<TodoRow>(`select ${TODO_COLUMNS} from portal_todo where agency_id = $1 and member_id = $2 order by created_at desc`, [agencyId, memberId]);

/** What a member or helper is shown of a to-do. Staff-only fields (who verified, task links) stay out. */
/** What a to-do asks the person to confirm, so that the page can show it: nobody is asked to agree to what they cannot see. */
const thingOf = (todo: TodoRow): 'address' | 'phone' | 'email' | 'privacy_notice' | null => {
  const standard = (key: string) => STANDARD_TODOS.some((s) => s.key === key && s.kind === todo.kind && s.en.title === todo.title);
  if (standard('privacy_notice')) return 'privacy_notice';
  if (todo.kind !== 'confirm') return null;
  return todo.fact ?? (standard('address') ? 'address' : standard('phone') ? 'phone' : null);
};

const presentTodo = (lang: 'en' | 'es') => (todo: TodoRow) => ({
  shows: thingOf(todo),
  id: todo.id, source: 'todo' as const, kind: todo.kind, ...(lang === 'es' && todo.spanish ? todo.spanish : { title: todo.title, detail: todo.detail, question: todo.question }), not_translated: lang === 'es' && !todo.spanish, due_on: todo.due_on, status: todo.status,
  return_reason: todo.status === 'returned' ? todo.return_reason : null, only_you: todo.only_member,
  sent: todo.response ? { text: todo.response.text ?? null, choice: todo.response.choice ?? null, file_name: todo.response.file?.name ?? null, category: todo.response.category ?? null, at: todo.responded_at, by: todo.responded_as } : null,
});

export async function listTodos(view: View) {
  const rules = await episodeRules(view);
  const todos = visibleTodos(view.viewer, view.member, await memberTodos(view.agency.id, view.member.id), view.today).filter((t) => rules.see('todos', t.episode_id));
  const recent = now().getTime() - 30 * 86_400_000;
  return {
    open: todos.filter(todoIsOpen).map(presentTodo(view.lang)),
    waiting: todos.filter((t) => t.status === 'call_requested').map(presentTodo(view.lang)),
    // What the care team gave the member to read stays here to open again, read or not (PORT-176).
    reading: todos.filter((t) => t.kind === 'review' && t.status !== 'cancelled' && t.title !== STANDARD_TODOS.find((s) => s.key === 'privacy_notice')!.en.title).map(presentTodo(view.lang)),
    sent: todos.filter((t) => (t.status === 'reported' || t.status === 'verified' || t.status === 'done') && new Date(t.responded_at ?? t.updated_at).getTime() > recent).map(presentTodo(view.lang)),
  };
}

/** One to-do, for its own page. One that was answered still opens, so that a person can see what was sent. */
export async function getTodo(view: View, id: string) {
  const todo = await todoFor(view, id);
  // Shown to the member only, and read again each time: a number that is no longer confirmed is no longer shown.
  return { ...presentTodo(view.lang)(todo), known: todo.fact && view.self ? await verifiedFact(view.agency.id, view.member.id, todo.fact) : null };
}

export async function assertCanRespond(view: View, id: string): Promise<void> {
  noPreview(view);
  if (!todoCanRespond(await todoFor(view, id))) throw conflict('This was already sent. Your care team will check it.');
}

async function todoFor(view: View, id: string): Promise<TodoRow> {
  if (!isUuid(id)) throw neutral();
  const [todo] = await query<TodoRow>(`select ${TODO_COLUMNS} from portal_todo where agency_id = $1 and id = $2`, [view.agency.id, id]);
  // A to-do the viewer may not see answers exactly like one that does not exist.
  if (!todo || todo.status === 'cancelled') throw neutral();
  const own = todoDecision(view.viewer, view.member, todo, view.today);
  const decision = own.allow && !(await episodeRules(view)).see('todos', todo.episode_id) ? { allow: false as const, reason: 'outside_episode' as const } : own;
  if (!decision.allow) {
    await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actorKind(view), actorName: view.actorName, action: 'refused', detail: { what: 'todo', id, reason: decision.reason } });
    throw neutral();
  }
  return todo;
}

/** What a file sent for a to-do is filed with: the request it answers and its Episode. */
export const uploadAbout = async (view: View, id: string) => { const t = await todoFor(view, id); return { asked: t.title, episodeId: t.episode_id }; };

export async function respondTodo(view: View, id: string, input: { text?: string | null; choice?: string | null; category?: UploadCategory; file?: NonNullable<TodoRow['response']>['file'] }) {
  noPreview(view);
  const todo = await todoFor(view, id);
  if (!todoCanRespond(todo)) throw conflict('This was already sent. Your care team will check it.');
  const problem = responseProblem(todo.kind, { text: input.text, choice: input.choice, hasFile: Boolean(input.file) });
  if (problem) throw badRequest(problem);
  const response = { text: clip(input.text, 4000) || undefined, choice: input.choice || undefined, category: input.category, file: input.file };
  const at = now();
  await query(`update portal_todo set status = 'reported', response = $3, responded_at = $4, responded_account_id = $5, responded_as = $6, responded_name = $7, return_reason = null, updated_at = $4 where id = $1 and agency_id = $2`,
    [todo.id, view.agency.id, JSON.stringify(response), at, view.account?.id ?? null, actorKind(view), view.actorName]);
  if (todo.source_task_id) await onSourceTask(view.agency.id, todo.source_task_id, `Member reported, not verified: “${todo.title}”`, [response.choice, response.text, response.file ? `File: ${response.file.name}` : null].filter(Boolean).join(' · '), null, response.file?.document_id);
  // Answering settles the call and the chase. What was sent then reaches a person: "needs change" at once (PORT-077),
  // an answer or a file to be checked. Ticking "I have read this" leaves nothing to check.
  const staffSide = portalCtx(view.agency, view.self ? 'Member (member website)' : `${view.actorName} (entered by proxy, member website)`, view.ip, view.member.care_manager_id);
  await closeTodoWork(staffSide, todo.id, ['call', 'overdue', 'ask']);
  if (todo.kind === 'confirm' && input.choice === 'needs_change') await followUp(view, `Update what the member says changed: “${todo.title}”`, `Reported: ${response.text ?? ''}`, 'follow_up', todoKey(todo.id, 'change'), todo.created_by);
  else if (todo.kind === 'rsvp' && input.choice === 'change') await followUp(view, `Change what the member asked to change: “${todo.title}”`, `The member asked: ${response.text ?? ''}`, 'follow_up', todoKey(todo.id, 'change'), todo.created_by);
  else if (todo.kind !== 'review') await followUp(view, input.category === 'directive' ? 'Review and file the advance directive the member sent' : `Check what the member sent for “${todo.title}”`, 'Verify it on the member’s record, or return it with the reason.', 'follow_up', todoKey(todo.id, 'check'), todo.created_by === FROM_MEMBER ? null : todo.created_by);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actorKind(view), actorName: view.actorName, action: 'todo_responded', detail: { id: todo.id, kind: todo.kind } });
  return { ok: true, message: 'Sent. Your care team will check it.' };
}

const FROM_MEMBER = 'member';
const SENT_FILE: Record<UploadCategory, [string, string]> = {
  id: ['File sent: ID', 'Archivo enviado: identificación'], insurance: ['File sent: insurance card', 'Archivo enviado: tarjeta del seguro'], income: ['File sent: proof of income', 'Archivo enviado: comprobante de ingresos'],
  directive: ['File sent: advance directive', 'Archivo enviado: instrucciones anticipadas'], other: ['A file you sent', 'Un archivo que envió'],
};
export async function assertCanSendFile(view: View) { noPreview(view); await assertAllowed(view, { scope: 'documents' }, 'upload'); }
/** A file sent from Documents waits for staff exactly like one sent for a to-do: same queue, same review, same way back (PORT-154). */
export async function sentFileTodo(view: View, category: UploadCategory): Promise<string> {
  const [title, es] = SENT_FILE[category]; const at = now();
  const [row] = await query<{ id: string }>(
    `insert into portal_todo (agency_id, member_id, kind, title, status, only_member, spanish, created_by, created_by_name, created_at, updated_at) values ($1,$2,'upload',$3,'open',$4,$5,$6,$7,$8,$8) returning id`,
    [view.agency.id, view.member.id, title, view.member.is_minor_consent, JSON.stringify({ title: es, question: null, detail: null }), FROM_MEMBER, view.actorName, at]);
  return row!.id;
}

export async function callMeTodo(view: View, id: string) {
  noPreview(view);
  const todo = await todoFor(view, id);
  if (!todoCanRespond(todo)) throw conflict('This was already sent. Your care team will check it.');
  if (todo.status === 'call_requested') return { ok: true };
  const taskId = await followUp(view, `Call the member about “${todo.title}”`, 'The member asked for a call instead.', 'call', todoKey(todo.id, 'call'), todo.created_by);
  await query(`update portal_todo set status = 'call_requested', call_requested_at = $3, task_id = coalesce($4, task_id), updated_at = $3 where id = $1 and agency_id = $2`, [todo.id, view.agency.id, now(), taskId]);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actorKind(view), actorName: view.actorName, action: 'todo_call_requested', detail: { id: todo.id } });
  return { ok: true };
}

// ---------- Messages ----------

/** Whose messages these are: the member's own, or a helper's own. A helper never sees the member's. The messages themselves are the Inbox's (messaging/member-app.ts). */
const personOf = (view: View): AppPerson => {
  if (view.self) return { object: 'member', id: view.member.id, memberId: view.member.id };
  const contact = view.viewer.kind === 'helper' ? view.viewer.contact : null;
  if (!contact) throw neutral();
  return { object: 'member_contact', id: contact.id, memberId: view.member.id };
};

/** What a member may write about, when the agency turns topics on. The team that takes each one is set on the team inbox. */
export const MESSAGE_TOPICS = ['Care question', 'Appointment', 'Billing', 'Documents'] as const;
/** The conversations this person has here. A helper's own conversation that staff linked to an Episode outside the helper's access is left out. */
async function myMessages(view: View) {
  const rows = await appMessages(view.agency.id, personOf(view));
  if (view.self) return rows;
  const linked = await query<{ thread_id: string; episode_id: string }>(`select thread_id, record_id as episode_id from msg_thread_link where agency_id = $1 and object = 'episode' and thread_id = any($2::uuid[])`, [view.agency.id, [...new Set(rows.map((m) => m.thread_id))]]);
  const rules = await episodeRules(view);
  const closed = new Set(linked.filter((l) => !rules.see('messages', l.episode_id)).map((l) => l.thread_id));
  return rows.filter((m) => !closed.has(m.thread_id));
}
export const assertCanMessage = async (view: View) => { noPreview(view); await assertAllowed(view, { scope: 'messages' }, 'messages'); };

/** Who is away among those who answer, and until when, so that the member does not wait on an empty chair (PORT-165). */
async function away(agencyId: string, userIds: string[]) {
  const found = new Map<string, { name: string; until: string | null; cover: string | null }>();
  for (const id of userIds) {
    const ooo = (await userSetting(agencyId, id)).out_of_office;
    if (!isAway(ooo, now())) continue;
    const names = new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[id, ooo.coverUserId ?? '']])).map((u) => [u.id, u.name]));
    const first = (who?: string | null) => (who ? names.get(who)?.split(' ')[0] ?? null : null);
    found.set(id, { name: first(id) ?? '', until: ooo.until, cover: first(ooo.coverUserId) });
  }
  return found;
}

/** `proven`: the person showed recently enough that it is them. Without that, what a sensitive conversation says stays closed (COMM-097). */
export async function listMessages(view: View, proven = true) {
  await assertAllowed(view, { scope: 'messages' }, 'messages');
  const rows = await myMessages(view);
  const marks = new Map((view.account ? await query<{ thread_id: string; saved: boolean; hidden_at: Date | null }>(`select thread_id, saved, hidden_at from portal_thread_mark where account_id = $1 and agency_id = $2`, [view.account.id, view.agency.id]) : []).map((m) => [m.thread_id, m]));
  const gone = await away(view.agency.id, [...new Set(rows.flatMap((m) => (m.assignee_id ? [m.assignee_id] : [])))]);
  const threads = [...new Set(rows.map((m) => m.thread_id))].map((id) => {
    const mine = rows.filter((m) => m.thread_id === id); const last = mine[mine.length - 1]!; const mark = marks.get(id);
    return {
      id, locked: last.guarded && !proven, topic: last.guarded && !proven ? null : last.category && (MESSAGE_TOPICS as readonly string[]).includes(last.category) ? last.category : null, last_at: last.created_at, preview: last.guarded && !proven ? '' : last.body.slice(0, 120),
      from: { team: last.direction === 'out', name: last.direction === 'out' ? last.author_name.split(' ')[0] : last.author_name, user_id: last.direction === 'out' ? last.author_user_id : null }, unread: mine.filter((m) => m.direction === 'out' && !m.read_at).length, saved: mark?.saved === true,
      // Put away until something new is written in it.
      replies_off: Boolean(last.replies_off), hidden: Boolean(mark?.hidden_at && mark.hidden_at >= last.created_at), away: last.assignee_id ? gone.get(last.assignee_id) ?? null : null,
    };
  }).sort((a, b) => b.last_at.getTime() - a.last_at.getTime());
  // Staff appear by first name and what they are to the member.
  const roleOf = await teamRole(view);
  const support = view.preview ? null : await (await import('../crisis/crisis.js')).supportFor(view.agency, personOf(view).id);
  return {
    /** They wrote something that may mean danger: how to get help now stays on the page while the mark stands. */ support,
    can_write: view.preview || (await mayWrite(view.agency.id, personOf(view))), topics: view.settings.message_topics ? MESSAGE_TOPICS : [],
    threads: threads.map(({ from, ...x }) => ({ ...x, from: { team: from.team, name: from.name, role: roleOf(from.user_id) } })),
    messages: rows.filter((m) => proven || !m.guarded).map((m) => ({ id: m.id, thread_id: m.thread_id, from_team: m.direction === 'out', name: m.direction === 'out' ? m.author_name.split(' ')[0] : m.author_name, role: m.direction === 'out' ? roleOf(m.author_user_id) : null, body: m.body, at: m.created_at, unread: m.direction === 'out' && !m.read_at, files: m.attachments.map((a) => ({ id: a.id, name: a.name, mime: a.mime ?? null })) })),
    language_help: messagingSettings(view.agency).languageNotice,
    response_time_text: (view.lang === 'es' && spanishApproved(view.settings) && view.settings.response_time_text_es) || view.settings.response_time_text,
  };
}

export async function markThread(view: View, threadId: string, patch: { saved?: boolean; hidden?: boolean }) {
  await assertCanMessage(view);
  if (!view.account || !(await myMessages(view)).some((m) => m.thread_id === threadId)) throw notFound('Conversation');
  await query(
    `insert into portal_thread_mark (agency_id, account_id, thread_id, saved, hidden_at) values ($1,$2,$3,coalesce($4, false),$5)
     on conflict (account_id, thread_id) do update set saved = coalesce($4, portal_thread_mark.saved), hidden_at = case when $6 then $5 else portal_thread_mark.hidden_at end`,
    [view.agency.id, view.account.id, threadId, patch.saved ?? null, patch.hidden ? now() : null, patch.hidden !== undefined]);
  return { ok: true };
}

/** A file is opened only from a message this person can see. */
export async function messageFile(view: View, fileId: string, proven = true): Promise<{ name: string; mime: string; storage_key: string }> {
  await assertAllowed(view, { scope: 'messages' }, 'messages');
  const found = (await myMessages(view)).find((m) => m.attachments.some((a) => a.id === fileId)); const mine = Boolean(found);
  const [row] = mine ? await query<{ name: string; mime: string; storage_key: string }>(`select name, mime, storage_key from attachment where id = $1 and agency_id = $2 and deleted_at is null`, [fileId, view.agency.id]) : [];
  if (!row || !row.storage_key.startsWith('messaging') || (found!.guarded && !proven)) throw notFound('File');
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actorKind(view), actorName: view.actorName, action: 'message_file_opened', detail: { id: fileId } });
  return row;
}

/** Messages from the team not opened yet, one line per conversation with the time of the newest (COMM-240). It says who wrote, never what. */
export async function newMessageLines(view: View): Promise<Array<{ id: string; name: string; n: number; at: Date }>> {
  if (!allowed(view, { scope: 'messages' }).allow) return [];
  const lines = new Map<string, { id: string; name: string; n: number; at: Date }>();
  for (const m of await myMessages(view)) if (m.direction === 'out' && !m.read_at) lines.set(m.thread_id, { id: m.thread_id, name: m.author_name.split(' ')[0]!, n: (lines.get(m.thread_id)?.n ?? 0) + 1, at: m.created_at });
  return [...lines.values()];
}

export async function unreadMessages(view: View): Promise<number> {
  if (!allowed(view, { scope: 'messages' }).allow) return 0;
  return view.self ? appUnread(view.agency.id, personOf(view)) : (await myMessages(view)).filter((m) => m.direction === 'out' && !m.read_at).length;
}

/** "Call me instead" (COMM-101, 121): one call task while one is open, however often it is tapped. */
export async function callInstead(view: View, threadId?: string | null) {
  await assertCanMessage(view);
  if (threadId && !(await myMessages(view)).some((m) => m.thread_id === threadId)) throw notFound('Conversation');
  const made = await followUp(view, 'Call the member instead of writing', 'The member asked for a call on the Messages page.', 'call', `msg-call:${view.member.id}:${view.account?.id}`);
  if (!made) throw badRequest(view.lang === 'es' ? 'No pudimos pedir la llamada. Llame a su equipo de atención.' : 'We could not ask for the call. Please call your care team.');
  if (threadId) await addEvent(view.agency.id, threadId, `${view.self ? 'The member' : view.actorName} asked for a call instead.`, null);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actorKind(view), actorName: view.actorName, action: 'call_asked', detail: { thread_id: threadId ?? null } });
  return { ok: true };
}

export interface NewMessage { body: string; thread_id?: string | null; topic?: (typeof MESSAGE_TOPICS)[number] | null; uploads?: string[]; key?: string | null }
export async function sendMessage(view: View, input: NewMessage) {
  await assertCanMessage(view);
  const text = clip(input.body, 4000);
  const uploads = input.uploads ?? [];
  if (!text && !uploads.length) throw badRequest('Write a message first.');
  const key = input.key ? `${view.account?.id}:${input.key}` : null;
  const before = key ? await sentAlready(view.agency.id, key) : null;
  if (before) return { ok: true, id: before };
  // Every file is checked before a conversation is made, so a refused one leaves nothing half sent.
  const files: Array<Awaited<ReturnType<typeof takeForMessage>>> = [];
  for (const id of uploads) files.push(await takeForMessage(view, id));
  const id = await fromApp(view.agency.id, personOf(view), text || (view.lang === 'es' ? 'Archivo adjunto' : 'File attached'), {
    threadId: input.thread_id, category: input.thread_id || !view.settings.message_topics ? null : input.topic, key,
    files: async (threadId) => {
      const kept = [];
      for (const file of files) kept.push(await messageAttachment(view.agency.id, threadId, file));
      return kept;
    },
  });
  for (const file of files) await file.done();
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: actorKind(view), actorName: view.actorName, action: 'message_sent', detail: { id, files: files.length } });
  return { ok: true, id };
}

/** Kept where the Inbox keeps its own attachments, so staff open them from the message. */
async function messageAttachment(agencyId: string, threadId: string, file: { name: string; mime: string; size: number; bytes: Buffer }) {
  const [row] = await query<{ id: string }>(`insert into attachment (agency_id, object, record_id, name, mime, size, storage_key, category, created_at) values ($1,'conversation',$2,$3,$4,$5,'pending','message',$6) returning id`,
    [agencyId, threadId, file.name, file.mime, file.size, now()]);
  const storageKey = path.join('messaging', agencyId, row!.id);
  await keepSealed(agencyId, path.resolve(env.UPLOAD_DIR, storageKey), file.bytes);
  await query(`update attachment set storage_key = $2 where id = $1`, [row!.id, storageKey]);
  return { id: row!.id, name: file.name, mime: file.mime, size: file.size };
}

export async function markMessagesRead(view: View, proven = true) {
  if (!view.preview && allowed(view, { scope: 'messages' }).allow) await appMarkRead(view.agency.id, personOf(view), proven);
  return { ok: true };
}

// ---------- Contact choices ----------

const LANGUAGE_CODES: Record<string, string> = { en: 'english', es: 'spanish' };

/** The languages a member can ask to be called in: the agency's own list. */
export const languageChoices = async (agencyId: string, lang?: 'en' | 'es') => (await optionsIn(agencyId, 'language', screenLanguage(lang))).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label, own: o.own }));
/** Reading in the app's language also sets what documents come in, unless the member reads another language on paper. */
const readingWith = (lang: 'en' | 'es', now: string | null) => ([null, '', 'english', 'spanish'].includes(now) ? (lang === 'es' ? 'spanish' : 'english') : now);

/** What the member agreed to be texted about, in their language. */
async function textTopics(view: View): Promise<string[]> {
  if (!view.member.phone || view.member.ok_text !== true) return [];
  const { agreementFacts } = await import('../messaging/agreements.js'); const { TOPICS } = await import('../messaging/rules.js'); const { messagingSettings } = await import('../messaging/settings.js');
  const facts = await agreementFacts(view.agency.id, { object: 'member', id: view.member.id, memberId: view.member.id }, 'sms', view.member.phone); if (!facts.basis) return [];
  const keys = new Set([...(facts.basis === 'written' ? facts.topics : []), ...messagingSettings(view.agency).givenTopics]);
  return Object.entries(TOPICS).filter(([k]) => keys.has(k)).map(([, t]) => (view.lang === 'es' ? t.es : t.label));
}

export async function getPrefs(view: View) {
  if (!view.self) throw neutral();
  const m = view.member;
  return {
    calls_voicemail: m.ok_voicemail === true, texts: m.ok_text === true, email: m.ok_email === true, mail: m.ok_mail === true,
    quiet_start: m.quiet_start?.slice(0, 5) ?? null, quiet_end: m.quiet_end?.slice(0, 5) ?? null,
    reading_language: m.written_language ?? 'english', spoken_language: m.spoken_language ?? 'english', app_language: view.account?.lang ?? 'en',
    discreet: m.discreet_notices === true, unsafe_to_text: m.unsafe_to_text === true, safe_number: m.safe_phone ?? null, text_topics: await textTopics(view), text_form: Boolean(await (await import('../consents/portal.js')).visitConsentForm(view, 'text_messaging', view.lang === 'es' ? 'spanish' : 'english')),
    phone_on_file: m.phone ? `•••-•••-${m.phone.replace(/\D/g, '').slice(-4)}` : null, email_on_file: m.email ? m.email.replace(/^(.).*(@.*)$/, '$1•••$2') : null,
    notices: noticeRows(m.notices_off, view.lang), safety_hold_note: null, languages: await languageChoices(view.agency.id, view.lang),
  };
}

export interface PrefsInput { calls_voicemail?: boolean; texts?: boolean; email?: boolean; mail?: boolean; quiet_start?: string | null; quiet_end?: string | null; reading_language?: string; spoken_language?: string; app_language?: string; discreet?: boolean; unsafe_to_text?: boolean; safe_number?: string | null; /** Per kind of notice, by text and by email. What is left out stays as it is. */ notices?: NoticeChoices }

/** Only the member changes their own contact choices here; a helper is refused. No reason is ever asked. */
export async function savePrefs(view: View, input: PrefsInput) {
  noPreview(view);
  if (!view.self || !view.account) throw neutral();
  const time = (v: string | null | undefined) => (v === null ? null : v && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : undefined);
  const patch: Record<string, unknown> = {}; const m = view.member;
  if (typeof input.calls_voicemail === 'boolean') patch.ok_voicemail = input.calls_voicemail;
  if (typeof input.texts === 'boolean') patch.ok_text = input.unsafe_to_text ? false : input.texts;
  if (typeof input.email === 'boolean') patch.ok_email = input.email;
  if (typeof input.mail === 'boolean') patch.ok_mail = input.mail;
  if (time(input.quiet_start) !== undefined) patch.quiet_start = time(input.quiet_start);
  if (time(input.quiet_end) !== undefined) patch.quiet_end = time(input.quiet_end);
  if (input.reading_language && /^[a-z_]{2,40}$/.test(input.reading_language)) patch.written_language = input.reading_language;
  if (input.spoken_language && /^[a-z_]{2,40}$/.test(input.spoken_language)) patch.spoken_language = input.spoken_language;
  if (typeof input.unsafe_to_text === 'boolean') patch.unsafe_to_text = input.unsafe_to_text;
  if (input.notices) patch.notices_off = withChoices(m.notices_off, input.notices);
  // Under a safety hold only staff change how the member is reached (PLAT-161). Making it safer stays possible: quieter words, and a number marked as unsafe.
  if (m.safety_hold) {
    const had: Record<string, unknown> = { ...m, quiet_start: m.quiet_start?.slice(0, 5) ?? null, quiet_end: m.quiet_end?.slice(0, 5) ?? null };
    const reaches = ['ok_voicemail', 'ok_text', 'ok_email', 'ok_mail', 'quiet_start', 'quiet_end', 'notices_off'].some((k) => k in patch && JSON.stringify(patch[k] || null) !== JSON.stringify(had[k] || null) && !(k === 'ok_text' && patch[k] === false && input.unsafe_to_text))
      || (input.safe_number !== undefined && (input.safe_number ? normalizePhone(input.safe_number) : null) !== (m.safe_phone ?? null)) || (input.unsafe_to_text === false && m.unsafe_to_text === true) || (input.discreet === false && m.discreet_notices === true);
    if (reaches) throw badRequest((await import('./profile.js')).callToChange(view.lang));
  }
  if (typeof input.discreet === 'boolean') patch.discreet_notices = input.discreet;
  if (input.unsafe_to_text === true) patch.ok_text = false;
  if (input.safe_number !== undefined) { const phone = input.safe_number ? normalizePhone(input.safe_number) : null; if (input.safe_number && !phone) throw badRequest(view.lang === 'es' ? 'Escriba un número de teléfono de 10 dígitos.' : 'Enter a 10-digit phone number.'); patch.safe_phone = phone; }
  if ((input.app_language === 'en' || input.app_language === 'es') && !patch.written_language) patch.written_language = readingWith(input.app_language, m.written_language);
  if (Object.keys(patch).length) await updateRecord(portalCtx(view.agency, 'Member (member website)', view.ip, view.member.care_manager_id), 'member', view.member.id, patch, { system: true, reason: 'Changed by the member in the member website' });
  const lang = input.app_language && LANGUAGE_CODES[input.app_language] ? input.app_language : view.account.lang;
  if (lang !== view.account.lang) await query(`update portal_account set lang = $2 where id = $1`, [view.account.id, lang]);
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account.id, actorKind: 'member', actorName: view.actorName, action: 'contact_choices_changed', detail: { fields: Object.keys(input) } });
  return getPrefs({ ...view, member: (await loadMember(view.agency.id, view.member.id))!, account: { ...view.account, lang } });
}

// ---------- People who can help me ----------

const SCOPE_WORDS: Record<Scope, string> = { appointments: 'Appointments', todos: 'Things to do', messages: 'Their own messages with the care team', documents: 'Documents', care_plan: 'Care plan and care team', health: 'Medications and test results', billing: 'Bills and payments', coverage: 'Insurance', notes: 'Visit notes and safety plans' };

export async function listHelpers(view: View) {
  if (!view.self) throw neutral();
  const rows = await query<GrantRow & { first_name: string; last_name: string; relationship: string | null }>(
    `select ${GRANT_COLUMNS}, c.first_name, c.last_name, c.relationship from portal_grant g join o_member_contact c on c.id = g.contact_id where g.agency_id = $1 and g.member_id = $2 and g.revoked_at is null order by g.created_at`, [view.agency.id, view.member.id]);
  const out = [];
  for (const row of rows) {
    const [contact] = await query<ContactRow>(`select ${CONTACT_COLUMNS} from o_member_contact where agency_id = $1 and id = $2`, [view.agency.id, row.contact_id]);
    const scopes = contact ? effectiveScopesIgnoringHold(row, contact, view.member, view.today) : [];
    if (!scopes.length) continue;
    out.push({ id: row.id, name: `${row.first_name} ${row.last_name}`.trim(), relationship: row.relationship, can_see: scopes, can_see_words: scopes.map((s) => SCOPE_WORDS[s]), ends_on: row.expires_on });
  }
  const adult = memberMayHaveAccount(view.member.date_of_birth, view.today, 18);
  return { helpers: out, can_stop: adult };
}
/** For the member's own list: a safety hold or minor consent pauses a helper, but the member still sees who holds a grant. */
function effectiveScopesIgnoringHold(grant: GrantFacts, contact: ContactFacts, member: MemberFacts, today: string): Scope[] {
  return effectiveScopes(grant, contact, { ...member, safety_hold: false, is_minor_consent: false }, today);
}

export async function stopHelper(view: View, grantId: string) {
  noPreview(view);
  if (!view.self || !isUuid(grantId)) throw neutral();
  if (!memberMayHaveAccount(view.member.date_of_birth, view.today, 18)) throw badRequest('Please talk to your care team about this.');
  const at = now();
  const changed = await query<{ id: string }>(`update portal_grant set revoked_at = $3, revoked_by = 'member', revoked_by_name = $4, revoked_reason = null, updated_at = $3 where agency_id = $1 and id = $2 and member_id = $5 and revoked_at is null returning id`,
    [view.agency.id, grantId, at, 'The member', view.member.id]);
  if (!changed.length) throw neutral();
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'grant_stopped_by_member', detail: { grant: grantId } });
  await audit({ agencyId: view.agency.id, userId: view.user?.id, userName: 'Member (member website)', action: 'update', object: 'member', recordId: view.member.id, summary: 'The member stopped sharing with a helper in the member website', ip: view.ip });
  return { ok: true };
}

/** Asking to add a helper, or a minor asking to talk about one, only ever creates a follow-up for the care team. */
export async function askAboutHelpers(view: View, note: string | null) {
  noPreview(view);
  if (!view.self) throw neutral();
  await followUp(view, 'Member website: the member wants to talk about who can help them', clip(note, 1000) || 'No note was written.', 'follow_up', `helper_talk:${view.member.id}`, null, null, clip(note, 1000));
  await logEvent({ agencyId: view.agency.id, memberId: view.member.id, accountId: view.account?.id, actorKind: 'member', actorName: view.actorName, action: 'helper_follow_up_requested' });
  return { ok: true };
}

/** "I want to stop this service" and "close my app account" both reach a person; nothing is closed automatically except the sign-in itself. */
export async function closeOwnAccount(view: View) {
  noPreview(view);
  if (!view.account) throw neutral();
  await query(`update portal_account set status = 'closed', closed_at = $2, closed_by = 'self', closed_reason = 'Closed by the person in the member website' where id = $1`, [view.account.id, now()]);
  if (view.account.kind === 'member' && view.account.member_id) await setPortalFlag(view.agency, view.account.member_id, false, view.ip);
  await logEvent({ agencyId: view.agency.id, memberId: view.account.member_id, accountId: view.account.id, actorKind: view.account.kind, actorName: view.actorName, action: 'account_closed_by_self' });
  return { ok: true };
}

async function setPortalFlag(agency: AgencyRow, memberId: string, enabled: boolean, ip = '', invitedOn?: string): Promise<void> {
  await updateRecord(portalCtx(agency, 'Member website', ip), 'member', memberId, { portal_enabled: enabled, ...(invitedOn ? { portal_invited_on: invitedOn } : {}) }, { system: true, skipHooks: true }).catch((error) => console.error('Member website: could not update the member record', error));
}

// ---------- Invitations and set-up ----------

export const IDENTITY_METHODS = ['photo_id', 'known_to_staff', 'agency_records', 'other'] as const;

export interface InviteRow { code_hash?: string | null; id: string; agency_id: string; member_id: string; contact_id: string | null; kind: 'link' | 'assisted' | 'sheet'; email: string | null; expires_at: Date; attempts: number; identity_method: string | null; used_at: Date | null; revoked_at: Date | null; created_by: string; created_by_name: string; created_at: Date }

export async function createInvite(ctx: Ctx, memberId: string, input: { kind: 'link' | 'assisted' | 'sheet'; email?: string | null; contact_id?: string | null; identity_method?: string | null }) {
  const member = await loadMember(ctx.agency.id, memberId);
  if (!member) throw notFound('Member');
  const settings = portalSettings(ctx.agency);
  const today = todayIn(ctx.agency.timezone);
  let contact: ContactRow | null = null;
  if (input.contact_id) {
    [contact = null] = await query<ContactRow>(`select ${CONTACT_COLUMNS} from o_member_contact where agency_id = $1 and id = $2 and member_id = $3 and deleted_at is null`, [ctx.agency.id, input.contact_id, memberId]);
    if (!contact) throw notFound('Family or helper');
    const [grant] = await query(`select 1 from portal_grant where agency_id = $1 and contact_id = $2 and revoked_at is null`, [ctx.agency.id, contact.id]);
    if (!grant) throw badRequest('Record what this helper may see first. You can invite only a helper who has a grant.');
  } else {
    if (!member.date_of_birth) throw needs('Add the member’s date of birth first.', { to: `/o/member/${member.id}?edit=1&field=date_of_birth`, label: 'Add date of birth', may: 'member.edit' });
    if (!memberMayHaveAccount(member.date_of_birth, today, settings.min_member_age)) throw badRequest(`A member under ${settings.min_member_age} does not get a sign-in of their own. Invite a parent or guardian as a helper instead.`);
    const [active] = await query(`select 1 from portal_account where agency_id = $1 and member_id = $2 and status = 'active'`, [ctx.agency.id, memberId]);
    if (active) throw conflict('This member already has member website access.');
  }
  // A new enrollment code, however it reaches the person, is made only by someone who records how they checked who the person is (PORT-037).
  if (!(IDENTITY_METHODS as readonly string[]).includes(String(input.identity_method))) throw badRequest(input.kind === 'sheet' ? 'Check this person’s identity in person, and record how you checked it.' : 'Record how you checked this person’s identity.');
  const email = clip(input.email ?? (contact ? contact.email : member.email), 200).toLowerCase() || null;
  if (input.kind === 'link' && (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email))) throw badRequest('Enter the email address this person will sign in with.');
  if (email) await assertEmailFree(ctx.agency.id, email, contact ? null : memberId);
  // On paper the person types the code, so it is short and leaves out letters that look alike (59 bits; wrong dates of birth still lock it).
  const token = input.kind === 'sheet' ? Array.from({ length: 12 }, () => SHEET_LETTERS[randomInt(0, SHEET_LETTERS.length)]).join('') : randomBytes(32).toString('base64url');
  const code = input.kind === 'link' ? String(randomInt(0, 1_000_000)).padStart(6, '0') : null;
  const at = now();
  const expires = new Date(at.getTime() + (input.kind === 'assisted' ? settings.assisted_minutes * 60_000 : settings.invite_hours * 3_600_000));
  // A new invitation replaces any earlier unused one for the same person.
  await query(`update portal_invite set revoked_at = $4, revoked_by = $5 where agency_id = $1 and member_id = $2 and contact_id is not distinct from $3 and used_at is null and revoked_at is null`, [ctx.agency.id, memberId, contact?.id ?? null, at, ctx.user.id]);
  const [row] = await query<{ id: string }>(
    `insert into portal_invite (agency_id, member_id, contact_id, kind, email, token_hash, expires_at, identity_method, created_by, created_by_name, created_at, code_hash) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) returning id`,
    [ctx.agency.id, memberId, contact?.id ?? null, input.kind, email, hashToken(token), expires, input.identity_method ?? null, ctx.user.id, ctx.user.name, at, code ? hashToken(`${token}.${code}`) : null]);
  if (!contact) await setPortalFlag(ctx.agency, memberId, false, ctx.ip, today);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member', recordId: memberId, summary: `${input.kind === 'assisted' ? 'Started assisted set-up of the member website' : 'Created a member website invitation'}${contact ? ' for a helper' : ''}`, ip: ctx.ip, userAgent: ctx.userAgent });
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: 'invite_created', detail: { invite: row!.id, kind: input.kind, helper: Boolean(contact), identity_method: input.identity_method ?? null } });
  // The token is returned once and never stored. The link carries nothing about the person.
  return { id: row!.id, path: memberPath(ctx.agency, `/start/${token}`), expires_at: expires, kind: input.kind, code, sheet: input.kind === 'sheet' ? { path: memberPath(ctx.agency, '/start'), code: token.replace(/(.{4})(?=.)/g, '$1-') } : null };
}

const SHEET_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** One sign-in identifier belongs to one person (PORT-001). */
async function assertEmailFree(agencyId: string, email: string, forMemberId: string | null): Promise<void> {
  const [taken] = await query<{ member_id: string | null }>(`select pa.member_id from portal_account pa join "user" u on u.id = pa.user_id where pa.agency_id = $1 and lower(u.email) = $2 and pa.status = 'active'`, [agencyId, email]);
  if (taken && forMemberId && taken.member_id !== forMemberId) throw conflict('This email is already the sign-in of another person. Each person needs their own sign-in, so use a different email.');
}

async function inviteByToken(token: string): Promise<InviteRow & { agency: AgencyRow }> {
  if (!/^([A-Za-z0-9_-]{30,60}|[A-HJ-NP-Z2-9]{12})$/.test(token)) throw expiredLink();
  const [invite] = await across('public', () => query<InviteRow & { agency: AgencyRow }>(`select i.*, row_to_json(a) as agency from portal_invite i join agency a on a.id = i.agency_id where i.token_hash = $1`, [hashToken(token)]));
  // Expired, used, taken back, locked or unknown: one answer, with no personal detail (PORT-015).
  if (!invite || !inviteUsable(invite, now(), portalSettings(invite.agency).invite_tries) || invite.agency.status === 'suspended' || !agencyHas(invite.agency, 'portal')) throw expiredLink();
  enterAgency(invite.agency.id);
  return invite;
}

/** Whose member website this is, for the pages before sign-in: the agency named in the address, or the only one here. An agency without a member website, a closed one
 *  and a name nobody has give the same answer: nothing. */
export async function faceOf(slug: string | null) {
  const rows = await across('public', () => query<AgencyRow>(`select * from agency a where a.status <> 'closed' and ($1::text is null or a.slug = $1) and (exists (select 1 from portal_account p where p.agency_id = a.id) or exists (select 1 from portal_invite i where i.agency_id = a.id)) order by a.created_at limit 2`, [slug?.toLowerCase() ?? null]));
  return { agency: rows.length === 1 ? faceFor(rows[0]!) : null };
}
/** Before sign-in the pages name nobody unless the agency chooses to (PORT-040), and give the help line the agency set (PORT-237). */
const faceFor = (agency: AgencyRow) => { const s = portalSettings(agency); const named = s.name_before_sign_in === true; return ({ slug: agency.slug, name: named ? agency.name : null, phone: s.help_line || messagingSettings(agency).helpPhone || agency.phone, logo: !named ? null : (agency.branding as { logoUrl?: string | null } | null)?.logoUrl ?? null, logo_named: agency.branding?.logoNamed === true, color: agency.branding?.primaryColor ?? null }) };

/** The free language help an agency offers, on a page before the sign-in: without its name where it keeps that back. */
function noticeBefore(agency: AgencyRow): string | null { const text = messagingSettings(agency).languageNotice; return text && (portalSettings(agency).name_before_sign_in === true || !text.toLowerCase().includes(agency.name.toLowerCase())) ? text : null; }
/** The member's own languages, so that the page opens in theirs and shows what the chart says. */
async function languagesOnFile(agencyId: string, memberId: string) {
  const m = await loadMember(agencyId, memberId);
  return m ? { written: m.written_language, spoken: m.spoken_language } : null;
}
export async function inviteState(token: string) {
  const invite = await inviteByToken(token);
  return { ok: true, agency: faceFor(invite.agency), kind: invite.kind, needs_date_of_birth: invite.kind === 'link' && !invite.contact_id, needs_code: Boolean(invite.code_hash), needs_email: !invite.email, language_help: noticeBefore(invite.agency), terms_version: portalSettings(invite.agency).terms_version, privacy_notice: portalSettings(invite.agency).privacy_notice || null, privacy_notice_es: portalSettings(invite.agency).privacy_notice_es || null, min_password: 12, languages: invite.contact_id ? [] : await languageChoices(invite.agency_id), on_file: invite.contact_id ? null : await languagesOnFile(invite.agency_id, invite.member_id), phone: invite.agency.phone };
}

/** "I would rather talk to someone": one call for staff, whatever happens with the link. */
export async function inviteCall(token: string, ip: string) {
  const invite = await inviteByToken(token); const member = await loadMember(invite.agency.id, invite.member_id);
  if (!member) throw expiredLink();
  const helper = Boolean(invite.contact_id);
  await followUp({ agency: invite.agency, member, actorName: helper ? 'A helper' : 'Member', self: !helper, ip }, helper ? 'Call the member’s helper about the member website' : 'Call the member about the member website', `The ${helper ? 'helper' : 'member'} asked to talk to someone instead of setting up the account.`, 'call', `portal_invite_call:${invite.id}`);
  return { ok: true, message: 'We will call you.' };
}

export async function acceptInvite(token: string, input: { password?: string; email?: string | null; date_of_birth?: string | null; lang?: string; spoken_language?: string | null; accept_terms?: boolean; code?: string | null; /** The member chose the language of the page themself; only then is it written on the chart. */ language_chosen?: boolean }, request: FastifyRequest, onStaffDevice = false) {
  const invite = await inviteByToken(token);
  const agency = invite.agency;
  const member = await loadMember(agency.id, invite.member_id);
  if (!member) throw expiredLink();
  // The member's password or passkey is made only on their own phone or computer (PORT-010).
  if (invite.kind === 'assisted' && onStaffDevice) throw badRequest('This link is for the member’s own phone or computer. Scan the code with it.');
  if (input.accept_terms !== true) throw badRequest('Please check the box to agree before you continue.');
  const askDob = invite.kind === 'link' && !invite.contact_id;
  if (askDob || invite.code_hash) {
    // A second check that was not in the link itself (PORT-017). Wrong answers lock the invitation.
    // The try is counted before the answer is known, so that many guesses sent at the same moment are many tries.
    const [row] = await query<{ attempts: number }>(`update portal_invite set attempts = attempts + 1 where id = $1 and attempts < $2 returning attempts`, [invite.id, portalSettings(invite.agency).invite_tries ?? MAX_INVITE_ATTEMPTS]); if (!row) throw expiredLink();
    const codeOk = !invite.code_hash || hashToken(`${token}.${(input.code ?? '').replace(/\D/g, '')}`) === invite.code_hash;
    if (codeOk && (!askDob || (input.date_of_birth && input.date_of_birth === member.date_of_birth))) await query(`update portal_invite set attempts = greatest(attempts - 1, 0) where id = $1`, [invite.id]);
    else {
      if (!inviteUsable({ ...invite, attempts: row.attempts }, now())) {
        await followUp({ agency, member, actorName: 'Member website', self: true, ip: request.ip }, 'Member website invitation locked after wrong answers', 'The code or date of birth was entered incorrectly too many times, so the invitation no longer works. Check with the member before creating a new one.');
        throw expiredLink();
      }
      throw badRequest(askDob ? 'The code or the date of birth does not match. Check them and try again.' : 'That code does not match. Check it and try again.');
    }
  }
  const email = (invite.email ?? clip(input.email, 200).toLowerCase()) || null;
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw badRequest('Enter your email address.');
  await assertEmailFree(agency.id, email, invite.contact_id ? null : member.id);

  let contact: ContactRow | null = null;
  if (invite.contact_id) [contact = null] = await query<ContactRow>(`select ${CONTACT_COLUMNS} from o_member_contact where agency_id = $1 and id = $2`, [agency.id, invite.contact_id]);
  if (invite.contact_id && !contact) throw expiredLink();
  const name = contact ? `${contact.first_name} ${contact.last_name}`.trim() : displayName(member);

  // One invitation, one account: it is used up before the account is made, and given back when that fails.
  const claim = async () => { if (!(await query(`update portal_invite set used_at = $2 where id = $1 and used_at is null and revoked_at is null returning id`, [invite.id, now()])).length) throw expiredLink(); };
  const giveBack = (e: unknown): never => { void query(`update portal_invite set used_at = null where id = $1 and used_account_id is null`, [invite.id]).catch(logFailure('Couldn’t restore the invitation')); throw e; };
  let [user] = await queryAs<{ id: string }>('sign-in', `select id from "user" where lower(email) = $1`, [email]);
  if (user) {
    // An existing sign-in is linked only by the person who holds it: they must be signed in with it right now.
    const session = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
    if (session?.user.id !== user.id) throw conflict('This email already has a sign-in. Sign in with it first, then open this link again.');
    await claim();
  } else {
    const password = String(input.password ?? '');
    if (password.length < 12) throw badRequest('Use at least 12 characters for your password.');
    if (password.length > 128) throw badRequest('Use 128 characters or fewer for your password.');
    const problem = await passwordProblem(password, { name, email });
    if (problem) throw badRequest(problem);
    await claim(); const created = await auth.api.signUpEmail({ body: { name, email, password } }).catch(giveBack);
    user = { id: created.user.id };
  }
  const at = now();
  const lang = input.lang === 'es' ? 'es' : 'en';
  const kind = contact ? 'helper' : 'member';
  const [existing] = await query<{ id: string; kind: string; member_id: string | null }>(`select id, kind, member_id from portal_account where agency_id = $1 and user_id = $2`, [agency.id, user.id]);
  if (existing && kind === 'member' && existing.member_id && existing.member_id !== member.id) giveBack(conflict('This sign-in already belongs to another person. Each person needs their own sign-in.'));
  let accountId: string;
  if (existing) {
    accountId = existing.id;
    await query(`update portal_account set status = 'active', closed_at = null, closed_by = null, closed_reason = null, kind = case when $3 = 'member' then 'member' else kind end, member_id = case when $3 = 'member' then $4 else member_id end, lang = $5, terms_version = $6, terms_accepted_at = $7 where id = $1 and agency_id = $2`,
      [existing.id, agency.id, kind, member.id, lang, portalSettings(agency).terms_version, at]);
  } else {
    const [row] = await query<{ id: string }>(
      `insert into portal_account (agency_id, user_id, kind, member_id, contact_name, lang, enrolled_channel, identity_method, enrolled_by, enrolled_by_name, terms_version, terms_accepted_at, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$12) returning id`,
      [agency.id, user.id, kind, kind === 'member' ? member.id : null, contact ? name : null, lang, invite.kind === 'assisted' ? 'in_person' : 'remote', invite.identity_method ?? (invite.kind === 'link' && !contact ? 'date_of_birth_and_link' : 'link'), invite.created_by, invite.created_by_name, portalSettings(agency).terms_version, at]);
    accountId = row!.id;
  }
  if (contact) await query(`update portal_grant set account_id = $3, updated_at = $4 where agency_id = $1 and contact_id = $2 and revoked_at is null`, [agency.id, contact.id, accountId, at]);
  else {
    await setPortalFlag(agency, member.id, true, request.ip);
    const spoken = input.spoken_language && (await languageChoices(agency.id)).some((l) => l.value === input.spoken_language) ? input.spoken_language : null;
    // The chart never changes by what somebody was only shown: what was left as it stood is not written.
    const chosen = { ...(input.language_chosen ? { written_language: readingWith(lang, member.written_language) } : {}), ...(spoken && spoken !== member.spoken_language ? { spoken_language: spoken } : {}) };
    if (Object.keys(chosen).length) await updateRecord(portalCtx(agency, 'Member (member website)', request.ip, member.care_manager_id), 'member', member.id, chosen, { system: true, reason: 'Chosen by the member when setting up the member website' });
  }
  await query(`update portal_invite set used_at = $2, used_account_id = $3 where id = $1`, [invite.id, at, accountId]);
  await logEvent({ agencyId: agency.id, memberId: member.id, accountId, actorKind: kind, actorName: name, action: 'enrolled', detail: { channel: invite.kind === 'assisted' ? 'in_person' : 'remote', terms_version: portalSettings(agency).terms_version, lang } });
  return { ok: true, email };
}

// ---------- Staff side ----------

/** What a member sends is content, with its own permission beside seeing the member (PORT-061). */
function assertContent(ctx: Ctx): void {
  if (!ctx.can('portal.content')) throw forbidden('Your role cannot read what members send on the member website.');
}

export async function staffOverview(ctx: Ctx, memberId: string) {
  const member = await loadMember(ctx.agency.id, memberId);
  if (!member) throw notFound('Member');
  const today = todayIn(ctx.agency.timezone);
  const settings = portalSettings(ctx.agency);
  const sensitive = await sensitiveEpisodes(ctx.agency.id, memberId);
  const told = await mayBeTold(ctx, memberId);
  const approvable = await mayApprove(ctx);
  const [account] = await query<AccountRow & { email: string }>(`select pa.*, u.email from portal_account pa join "user" u on u.id = pa.user_id where pa.agency_id = $1 and pa.member_id = $2 order by (pa.status = 'active') desc, pa.created_at desc limit 1`, [ctx.agency.id, memberId]);
  const invites = await query<InviteRow>(`select id, kind, contact_id, email, expires_at, attempts, identity_method, used_at, revoked_at, created_by_name, created_at from portal_invite where agency_id = $1 and member_id = $2 order by created_at desc limit 10`, [ctx.agency.id, memberId]);
  const contacts = await query<ContactRow>(`select ${CONTACT_COLUMNS} from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null order by first_name`, [ctx.agency.id, memberId]);
  const grants = await query<GrantRow & { account_status: string | null; account_last_seen: Date | null }>(
    `select ${GRANT_COLUMNS}, pa.status as account_status, pa.last_seen_at as account_last_seen from portal_grant g left join portal_account pa on pa.id = g.account_id where g.agency_id = $1 and g.member_id = $2 order by g.created_at desc`, [ctx.agency.id, memberId]);
  const todos = await memberTodos(ctx.agency.id, memberId);
  // The member's messages and each helper's, from the conversations this person may open in the Inbox.
  const threads: Array<{ thread: string; name: string; unread: number; total: number; last_at: Date }> = [];
  const reads = ctx.can('portal.content');
  if (reads && ctx.can('conversation.view')) for (const who of [{ thread: 'member', name: displayName(member), object: 'member' as const, id: memberId }, ...contacts.map((c) => ({ thread: `helper:${c.id}`, name: `${c.first_name} ${c.last_name}`.trim(), object: 'member_contact' as const, id: c.id }))]) {
    const rows = await appMessages(ctx.agency.id, { object: who.object, id: who.id, memberId }, ctx);
    if (rows.length) threads.push({ thread: who.thread, name: who.name, unread: await unreadBy(ctx, rows), total: rows.length, last_at: rows.at(-1)!.created_at });
  }
  const templates = await query<{ id: string; name: string; todo_kind: string | null; title: string; body: string; spanish: boolean }>(
    `select t.id, t.name, t.todo_kind, t.subject as title, t.body, exists (select 1 from o_message_template v where v.variant_of_id = t.id and v.agency_id = t.agency_id and v.language = 'spanish' and v.approved and v.deleted_at is null and coalesce(v.active, true)) as spanish
       from o_message_template t where t.agency_id = $1 and t.channel = 'todo' and t.variant_of_id is null and t.deleted_at is null and coalesce(t.active, true) and (coalesce(t.scope, 'team') = 'team' or t.owner_id = $2) order by t.name`, [ctx.agency.id, ctx.user.id]);
  const rule = (key: string) => settings.todo_rules?.[key];
  const usable = (key: string) => !rule(key)?.roles?.length || heldIds(ctx).some((r) => rule(key)!.roles!.includes(r));
  const age = member.date_of_birth ? memberMayHaveAccount(member.date_of_birth, today, settings.min_member_age) : false;
  return {
    member: { id: member.id, name: displayName(member), email: member.email, has_date_of_birth: Boolean(member.date_of_birth), old_enough: age, account_kind: member.date_of_birth ? (memberMayHaveAccount(member.date_of_birth, today, 18) ? 'adult' : age ? 'teen' : null) : null, min_age: settings.min_member_age, safety_hold: member.safety_hold, is_minor_consent: member.is_minor_consent, reads_spanish: account?.status === 'active' ? account.lang === 'es' : member.written_language === 'spanish' },
    account: account ? { id: account.id, status: account.status, email: account.email, lang: account.lang, created_at: account.created_at, last_seen_at: account.last_seen_at, enrolled_channel: account.enrolled_channel, identity_method: account.identity_method, enrolled_by_name: account.enrolled_by_name, closed_at: account.closed_at, closed_reason: account.closed_reason } : null,
    invites: invites.map((i) => ({ ...i, state: i.used_at ? 'used' : i.revoked_at ? 'cancelled' : inviteUsable(i, now()) ? 'waiting' : 'expired' })),
    checkins: await (await import('./checkin.js')).checkInsOf(ctx.agency.id, member.id),
    helpers: contacts.map((c) => {
      const mine = grants.filter((g) => g.contact_id === c.id);
      const current = mine.find((g) => !g.revoked_at) ?? null;
      return {
        may_be_told: told.get(c.id) ?? null,
        contact: { id: c.id, name: `${c.first_name} ${c.last_name}`.trim(), relationship: c.relationship, email: c.email, is_guardian: c.is_guardian, valid_until: c.valid_until, revoked_on: c.revoked_on },
        ceiling: scopeCeiling(c),
        grant: current ? { id: current.id, episodes: current.episodes, proof: current.proof, checked_by_name: current.checked_by_name, approved_at: current.approved_at, approved_by_name: current.approved_by_name, can_approve: !current.approved_at && approvable.has(c.id), expired: Boolean(current.expires_on && current.expires_on < today), scopes: current.scopes, basis: current.basis, starts_on: current.starts_on, expires_on: current.expires_on, created_by_name: current.created_by_name, has_account: Boolean(current.account_id), account_status: current.account_status, last_seen_at: current.account_last_seen, working_scopes: effectiveScopes(current, c, member, today), account_id: current.account_id } : null,
        past: mine.filter((g) => g.revoked_at).map((g) => ({ id: g.id, revoked_at: g.revoked_at, revoked_by_name: g.revoked_by_name, revoked_reason: g.revoked_reason })),
      };
    }),
    // Without the permission, staff see that a to-do was answered, not what was sent.
    todos: reads ? todos : todos.map((t) => ({ ...t, response: null })), threads, reads_content: reads, todo_templates: [...STANDARD_TODOS.map((s) => ({ id: `std:${s.key}`, name: s.en.title, todo_kind: s.kind, title: s.en.title, body: s.en.question ?? s.en.detail ?? '', detail: s.en.question ? null : s.en.detail, spanish: true, es: s.es })), ...templates].filter((x) => usable(x.id)).map((x) => ({ ...x, due_days: rule(x.id)?.due_days ?? null })), todo_templates_only: settings.todo_templates_only,
    episodes: (await query<{ id: string; number: string; program: string | null; stage: string | null }>(`select e.id, e.number, ${programNameSql('p', 'e.member_id', 'e')} as program, e.stage from o_episode e left join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null order by e.created_at`, [ctx.agency.id, memberId]))
      .map((e) => ({ ...e, label: [e.number, e.program].filter(Boolean).join(' · '), open: e.stage !== 'closed', sensitive: sensitive.has(e.id), never: sensitive.get(e.id)?.never === true })),
    facts: (await Promise.all(TODO_FACTS.map(async (fact) => ({ fact, value: await verifiedFact(ctx.agency.id, memberId, fact) })))).filter((f) => f.value),
    change: await pendingChange(ctx.agency.id, memberId),
    todo_notice: await noticePreview(ctx, memberId, member.written_language),
    settings: { ...settings, not_confirmed: ['invite_hours', 'assisted_minutes', 'min_member_age'] },
  };
}

export async function revokeInvite(ctx: Ctx, inviteId: string) {
  const rows = await query<{ member_id: string }>(`update portal_invite set revoked_at = $3, revoked_by = $4 where agency_id = $1 and id = $2 and used_at is null and revoked_at is null returning member_id`, [ctx.agency.id, inviteId, now(), ctx.user.id]);
  if (!rows.length) throw notFound('Invitation');
  await logEvent({ agencyId: ctx.agency.id, memberId: rows[0]!.member_id, actorKind: 'staff', actorName: ctx.user.name, action: 'invite_cancelled', detail: { invite: inviteId } });
  return { ok: true };
}

/** Staff close a member's app access with a recorded reason. Reopening needs a new invitation with an identity check. */
export async function revokeAccess(ctx: Ctx, memberId: string, reason: string) {
  if (!reason.trim()) throw badRequest('Reason for closing access is required.');
  const at = now();
  const rows = await query<{ id: string; user_id: string }>(`update portal_account set status = 'closed', closed_at = $3, closed_by = $4, closed_reason = $5 where agency_id = $1 and member_id = $2 and status = 'active' returning id, user_id`, [ctx.agency.id, memberId, at, ctx.user.id, clip(reason, 500)]);
  if (!rows.length) throw notFound('Member website access');
  await query(`update portal_invite set revoked_at = $3, revoked_by = $4 where agency_id = $1 and member_id = $2 and contact_id is null and used_at is null and revoked_at is null`, [ctx.agency.id, memberId, at, ctx.user.id]);
  // End the sign-in sessions of a person who has no other use for them (not staff, no other member-app account).
  for (const row of rows) {
    const [other] = await queryAs('sign-in', `select 1 from membership where user_id = $1 union all select 1 from portal_account where user_id = $1 and status = 'active' limit 1`, [row.user_id]);
    if (!other) await queryAs('sign-in', `delete from session where user_id = $1`, [row.user_id]);
  }
  await setPortalFlag(ctx.agency, memberId, false, ctx.ip);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member', recordId: memberId, summary: 'Closed member website access', reason: clip(reason, 500), ip: ctx.ip, userAgent: ctx.userAgent });
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: 'access_closed', detail: { reason: clip(reason, 500) } });
  return { ok: true };
}

export interface GrantInput { contact_id?: string; scopes?: string[]; basis?: string; starts_on?: string | null; expires_on?: string | null; episodes?: string[]; proof?: string | null }
const dateOrNull = (value: unknown) => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null);
/** The day the member turns 18, kept like ageOn: a 29 February birthday falls on 28 February in years without one. */
const eighteenth = (dob: string) => {
  const year = Number(dob.slice(0, 4)) + 18; const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  return `${year}-${dob.slice(5, 10) === '02-29' && !leap ? '02-28' : dob.slice(5, 10)}`;
};
const BASIS_WORDS: Record<GrantBasis, string> = { parent_guardian_of_minor: 'Parent or guardian of a minor', conservator: 'Conservator', court_order: 'Court order', member_choice: 'Chosen by the member', conservator_or_court: 'Conservator or court order' };

export async function saveGrant(ctx: Ctx, memberId: string, grantId: string | null, input: GrantInput) {
  const member = await loadMember(ctx.agency.id, memberId);
  if (!member) throw notFound('Member');
  const today = todayIn(ctx.agency.timezone);
  let existing: GrantRow | null = null;
  if (grantId) {
    [existing = null] = await query<GrantRow>(`select ${GRANT_COLUMNS} from portal_grant g where g.agency_id = $1 and g.id = $2 and g.member_id = $3`, [ctx.agency.id, grantId, memberId]);
    if (!existing || existing.revoked_at) throw notFound('Grant');
  }
  const contactId = existing?.contact_id ?? input.contact_id;
  const [contact] = await query<ContactRow & { linked_member_id: string | null }>(`select ${CONTACT_COLUMNS}, linked_member_id from o_member_contact where agency_id = $1 and id = $2 and member_id = $3 and deleted_at is null`, [ctx.agency.id, contactId ?? null, memberId]);
  if (!contact) throw fieldError('contact_id', 'Choose a person from the member’s family and helpers.');
  if (contact.linked_member_id === memberId) throw fieldError('contact_id', 'This is the member’s own record. A member can’t be their own helper.');
  const scopes = [...new Set((input.scopes ?? existing?.scopes ?? []).filter(isScope))];
  if (!scopes.length) throw fieldError('scopes', 'Choose at least one thing this helper may see.');
  const ceiling = scopeCeiling(contact);
  const over = scopes.filter((s) => !ceiling.includes(s));
  if (over.length) throw fieldError('scopes', `The family or helper record does not allow: ${over.map((s) => SCOPE_WORDS[s]).join(', ')}. Change what they may do on that record first.`);
  const basis = (input.basis ?? existing?.basis) as GrantBasis;
  if (!GRANT_BASES.includes(basis) || (basis === 'conservator_or_court' && existing?.basis !== basis)) throw fieldError('basis', 'Choose why this person may help.');
  // Never invented: these refusals come straight from the requirement rows (PORT-006, PORT-069, MEMB-054, 056).
  if (member.is_minor_consent) throw badRequest('This member consents to their own care. Their record cannot be shared with a helper.');
  const age = ageOn(member.date_of_birth, today);
  if (basis === 'parent_guardian_of_minor' && emancipatedOf(member, todayIn(ctx.agency.timezone))) throw fieldError('basis', 'This member is emancipated, so a parent’s or guardian’s grant does not apply. They may choose a helper themselves.');
  if ((basis === 'parent_guardian_of_minor' || basis === 'member_choice') && age === null) throw needs('Add the member’s date of birth first.', { to: `/o/member/${memberId}?edit=1&field=date_of_birth`, label: 'Add date of birth', may: 'member.edit' }, 'basis');
  if (basis === 'parent_guardian_of_minor' && age! >= 18) throw fieldError('basis', 'This member is 18 or older, so a parent’s or guardian’s grant no longer applies. Choose Conservator, Court order, or Chosen by the member.');
  if (basis === 'member_choice') {
    if (age! < 18) throw fieldError('basis', 'A member under 18 cannot choose a helper. Choose the parent’s or guardian’s basis, or a court order.');
    if (!(await permits(ctx, memberId, contact, 'general_medical'))) throw needs(`Record the member’s signed permission (release of information) naming ${fullName(contact)} first, under Consents.`, { to: `/o/member/${memberId}?tab=chart-consents`, label: 'Open Consents' }, 'basis');
  }
  let expires = input.expires_on === undefined ? existing?.expires_on ?? null : dateOrNull(input.expires_on);
  if (!expires) throw fieldError('expires_on', 'Choose the date this grant ends.');
  if (expires <= today) throw fieldError('expires_on', 'Choose a date after today.');
  let note: string | null = null;
  if (basis === 'parent_guardian_of_minor' && expires > eighteenth(member.date_of_birth!)) {
    expires = eighteenth(member.date_of_birth!);
    note = `The end date was shortened to the member’s 18th birthday, ${formatDay(expires)}.`;
  }
  if (contact.valid_until && expires > contact.valid_until) throw fieldError('expires_on', `This helper’s authority on record ends on ${formatDay(contact.valid_until)}. The grant cannot end later than that.`);
  const settings = portalSettings(ctx.agency);
  const proof = clip(input.proof ?? existing?.proof ?? '', 1000) || (basis === 'member_choice' ? 'The member’s signed release of information' : '');
  if (!proof) throw fieldError('proof', `Description of what you checked is required. ${settings.proof_policy[basis] ?? 'For example a court order, a birth certificate or a conservatorship letter.'}`);

  // The Episodes named (none: every Episode that is not sensitive). A sensitive one is named only by an adult who chose the helper and permitted it.
  const episodes = [...new Set(input.episodes ?? existing?.episodes ?? [])];
  if (episodes.length) {
    const own = await query<{ id: string }>(`select id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and id = any($3::uuid[])`, [ctx.agency.id, memberId, episodes]);
    if (own.length !== episodes.length) throw fieldError('episodes', 'Choose this member’s episodes.');
    const sensitive = await sensitiveEpisodes(ctx.agency.id, memberId);
    for (const id of episodes) {
      const info = sensitive.get(id);
      if (!info) continue;
      if (info.never) throw fieldError('episodes', 'An Episode the member consented to alone as a minor is never shared.');
      if (basis !== 'member_choice') throw fieldError('episodes', 'A sensitive Episode can be named only when an adult member chose the helper.');
      for (const category of info.categories) if (!(await permits(ctx, memberId, contact, category))) throw needs(`The member’s signed permission naming ${fullName(contact)} does not cover everything in a sensitive Episode. Add it under Consents first.`, { to: `/o/member/${memberId}?tab=chart-consents`, label: 'Open Consents' }, 'episodes');
    }
  }
  const starts = input.starts_on === undefined ? existing?.starts_on ?? today : dateOrNull(input.starts_on) ?? today;

  // A change that lets the helper see more, or longer, is approved again. Taking something away is not.
  const widens = !existing || existing.basis !== basis || proof !== existing.proof || scopes.some((s) => !existing!.scopes.includes(s)) || expires > String(existing.expires_on) || starts < String(existing.starts_on)
    || (existing.episodes.length > 0 && (!episodes.length || episodes.some((e) => !existing!.episodes.includes(e)))) || episodes.some((e) => !existing!.episodes.includes(e));
  // Always two people (PLAT-045). One person does both only at an agency that allows it, while nobody else who may approve is at work, and the audit trail says so.
  const alone = widens && !settings.two_people && (await mayDoBoth(ctx));
  const approval = !widens ? null : alone ? { at: now(), by: ctx.user.id, name: ctx.user.name } : { at: null, by: null, name: null };
  const at = now();
  let id = existing?.id ?? null;
  if (existing) {
    await query(`update portal_grant set scopes = $3, basis = $4, starts_on = $5, expires_on = $6, episodes = $7, proof = $8, updated_at = $9 where agency_id = $1 and id = $2`, [ctx.agency.id, existing.id, scopes, basis, starts, expires, episodes, proof, at]);
    if (approval) await query(`update portal_grant set checked_by = $3, checked_by_name = $4, approved_at = $5, approved_by = $6, approved_by_name = $7 where agency_id = $1 and id = $2`, [ctx.agency.id, existing.id, ctx.user.id, ctx.user.name, approval.at, approval.by, approval.name]);
  } else {
    const [open] = await query(`select 1 from portal_grant where agency_id = $1 and contact_id = $2 and revoked_at is null`, [ctx.agency.id, contact.id]);
    if (open) throw conflict('This helper already has a grant. Change it or end it first.');
    const [account] = await query<{ account_id: string }>(`select account_id from portal_grant where agency_id = $1 and contact_id = $2 and account_id is not null order by created_at desc limit 1`, [ctx.agency.id, contact.id]);
    const [row] = await query<{ id: string }>(`insert into portal_grant (agency_id, member_id, contact_id, account_id, scopes, basis, starts_on, expires_on, episodes, proof, checked_by, checked_by_name, approved_at, approved_by, approved_by_name, created_by, created_by_name, created_at, updated_at)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$11,$12,$16,$16) returning id`,
      [ctx.agency.id, memberId, contact.id, account?.account_id ?? null, scopes, basis, starts, expires, episodes, proof, ctx.user.id, ctx.user.name, approval!.at, approval!.by, approval!.name, at]);
    id = row!.id;
  }
  const waiting = Boolean(approval && !approval.at);
  if (waiting) await askForApproval(ctx, contact.id, `${BASIS_WORDS[basis]}. Proof: ${proof}. May see: ${scopes.map((s) => SCOPE_WORDS[s]).join(', ')}. Ends ${formatDay(expires)}.`.slice(0, 2000));
  else if (approval) {
    await withdrawApproval(ctx, contact.id);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'approve', object: 'member', recordId: memberId, summary: 'One person checked the proof and approved a helper’s access, because nobody else who may approve it was on duty', reason: `${BASIS_WORDS[basis]}. Proof: ${proof}`, ip: ctx.ip, userAgent: ctx.userAgent });
  }
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member', recordId: memberId, summary: `${existing ? 'Changed' : 'Recorded'} what a helper may see in the member website`, reason: `${BASIS_WORDS[basis]}. Proof: ${proof}`, ip: ctx.ip, userAgent: ctx.userAgent });
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: existing ? 'grant_changed' : 'grant_created', detail: { grant: id, scopes, basis, expires_on: expires, episodes } });
  return { ok: true, id, note, waiting };
}

/** The second person's approval (MEMB-051, 058). The person who checked the proof does not approve it. */
export async function approveGrant(ctx: Ctx, memberId: string, grantId: string) {
  const [grant] = await query<GrantRow>(`select ${GRANT_COLUMNS} from portal_grant g where g.agency_id = $1 and g.id = $2 and g.member_id = $3 and g.revoked_at is null`, [ctx.agency.id, grantId, memberId]);
  if (!grant) throw notFound('Grant');
  if (grant.approved_at) throw conflict('This grant is already approved.');
  if (grant.checked_by === ctx.user.id) throw forbidden('You checked the proof, so someone else must approve it.');
  await approveAsked(ctx, grant.contact_id);
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: 'grant_approved', detail: { grant: grantId } });
  return { ok: true };
}

export async function revokeGrant(ctx: Ctx, grantId: string, reason: string) {
  if (!reason.trim()) throw badRequest('Reason for ending the grant is required.');
  const rows = await query<{ member_id: string; contact_id: string }>(`update portal_grant set revoked_at = $3, revoked_by = $4, revoked_by_name = $5, revoked_reason = $6, updated_at = $3 where agency_id = $1 and id = $2 and revoked_at is null returning member_id, contact_id`, [ctx.agency.id, grantId, now(), ctx.user.id, ctx.user.name, clip(reason, 500)]);
  if (!rows.length) throw notFound('Grant');
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'member', recordId: rows[0]!.member_id, summary: 'Ended a helper’s grant in the member website', reason: clip(reason, 500), ip: ctx.ip, userAgent: ctx.userAgent });
  await logEvent({ agencyId: ctx.agency.id, memberId: rows[0]!.member_id, actorKind: 'staff', actorName: ctx.user.name, action: 'grant_revoked', detail: { grant: grantId } });
  await withdrawApproval(ctx, rows[0]!.contact_id);
  return { ok: true };
}

export interface TodoNotice { sent: boolean; channel: 'sms' | 'email' | null; reasons: string[]; at: string; helpers?: Array<{ name: string; sent: boolean; reasons: string[] }> }

/** Helpers who can sign in and may see this to-do, decided by the same check as their screen. */
async function helpersFor(agency: AgencyRow, member: MemberRow, todo: TodoRow): Promise<ContactRow[]> {
  const grants = await query<GrantRow>(`select ${GRANT_COLUMNS} from portal_grant g join portal_account pa on pa.id = g.account_id and pa.status = 'active' where g.agency_id = $1 and g.member_id = $2 and g.revoked_at is null`, [agency.id, member.id]);
  const contacts = await query<ContactRow>(`select ${CONTACT_COLUMNS} from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null`, [agency.id, member.id]);
  const today = todayIn(agency.timezone);
  const episodeSensitive = Boolean(todo.episode_id && (await sensitiveEpisodes(agency.id, member.id)).has(todo.episode_id));
  const out: ContactRow[] = [];
  for (const grant of grants) {
    const contact = contacts.find((c) => c.id === grant.contact_id);
    if (!contact) continue;
    const viewer = { kind: 'helper' as const, accountId: grant.account_id!, grant: { ...grant, sensitive_ok: await sensitiveAllowed(agency, grant, contact) }, contact };
    if (todoDecision(viewer, member, todo, today).allow && decide(viewer, member, { scope: 'todos', episodeId: todo.episode_id, episodeSensitive }, today).allow) out.push(contact);
  }
  return out;
}
const NO_ACCOUNT = 'The member has no account on the member website yet, so no text or email was sent.';
const hasAccount = async (agencyId: string, memberId: string) => (await query(`select 1 from portal_account where agency_id = $1 and member_id = $2 and status = 'active' limit 1`, [agencyId, memberId])).length > 0;
/** Without an account there is nothing to open, so no notice goes. A staff-assisted member has none either, but the step still becomes a task to tell them. */
const toldBySending = async (agencyId: string, memberId: string) => (await hasAccount(agencyId, memberId)) || (await query(`select 1 from o_member where agency_id = $1 and id = $2 and staff_assisted = true`, [agencyId, memberId])).length > 0;

/** Tells the member that something waits, in the product's neutral words (PORT-099), through the one send function and all its
 *  rules. What happened is kept on the to-do, so staff see when they need to call instead. A failed notice never undoes the to-do. */
async function tellAboutTodo(ctx: Ctx, memberId: string, todoId: string, key: string): Promise<TodoNotice> {
  let notice: TodoNotice;
  try {
    if (!(await toldBySending(ctx.agency.id, memberId))) notice = { sent: false, channel: null, reasons: [NO_ACCOUNT], at: now().toISOString() };
    else {
      const answer = await sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: { memberId }, channel: 'either', use: 'member_notice', about: { object: 'member', id: memberId }, key: `todo:${todoId}:${key}`, page: { item: `/todo/${todoId}`, section: '' } });
      notice = { sent: answer.sent, channel: answer.sent ? answer.channel : null, reasons: answer.sent ? (answer.waits ? [answer.waits] : []) : answer.reasons, at: now().toISOString() };
    }
  } catch (error) {
    logFailure('Member website: the to-do notice was not sent')(error);
    notice = { sent: false, channel: null, reasons: ['The notice could not be sent. Tell the member another way.'], at: now().toISOString() };
  }
  const member = await loadMember(ctx.agency.id, memberId);
  const [todo] = await query<TodoRow>(`select ${TODO_COLUMNS} from portal_todo where agency_id = $1 and id = $2`, [ctx.agency.id, todoId]);
  const helpers: NonNullable<TodoNotice['helpers']> = [];
  for (const contact of member && todo ? await helpersFor(ctx.agency, member, todo) : []) {
    const name = `${contact.first_name} ${contact.last_name}`.trim();
    try {
      const answer = await sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: { helperId: contact.id }, channel: 'either', use: 'member_notice', about: { object: 'member', id: memberId }, key: `todo:${todoId}:${key}:${contact.id}`, page: { item: `/todo/${todoId}`, section: '' } });
      helpers.push({ name, sent: answer.sent, reasons: answer.sent ? [] : answer.reasons });
    } catch (error) { logFailure('Member website: the helper’s to-do notice was not sent')(error); helpers.push({ name, sent: false, reasons: ['The notice could not be sent.'] }); }
  }
  if (helpers.length) notice = { ...notice, helpers };
  await query(`update portal_todo set notice = $3 where id = $1 and agency_id = $2`, [todoId, ctx.agency.id, JSON.stringify(notice)]);
  return notice;
}

/** What a new to-do would send this member, asked before it is made (PORT-098). Nothing is queued or logged. */
async function noticePreview(ctx: Ctx, memberId: string, language: string | null) {
  const words = itemWords(memberLink(ctx.agency), langOf(language), 1, messagingSettings(ctx.agency).displayName);
  if (!(await toldBySending(ctx.agency.id, memberId))) return { sent: false, channel: null, reasons: [NO_ACCOUNT], words };
  const answer = await sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: { memberId }, channel: 'either', use: 'member_notice', ask: true }).catch((error: unknown) => { logFailure('Member website: could not ask what a to-do notice would do')(error); return null; });
  return { sent: answer?.sent === true, channel: answer?.sent ? answer.channel : null, reasons: answer && !answer.sent ? answer.reasons : [], words };
}

/** The approved Spanish of a to-do template, but only while staff send its English words unchanged. */
async function spanishOfTodo(ctx: Ctx, templateId: string, said: { kind: string; title: string; question: string | null; detail: string | null }): Promise<TodoRow['spanish']> {
  const rows = await query<{ id: string; todo_kind: string | null; subject: string | null; body: string; language: string | null; approved: boolean | null }>(
    `select id, todo_kind, subject, body, language, approved from o_message_template where agency_id = $1 and (id = $2 or variant_of_id = $2) and channel = 'todo' and deleted_at is null and coalesce(active, true)`, [ctx.agency.id, templateId]);
  const english = rows.find((r) => r.id === templateId); const es = rows.find((r) => r.language === 'spanish' && r.approved === true);
  if (!english || !es?.subject) return null;
  const asks = said.kind === 'answer' || said.kind === 'confirm' || said.kind === 'rsvp';
  const same = said.kind === english.todo_kind && said.title === english.subject?.trim() && (asks ? said.question === english.body.trim() && !said.detail : said.detail === english.body.trim());
  return same ? { title: es.subject.trim(), question: asks ? es.body.trim() : null, detail: asks ? null : es.body.trim() } : null;
}

/** What happens to a to-do is told on the staff task it was made from, with the file the member sent (TASK-205, TASK-220). */
async function onSourceTask(agencyId: string, taskId: string, subject: string, body: string | null | undefined, userId: string | null, documentId?: string | null): Promise<void> {
  const at = now();
  await query(`insert into activity (agency_id, object, record_id, type, subject, body, occurred_at, user_id, created_at, updated_at) values ($1, 'task', $2, 'note', $3, $4, $5, $6, $5, $5)`, [agencyId, taskId, subject.slice(0, 300), body ?? null, at, userId]);
  if (documentId) await query(`insert into doc_link (agency_id, document_id, object, record_id, created_at) values ($1, $2, 'task', $3, $4) on conflict do nothing`, [agencyId, documentId, taskId, at]);
}

export async function createTodo(ctx: Ctx, memberId: string, input: { /** The staff task it was made from. */ task_id?: string | null; kind: string; title: string; detail?: string | null; question?: string | null; due_on?: string | null; only_member?: boolean; template_id?: string | null; episode_id?: string | null; fact?: string | null; /** The words are Spanish: staff wrote or checked them in Spanish. */ in_spanish?: { title: string }; /** The work it stands for (clinical/plan-work.ts). */ source_key?: string | null }) {
  const member = await loadMember(ctx.agency.id, memberId);
  if (!member) throw notFound('Member');
  if (!(TODO_KINDS as readonly string[]).includes(input.kind)) throw badRequest('Choose what kind of to-do this is.');
  const title = clip(input.title, 160);
  if (!title) throw badRequest('Short title (the member sees it) is required.');
  const question = clip(input.question, 1000) || null;
  const asks = input.kind === 'answer' || input.kind === 'confirm' || input.kind === 'rsvp';
  if (asks && !question) throw badRequest(input.kind === 'answer' ? 'Question is required.' : input.kind === 'rsvp' ? 'Description of what the member is asked to attend or agree to is required.' : 'Description of what the member should confirm is required.');
  const detail = clip(input.detail, 2000) || null;
  if (input.kind === 'review' && !detail) throw badRequest('Write the text the member will read.');
  // A step of an approved care plan keeps the plan's own words.
  const used = input.template_id ? portalSettings(ctx.agency).todo_rules?.[input.template_id] : undefined;
  if (used?.roles?.length && !heldIds(ctx).some((r) => used.roles!.includes(r)) && !input.source_key) throw forbidden('Your role may not send this template.');
  if (used?.due_days && input.due_on === undefined) input = { ...input, due_on: addDays(todayIn(ctx.agency.timezone), used.due_days) };
  if (portalSettings(ctx.agency).todo_templates_only && !input.source_key) {
    const standard = standardSpanish(input.kind, { title, question, detail });
    if (!input.template_id && !standard) throw badRequest('Choose a template. Your agency sends to-dos from templates only.');
    if (!input.template_id) { /* a standard to-do, unchanged */ } else {
    const [template] = await query<{ subject: string | null }>(`select subject from o_message_template where agency_id = $1 and id = $2 and channel = 'todo' and deleted_at is null and coalesce(active, true)`, [ctx.agency.id, input.template_id]);
    if (!template || template.subject?.trim() !== title) throw badRequest('Keep the template’s title. You can add a short note under it.');
    if ((detail?.length ?? 0) > 300 && input.kind !== 'review') throw badRequest('Keep the note under 300 characters.');
    }
  }
  const fact = (TODO_FACTS as readonly string[]).includes(input.fact ?? '') ? input.fact as TodoFact : null;
  if (fact && input.kind !== 'confirm') throw badRequest('Only a to-do that asks the member to confirm can show what is on file.');
  if (fact && !(await verifiedFact(ctx.agency.id, memberId, fact))) throw badRequest(`The member’s ${fact === 'phone' ? 'phone number' : 'email'} is not confirmed, so it cannot be shown to them. Ask them what it is instead.`);
  if (input.episode_id && !(await query(`select 1 from o_episode where agency_id = $1 and id = $2 and member_id = $3 and deleted_at is null`, [ctx.agency.id, input.episode_id, memberId])).length) throw badRequest('Choose one of this member’s episodes.');
  // Made from a staff task (TASK-205): it has to be a task of this member that the person may open.
  if (input.task_id && (await getRecord(ctx, 'task', input.task_id)).member_id !== memberId) throw fieldError('task_id', 'Choose a task of this member.');
  const spanish = input.template_id ? await spanishOfTodo(ctx, input.template_id, { kind: input.kind, title, question, detail }) : input.in_spanish ? { title: input.in_spanish.title, question, detail } : standardSpanish(input.kind, { title, question, detail });
  const at = now();
  const [row] = await query<{ id: string }>(`insert into portal_todo (agency_id, member_id, kind, title, detail, question, due_on, only_member, created_by, created_by_name, created_at, updated_at, spanish, episode_id, fact, source_key, source_task_id) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11,$12,$13,$14,$15,$16) returning id`,
    [ctx.agency.id, memberId, input.kind, title, detail, question, dateOrNull(input.due_on), member.is_minor_consent || (input.only_member ?? false), ctx.user.id, ctx.user.name, at, spanish && JSON.stringify(spanish), input.episode_id ?? null, fact, input.source_key ?? null, input.task_id ?? null]);
  if (input.task_id) await onSourceTask(ctx.agency.id, input.task_id, `Asked the member: “${title}”`, question ?? detail, ctx.user.id);
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: 'todo_created', detail: { id: row!.id, kind: input.kind } });
  // A member who does not use the website is asked in person: that is work for someone, and no message goes out (PORT-097).
  if (!(await hasAccount(ctx.agency.id, memberId))) await createTask(ctx, {
    subject: input.source_key && question ? askSubject(question) : `Ask the member: “${title}”`, // What the member does under their care plan has the day the plan gives it, or none: it is not work of today, and does not stand ahead of the plan's own steps.
    assignee_id: member.care_manager_id ?? ctx.user.id, due_date: dateOrNull(input.due_on) ?? (input.source_key?.startsWith('care_plan_action:') ? null : todayIn(ctx.agency.timezone)), member_id: memberId, episode_id: input.episode_id ?? null, source: 'Member website', source_key: todoKey(row!.id, 'ask'),
    description: 'The member does not use the member website. Ask by phone or in person, then record the answer on the to-do.',
  });
  return { ok: true, id: row!.id, notice: await tellAboutTodo(ctx, memberId, row!.id, 'new') };
}

export async function staffTodoFile(ctx: Ctx, todoId: string): Promise<{ mime: string; data: Buffer }> {
  assertContent(ctx);
  const [todo] = await query<TodoRow>(`select ${TODO_COLUMNS} from portal_todo where agency_id = $1 and id = $2`, [ctx.agency.id, todoId]);
  const file = todo?.response?.file;
  if (!todo || !file) throw notFound('File');
  await logEvent({ agencyId: ctx.agency.id, memberId: todo.member_id, actorKind: 'staff', actorName: ctx.user.name, action: 'todo_file_opened', detail: { id: todo.id } });
  return { mime: file.mime, data: await readUpload(ctx.agency.id, file.sha256) };
}

type Verified = (ctx: Ctx, todoId: string) => Promise<void>;
const verified: Verified[] = [];
/** What a to-do stands for is finished when staff have checked the member's answer. */
export const onTodoVerified = (listener: Verified) => { verified.push(listener); };
export async function staffTodoAction(ctx: Ctx, todoId: string, action: 'verify' | 'return' | 'cancel' | 'reopen', reason?: string | null) {
  const [todo] = await query<TodoRow>(`select ${TODO_COLUMNS} from portal_todo where agency_id = $1 and id = $2`, [ctx.agency.id, todoId]);
  if (!todo) throw notFound('To-do');
  const at = now();
  const why = clip(reason, 500);
  if (action === 'verify') {
    if (todo.status !== 'reported' || !todo.response) throw badRequest('There is nothing reported to verify yet.');
    await query(`update portal_todo set status = 'verified', verified_by = $3, verified_by_name = $4, verified_at = $5, updated_at = $5 where id = $1 and agency_id = $2`, [todo.id, ctx.agency.id, ctx.user.id, ctx.user.name, at]);
    for (const done of verified) await done(ctx, todo.id);
  } else if (action === 'return') {
    if (todo.status !== 'reported') throw badRequest('Only a response that was sent can be returned.');
    if (!why) throw badRequest('Reason is required. The member will see it on the to-do.');
    await query(`update portal_todo set status = 'returned', return_reason = $3, updated_at = $4 where id = $1 and agency_id = $2`, [todo.id, ctx.agency.id, why, at]);
  } else if (action === 'cancel') {
    if (['verified', 'done', 'cancelled'].includes(todo.status)) throw badRequest('This to-do is already closed.');
    if (!why) throw badRequest('Cancellation reason is required.');
    await query(`update portal_todo set status = 'cancelled', cancel_reason = $3, updated_at = $4 where id = $1 and agency_id = $2`, [todo.id, ctx.agency.id, why, at]);
  } else {
    if (todo.status !== 'call_requested') throw badRequest('Only a to-do waiting for a call can be reopened.');
    await query(`update portal_todo set status = 'open', call_requested_at = null, updated_at = $3 where id = $1 and agency_id = $2`, [todo.id, ctx.agency.id, at]);
  }
  // The to-do has moved on, so the work it asked of staff is done. A returned one is the member's turn again.
  await closeTodoWork(ctx, todo.id, action === 'reopen' ? ['call'] : action === 'return' ? ['check', 'change'] : ALL_TODO_WORK);
  // Sent back to them, so it is their turn again and they are told.
  if (action === 'return') await tellAboutTodo(ctx, todo.member_id, todo.id, `returned:${at.getTime()}`);
  await logEvent({ agencyId: ctx.agency.id, memberId: todo.member_id, actorKind: 'staff', actorName: ctx.user.name, action: `todo_${action}`, detail: { id: todo.id, reason: why || null } });
  return { ok: true };
}

/** Staff record the member's answer after a call or visit. It stays unverified until someone verifies it (PORT-244). */
/** Staff finish any to-do together with the member (TASK-214): how it was done and who was there are part of the record. It then waits to be verified like any other. */
export async function staffAnswerTodo(ctx: Ctx, todoId: string, input: { text?: string | null; choice?: string | null; method?: string | null; present?: string | null; document_id?: string | null }) {
  const [todo] = await query<TodoRow>(`select ${TODO_COLUMNS} from portal_todo where agency_id = $1 and id = $2`, [ctx.agency.id, todoId]);
  if (!todo) throw notFound('To-do');
  if (!todoCanRespond(todo)) throw badRequest('This to-do already has a response.');
  if (input.method !== 'in_person' && input.method !== 'phone') throw fieldError('method', 'How it was done: choose in person or by phone.');
  const present = clip(input.present, 200);
  if (!present) throw fieldError('present', 'Who was there is required.');
  let file: NonNullable<TodoRow['response']>['file'];
  if (todo.kind === 'upload') {
    if (!input.document_id) throw fieldError('document_id', 'Choose the file. Add it to the member’s documents first.');
    await getRecord(ctx, 'document', input.document_id);
    const [doc] = await query<{ name: string; mime: string; size: string; sha256: string }>(`select name, mime, size, sha256 from o_document where agency_id = $1 and id = $2 and member_id = $3 and deleted_at is null`, [ctx.agency.id, input.document_id, todo.member_id]);
    if (!doc) throw fieldError('document_id', 'Choose a file of this member.');
    file = { name: doc.name, mime: doc.mime, size: Number(doc.size), sha256: doc.sha256, document_id: input.document_id };
  }
  const problem = responseProblem(todo.kind, { text: input.text, choice: input.choice, hasFile: Boolean(file) });
  if (problem) throw badRequest(problem);
  const at = now();
  await query(`update portal_todo set status = 'reported', response = $3, responded_at = $4, responded_as = 'staff', responded_name = $5, updated_at = $4 where id = $1 and agency_id = $2`,
    [todo.id, ctx.agency.id, JSON.stringify({ text: clip(input.text, 4000) || undefined, choice: input.choice || undefined, method: input.method, present, file }), at, ctx.user.name]);
  if (todo.source_task_id) await onSourceTask(ctx.agency.id, todo.source_task_id, `Answered with the member ${input.method === 'phone' ? 'by phone' : 'in person'}, not verified: “${todo.title}”`, [input.choice, clip(input.text, 4000), file ? `File: ${file.name}` : null, `Present: ${present}`].filter(Boolean).join(' · '), ctx.user.id, file?.document_id);
  // The call was made: that task is done. What was written down still waits to be verified.
  await closeTodoWork(ctx, todo.id, ['call', 'overdue', 'ask']);
  await logEvent({ agencyId: ctx.agency.id, memberId: todo.member_id, actorKind: 'staff', actorName: ctx.user.name, action: 'todo_answered_by_staff', detail: { id: todo.id } });
  return { ok: true };
}

/** Messages staff have not opened: written by the person after this staff member last read the conversation. */
async function unreadBy(ctx: Ctx, rows: Array<{ thread_id: string; direction: string; created_at: Date }>): Promise<number> {
  const seen = new Map((await query<{ thread_id: string; at: Date | null }>(`select thread_id, max(last_read_at) as at from msg_participant where agency_id = $1 and user_id = $2 and thread_id = any($3::uuid[]) group by thread_id`, [ctx.agency.id, ctx.user.id, [...new Set(rows.map((r) => r.thread_id))]])).map((r) => [r.thread_id, r.at]));
  return rows.filter((r) => r.direction === 'in' && !(seen.get(r.thread_id) && seen.get(r.thread_id)! >= r.created_at)).length;
}

/** `thread` is 'member' or 'helper:<contact id>'. */
async function personIn(ctx: Ctx, memberId: string, thread: string): Promise<AppPerson> {
  if (thread === 'member') return { object: 'member', id: memberId, memberId };
  const id = thread.startsWith('helper:') ? thread.slice(7) : '';
  const [contact] = isUuid(id) ? await query(`select 1 from o_member_contact where agency_id = $1 and member_id = $2 and id = $3 and deleted_at is null`, [ctx.agency.id, memberId, id]) : [];
  if (!contact) throw notFound('Conversation');
  return { object: 'member_contact', id, memberId };
}

export async function staffMessages(ctx: Ctx, memberId: string, thread: string) {
  assertContent(ctx);
  if (!ctx.can('conversation.view')) throw forbidden('Your role cannot open conversations.');
  const rows = await appMessages(ctx.agency.id, await personIn(ctx, memberId, thread), ctx);
  await staffRead(ctx, rows);
  return { messages: rows.map((m) => ({ id: m.id, conversation_id: m.thread_id, direction: m.direction, author_name: m.author_name, author_role: m.author_role, body: m.body, created_at: m.created_at, read_at: m.read_at, files: m.attachments.map((a) => ({ id: a.id, name: a.name })) })) };
}

export async function staffSendMessage(ctx: Ctx, memberId: string, thread: string, body: string) {
  assertContent(ctx);
  const text = clip(body, 4000);
  if (!text) throw badRequest('Write a message first.');
  const sent = await toApp(ctx, await personIn(ctx, memberId, thread), text);
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: 'message_sent_by_staff', detail: { id: sent.message!.id, thread } });
  return { ok: true, id: sent.message!.id, notice: sent.prompt?.message?.channel ?? null, no_notice: sent.noNotice ?? [] };
}

/** Builds the view staff use for "what the member sees". Read-only; nothing the check denies to that viewer is included. */
export async function previewView(ctx: Ctx, memberId: string, grantId: string | null): Promise<View> {
  const member = await loadMember(ctx.agency.id, memberId);
  if (!member) throw notFound('Member');
  const today = todayIn(ctx.agency.timezone);
  const base = { agency: ctx.agency, settings: portalSettings(ctx.agency), account: null, user: null, member, today, ip: ctx.ip, preview: true, people: [] as Person[], lang: 'en' as const };
  await logEvent({ agencyId: ctx.agency.id, memberId, actorKind: 'staff', actorName: ctx.user.name, action: 'previewed', detail: { as: grantId ? `grant:${grantId}` : 'member' } });
  if (!grantId) return { ...base, viewer: { kind: 'member', memberId }, self: true, scopes: shownOf(await forMember(ctx.agency, memberId), SCOPES), actorName: displayName(member) };
  const [grant] = await query<GrantRow>(`select ${GRANT_COLUMNS} from portal_grant g where g.agency_id = $1 and g.id = $2 and g.member_id = $3`, [ctx.agency.id, grantId, memberId]);
  if (!grant) throw notFound('Grant');
  const [contact] = await query<ContactRow>(`select ${CONTACT_COLUMNS} from o_member_contact where agency_id = $1 and id = $2`, [ctx.agency.id, grant.contact_id]);
  // The preview stands in for the helper's account, whether or not they have set one up yet.
  const accountId = grant.account_id ?? 'preview';
  const asGrant = { ...grant, account_id: accountId, sensitive_ok: contact ? await sensitiveAllowed(ctx.agency, grant, contact) : [] };
  return { ...base, viewer: { kind: 'helper', accountId, grant: asGrant, contact: contact ?? null }, self: false, scopes: contact ? shownOf(ctx.agency, effectiveScopes(asGrant, contact, member, today)) : [], actorName: contact ? `${contact.first_name} ${contact.last_name}`.trim() : 'Helper' };
}

/** One follow-up task for each grant that ends soon, with no health detail (MEMB-062). Run with the other daily upkeep. */
/** An invitation that nobody used in time gets one follow-up (PORT-016). Nothing is sent again by itself: staff send a new one, which runs every check again. */
export async function followUpUnusedInvites(agencyId?: string): Promise<void> {
  const agencies = await query<AgencyRow>(`select * from agency where status = 'active' ${agencyId ? 'and id = $1' : ''}`, agencyId ? [agencyId] : []);
  for (const agency of agencies) {
    const unused = await query<{ id: string; member_id: string; helper: boolean; lead: string | null; created_by: string | null }>(
      `select i.id, i.member_id, i.contact_id is not null as helper, m.care_manager_id as lead,
              (select user_id from membership where agency_id = i.agency_id and user_id = i.created_by) as created_by from portal_invite i join o_member m on m.id = i.member_id and m.deleted_at is null
        where i.agency_id = $1 and i.kind <> 'assisted' and i.used_at is null and i.revoked_at is null and i.expires_at <= $2 and i.expires_at > $3
          and not (i.contact_id is null and exists (select 1 from portal_account a where a.agency_id = i.agency_id and a.member_id = i.member_id and a.status = 'active'))
          and not exists (select 1 from portal_invite later where later.agency_id = i.agency_id and later.member_id = i.member_id and later.contact_id is not distinct from i.contact_id and (later.used_at is not null or later.created_at > i.created_at))
          and not exists (select 1 from o_task t where t.agency_id = i.agency_id and t.source_key = 'invite_unused:' || i.id)`,
      [agency.id, now(), new Date(now().getTime() - 14 * 86_400_000)]);
    for (const invite of unused) await createTask(systemCtxFor(agency), { subject: invite.helper ? 'Follow up: the helper’s invitation was not used' : 'Follow up: the member website invitation was not used', member_id: invite.member_id, assignee_id: invite.lead ?? invite.created_by, due_date: todayIn(agency.timezone), source: 'Member website', source_key: `invite_unused:${invite.id}`,
      description: 'The invitation expired unused. Ask whether the member wants help with setup, then send a new invitation manually. It isn’t resent automatically.' });
  }
}

export async function remindEndingGrants(agencyId?: string): Promise<void> {
  const agencies = await query<AgencyRow>(`select * from agency where status = 'active' ${agencyId ? 'and id = $1' : ''}`, agencyId ? [agencyId] : []);
  for (const agency of agencies) {
    const today = todayIn(agency.timezone);
    const ending = await query<{ id: string; member_id: string; lead: string | null; expires_on: string }>(
      `select g.id, g.member_id, m.care_manager_id as lead, g.expires_on::text as expires_on from portal_grant g join o_member m on m.id = g.member_id and m.deleted_at is null
        where g.agency_id = $1 and g.revoked_at is null and g.approved_at is not null and g.expires_on between $2::date and $2::date + $3::int
          and not exists (select 1 from o_task t where t.agency_id = g.agency_id and t.source_key = 'grant_expiry:' || g.id)`,
      [agency.id, today, portalSettings(agency).grant_reminder_days]);
    // A parent's or guardian's access stops by itself on the 18th birthday (decide). Staff are asked once to review how the adult
    // member wants to be reached and what needs signing again (PORT-006).
    const grown = await query<{ member_id: string; lead: string | null }>(
      `select distinct g.member_id, m.care_manager_id as lead from portal_grant g join o_member m on m.id = g.member_id and m.deleted_at is null
        where g.agency_id = $1 and g.revoked_at is null and g.basis = 'parent_guardian_of_minor' and m.date_of_birth <= ($2::date - interval '18 years')::date
          and not exists (select 1 from o_task t where t.agency_id = g.agency_id and t.source_key = 'turned_18:' || g.member_id)`, [agency.id, today]);
    for (const member of grown) await createTask(systemCtxFor(agency), { subject: 'Review contact choices and consents: the member turned 18', member_id: member.member_id, assignee_id: member.lead, due_date: today, source: 'Member website', source_key: `turned_18:${member.member_id}`,
      description: 'Parent and guardian access to the member website has ended. Ask the member who may be told about their care and how, and have the member re-sign consents that were signed for them as a minor.' });
    // Someone else's authority over an adult is looked at anew: a conservatorship or court order for a child does not go on by itself (PLAT-114).
    const kept = await query<{ member_id: string; lead: string | null }>(`select distinct g.member_id, m.care_manager_id as lead from portal_grant g join o_member m on m.id = g.member_id and m.deleted_at is null
        where g.agency_id = $1 and g.revoked_at is null and g.basis in ('conservator', 'court_order', 'conservator_or_court') and (m.date_of_birth + interval '18 years')::date between $2::date - 30 and $2::date
          and g.created_at < (m.date_of_birth + interval '18 years') and not exists (select 1 from o_task t where t.agency_id = g.agency_id and t.source_key = 'turned_18_authority:' || g.member_id)`, [agency.id, today]);
    for (const m of kept) await createTask(systemCtxFor(agency), { subject: 'Check the conservatorship or court order: the member turned 18', member_id: m.member_id, assignee_id: m.lead, due_date: today, source: 'Member website', source_key: `turned_18_authority:${m.member_id}`,
      description: 'A helper still sees this member’s information under a conservatorship or court order from before the 18th birthday. Check that it applies to an adult. If it does not, end the helper’s access.' });
    // Old enough for a sign-in of their own. A member born on 29 February has their birthday on 28 February in other years, as in every date the database counts by years.
    const young = agencyHas(agency, 'portal') ? await query<{ member_id: string; lead: string | null }>(`select m.id as member_id, m.care_manager_id as lead from o_member m where m.agency_id = $1 and m.deleted_at is null and coalesce(m.status, 'active') not in ('inactive', 'deceased') and (m.date_of_birth + make_interval(years => $3))::date between $2::date - 30 and $2::date
          and not exists (select 1 from portal_account pa where pa.agency_id = m.agency_id and pa.member_id = m.id) and not exists (select 1 from o_task t where t.agency_id = m.agency_id and t.source_key = 'own_login:' || m.id)`, [agency.id, today, portalSettings(agency).min_member_age]) : [];
    for (const m of young) await createTask(systemCtxFor(agency), { subject: 'Offer the member their own sign-in to the member website', member_id: m.member_id, assignee_id: m.lead, due_date: addDays(today, 14), source: 'Member website', source_key: `own_login:${m.member_id}`,
      description: 'The member is now old enough for a sign-in of their own. Talk with them alone about what a parent or guardian can see, and then invite them on the Member website tab.' });
    // A consent signed for a minor ends at 18: the adult member gets one to-do to sign again (PORT-006). The to-do names no form.
    const ended = await query<{ member_id: string }>(
      `select distinct c.member_id from o_consent c join o_member m on m.id = c.member_id and m.deleted_at is null
        where c.agency_id = $1 and c.deleted_at is null and c.signed_on is not null and c.expires_on = (m.date_of_birth + interval '18 years')::date and c.expires_on between $2::date - 90 and $2::date
          and not exists (select 1 from portal_todo t where t.agency_id = c.agency_id and t.source_key = 'turned_18_consent:' || c.member_id)`, [agency.id, today]);
    for (const member of ended) await createTask(systemCtxFor(agency), { subject: 'Review contact choices and consents: the member turned 18', member_id: member.member_id, assignee_id: null, due_date: today, source: 'Member website', source_key: `turned_18:${member.member_id}`, description: 'A consent signed for a minor ended on the 18th birthday. The member has a to-do to ask for a new one.' });
    for (const member of ended) await createTodo(systemCtxFor(agency), member.member_id, { kind: 'review', title: 'A permission you gave ended when you turned 18. Ask your care team for a new one.', in_spanish: { title: 'Un permiso que dio terminó cuando cumplió 18 años. Pida uno nuevo a su equipo de atención.' }, only_member: true, source_key: `turned_18_consent:${member.member_id}` });
    for (const grant of ending) await createTask(systemCtxFor(agency), { subject: `A helper’s access ends on ${formatDay(grant.expires_on)}: renew it or let it end`, member_id: grant.member_id, assignee_id: grant.lead, due_date: today, source: 'Helper access', source_key: `grant_expiry:${grant.id}` });
  }
}
