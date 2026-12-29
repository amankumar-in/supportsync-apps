// Who may see and do what in the member app. Everything here is a pure function (no database, no clock of
// its own) so the rules can be tested exactly. Every member-facing list and action goes through `decide`.
//
// Order of the check (requirement PORT-058):
//   1. the member looking at their own record is always allowed;
//   2. an item from a service the member consented to alone as a minor is refused to everyone else, whatever grants exist;
//   3. a member under a safety hold is refused to every helper;
//   4. otherwise an active grant that has not ended must cover the item's scope.
// A refusal never tells the helper why: the caller shows the same neutral "nothing to show right now" for every reason.
import { timeOf } from '../../lib/agency-date.js';
import { emancipatedOf } from '../documents/who-signs.js';

export const SCOPES = ['appointments', 'todos', 'messages', 'documents', 'care_plan', 'health', 'billing', 'coverage', 'notes'] as const;
export type Scope = (typeof SCOPES)[number];
export const isScope = (value: unknown): value is Scope => typeof value === 'string' && (SCOPES as readonly string[]).includes(value);

/** Why a helper holds a grant. Decides what happens at the member's 18th birthday and what a helper may never be given. */
// 'conservator_or_court' is how grants recorded before the two were told apart are kept; it is not offered for a new one.
export const GRANT_BASES = ['parent_guardian_of_minor', 'conservator', 'court_order', 'member_choice', 'conservator_or_court'] as const;
export type GrantBasis = (typeof GRANT_BASES)[number];

/** The part of a member record the rules need. */
export interface MemberFacts {
  id: string;
  date_of_birth: string | null;
  safety_hold: boolean;
  /** The member consents to their own care as a minor: the whole record stays out of a parent's or guardian's view. */
  is_minor_consent: boolean;
  emancipated_basis?: string | null;
  emancipated_on?: string | null;
}

/** The family-or-helper record staff keep on the member (record type member_contact). It is the ceiling for any grant. */
export interface ContactFacts {
  id: string;
  member_id: string;
  is_guardian: boolean;
  may_discuss: boolean;
  may_schedule: boolean;
  may_receive_messages: boolean;
  may_sign: boolean;
  valid_from: string | null;
  valid_until: string | null;
  revoked_on: string | null;
  deleted: boolean;
  /** The member asked us not to share with them, and we agreed (modules/compliance/limits.ts). */ limited?: boolean | null;
}

/** The recorded permission for one helper account to act for one member. */
export interface GrantFacts {
  id: string;
  member_id: string;
  contact_id: string;
  account_id: string | null;
  scopes: string[];
  basis: GrantBasis;
  starts_on: string | null;
  expires_on: string | null;
  revoked_at: string | null;
  /** Empty until the person who approves it has: a grant gives nothing before that (MEMB-058). Left out: approved. */
  approved_at?: string | Date | null;
  /** The Episodes the helper was limited to. Empty: every Episode that is not sensitive. */
  episodes?: string[];
  /** Of the named sensitive Episodes, those the member's permission on file covers today. Worked out when the grant is read. */
  sensitive_ok?: string[];
}

export type Viewer =
  | { kind: 'member'; memberId: string }
  | { kind: 'helper'; accountId: string; grant: GrantFacts | null; contact: ContactFacts | null };

export interface Item {
  scope: Scope;
  /** The item belongs to a service the member consented to alone as a minor, or staff marked it "only the member". */
  minorConsent?: boolean;
  /** Marked sensitive by staff (sensitive document, sensitive service). Never shown to a helper in this release. */
  sensitive?: boolean;
  /** The Episode the item belongs to, when it belongs to one, and whether that Episode is sensitive (modules/members/episode-privacy.ts). */
  episodeId?: string | null;
  episodeSensitive?: boolean;
}

export type DenyReason = 'not_this_member' | 'minor_consent' | 'safety_hold' | 'no_grant' | 'grant_revoked' | 'grant_not_started' | 'grant_expired' | 'turned_18' | 'authority_ended' | 'outside_scope' | 'outside_episode' | 'not_approved' | 'sensitive' | 'not_shown' | 'member_limit';
export type Decision = { allow: true; reason: 'own_record' | 'grant' | 'on_file' } | { allow: false; reason: DenyReason };

const day = (value: string | Date | null | undefined): string | null => {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
};

/**
 * Age in whole years on a date. A birthday of 29 February is kept on 28 February in years without one (PORT-005),
 * so a person born on 29 February turns 18 at the start of 28 February in a non-leap year.
 */
export function ageOn(dateOfBirth: string | null | undefined, today: string): number | null {
  const dob = day(dateOfBirth);
  if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob) || !/^\d{4}-\d{2}-\d{2}$/.test(today)) return null;
  const year = Number(today.slice(0, 4));
  const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
  let birthday = dob.slice(5);
  if (birthday === '02-29' && !leap) birthday = '02-28';
  let age = year - Number(dob.slice(0, 4));
  if (today.slice(5) < birthday) age -= 1;
  return age;
}

/** What the family-or-helper record allows at most. A grant can be narrower than this, never wider. */
export function scopeCeiling(contact: Pick<ContactFacts, 'may_discuss' | 'may_schedule' | 'may_receive_messages' | 'may_sign'>): Scope[] {
  const out: Scope[] = [];
  if (contact.may_schedule) out.push('appointments');
  if (contact.may_discuss || contact.may_sign) out.push('todos');
  if (contact.may_receive_messages) out.push('messages');
  if (contact.may_discuss) out.push('documents', 'care_plan', 'health', 'billing', 'coverage', 'notes');
  return out;
}

/** Is the helper's authority on the member record in force on this day? */
export function contactProblem(contact: ContactFacts | null, today: string): DenyReason | null {
  if (!contact || contact.deleted) return 'no_grant';
  if (contact.limited) return 'member_limit';
  const revoked = day(contact.revoked_on);
  if (revoked && revoked <= today) return 'authority_ended';
  const from = day(contact.valid_from);
  if (from && from > today) return 'grant_not_started';
  const until = day(contact.valid_until);
  if (until && until < today) return 'authority_ended';
  return null;
}

/**
 * May staff talk with this person about the member's care, and why (MEMB-049, MEMB-065). The one rule for the helper page, calls, the
 * outreach log and forms. It rests on a signed release or on legal authority a person has checked, never on website access.
 * `released` is what canDisclose says for this person; `adult` is whether the member is 18 or older.
 */
export function mayDiscussCare(contact: ContactFacts & { relationship?: string | null; authority_verified_on?: unknown; authority_covers?: string | null; outside_safety_hold?: boolean | null }, member: { safety_hold?: boolean | null; is_minor_consent?: boolean | null; adult: boolean }, today: string, released: boolean): { yes: boolean; basis: 'consent' | 'authority' | 'none'; why: string } {
  const no = (why: string) => ({ yes: false, basis: 'none' as const, why });
  if (member.safety_hold && !contact.outside_safety_hold) return no('a safety hold is on this member');
  if (member.is_minor_consent) return no('the member consents to their own care');
  const ended = contactProblem(contact, today);
  if (ended === 'member_limit') return no('the member asked us not to share with them');
  if (ended) return no(ended === 'grant_not_started' ? 'their permission has not started yet' : 'their permission has ended');
  if (released) return { yes: true, basis: 'consent', why: 'the member signed a release' };
  if (!contact.is_guardian && !contact.may_sign) return no('no signed release or legal authority is on file');
  if (!contact.authority_verified_on) return no('their legal authority has not been checked yet');
  if (contact.authority_covers === 'money') return no('their document covers finances only, not care');
  const forCare = contact.authority_covers === 'health_care' || contact.authority_covers === 'both';
  if (member.adult && !contact.is_guardian && !forCare && ['parent', 'foster_parent', 'other_relative', 'friend'].includes(contact.relationship ?? '')) return no('the member is an adult, so they need documented legal authority');
  // A signing authority can be for money only. Care is told on it only where what it covers is known: a guardian, or the parent of a child.
  if (!contact.is_guardian && !forCare && !(!member.adult && ['parent', 'foster_parent'].includes(contact.relationship ?? ''))) return no('check what the document covers');
  const day = new Date(contact.authority_verified_on as string).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
  return { yes: true, basis: 'authority', why: `legal authority checked ${day}` };
}

/** Is the grant itself in force on this day? The last day of a grant is its end date; it is over the day after. */
export function grantProblem(grant: GrantFacts | null, member: MemberFacts, today: string): DenyReason | null {
  if (!grant) return 'no_grant';
  if (grant.member_id !== member.id) return 'not_this_member';
  if (grant.revoked_at) return 'grant_revoked';
  if (grant.approved_at === null) return 'not_approved';
  const from = day(grant.starts_on);
  if (from && from > today) return 'grant_not_started';
  const until = day(grant.expires_on);
  if (until && until < today) return 'grant_expired';
  // A parent's or guardian's grant ends at the start of the member's 18th birthday (PORT-006).
  if (grant.basis === 'parent_guardian_of_minor') {
    const age = ageOn(member.date_of_birth, today);
    if (age === null || age >= 18 || emancipatedOf(member, today)) return 'turned_18';
  }
  return null;
}

/** The scopes a helper really has today: the grant's scopes, cut down to what the family-or-helper record allows. */
export function effectiveScopes(grant: GrantFacts | null, contact: ContactFacts | null, member: MemberFacts, today: string): Scope[] {
  if (!grant || !contact) return [];
  if (member.is_minor_consent || member.safety_hold) return [];
  if (grantProblem(grant, member, today) || contactProblem(contact, today)) return [];
  if (grant.contact_id !== contact.id || contact.member_id !== member.id) return [];
  const ceiling = new Set(scopeCeiling(contact));
  return grant.scopes.filter(isScope).filter((s) => ceiling.has(s));
}

/** The one visibility check. Returns allow or deny with the reason; the reason is for the log, never for the helper. */
export function decide(viewer: Viewer, member: MemberFacts, item: Item, today: string): Decision {
  if (viewer.kind === 'member') {
    return viewer.memberId === member.id ? { allow: true, reason: 'own_record' } : { allow: false, reason: 'not_this_member' };
  }
  if (item.minorConsent || member.is_minor_consent) return { allow: false, reason: 'minor_consent' };
  if (member.safety_hold) return { allow: false, reason: 'safety_hold' };
  if (!viewer.grant || viewer.grant.account_id !== viewer.accountId) return { allow: false, reason: 'no_grant' };
  const grantIssue = grantProblem(viewer.grant, member, today);
  if (grantIssue) return { allow: false, reason: grantIssue };
  if (!viewer.contact || viewer.contact.id !== viewer.grant.contact_id || viewer.contact.member_id !== member.id) return { allow: false, reason: 'no_grant' };
  const contactIssue = contactProblem(viewer.contact, today);
  if (contactIssue) return { allow: false, reason: contactIssue };
  if (item.sensitive) return { allow: false, reason: 'sensitive' };
  if (item.episodeId) {
    const named = viewer.grant.episodes ?? [];
    if (named.length && !named.includes(item.episodeId)) return { allow: false, reason: 'outside_episode' };
    // A sensitive Episode is never included unless it is named and the member's permission for it is on file.
    if (item.episodeSensitive && !(viewer.grant.sensitive_ok ?? []).includes(item.episodeId)) return { allow: false, reason: 'sensitive' };
  }
  const ceiling = scopeCeiling(viewer.contact);
  if (!viewer.grant.scopes.includes(item.scope) || !ceiling.includes(item.scope)) return { allow: false, reason: 'outside_scope' };
  return { allow: true, reason: 'grant' };
}

/**
 * The same check for a helper who is reached away from the website: a notice, an invitation, a records request. There may be no account and no grant, so the
 * helper's record is the limit. `inPlace`: a legal guardian who stands in the member's place (45 CFR 164.502(g)). `episodes`: those a grant was limited to.
 */
export function decideContact(contact: (ContactFacts & { outside_safety_hold?: boolean | null }) | null, member: MemberFacts, item: Item, today: string, more: { inPlace?: boolean; episodes?: string[] } = {}): Decision {
  const no = (reason: DenyReason): Decision => ({ allow: false, reason });
  if (item.minorConsent || member.is_minor_consent) return no('minor_consent');
  if (!contact) return no('no_grant');
  if (contact.member_id !== member.id) return no('not_this_member');
  if (member.safety_hold && !contact.outside_safety_hold) return no('safety_hold');
  const issue = contactProblem(contact, today); if (issue) return no(issue);
  if (item.sensitive || item.episodeSensitive) return no('sensitive');
  if (item.episodeId && more.episodes?.length && !more.episodes.includes(item.episodeId)) return no('outside_episode');
  if (!more.inPlace && !scopeCeiling(contact).includes(item.scope)) return no('outside_scope');
  return { allow: true, reason: 'on_file' };
}

/**
 * Filters a list for a viewer. This is the single place the minor-consent rule is applied to lists, so that
 * a parent or guardian gets no item, no count and no gap that shows something was left out.
 */
export function visibleItems<T>(viewer: Viewer, member: MemberFacts, items: T[], describe: (item: T) => Item, today: string): T[] {
  return items.filter((item) => decide(viewer, member, describe(item), today).allow);
}

/** May the helper appear to be helping this member at all? False gives the same neutral screen as "no grant". */
export function helperCanOpen(viewer: Viewer, member: MemberFacts, today: string): boolean {
  if (viewer.kind === 'member') return viewer.memberId === member.id;
  return effectiveScopes(viewer.grant, viewer.contact, member, today).length > 0 && viewer.grant?.account_id === viewer.accountId;
}

// ---------- To-dos ----------

export const TODO_KINDS = ['answer', 'upload', 'confirm', 'rsvp', 'review'] as const;
/** What a paper or photo is, as the person sending it says (PORT-093). */
export const UPLOAD_CATEGORIES = ['id', 'insurance', 'income', 'directive', 'other'] as const;
export type UploadCategory = (typeof UPLOAD_CATEGORIES)[number];
export type TodoKind = (typeof TODO_KINDS)[number];
/** What a confirm to-do may show a member, and only once it is verified as theirs (PORT-079). */
export const TODO_FACTS = ['phone', 'email'] as const;
export type TodoFact = (typeof TODO_FACTS)[number];
export const TODO_STATES = ['open', 'reported', 'verified', 'returned', 'call_requested', 'done', 'cancelled'] as const;
export type TodoState = (typeof TODO_STATES)[number];

export interface TodoFacts { id: string; member_id: string; kind: string; status: string; due_on: string | null; only_member: boolean; created_at?: string | Date }

/** States that still need something from the member. Only these are listed under "Things we need from you". */
export const todoIsOpen = (todo: Pick<TodoFacts, 'status'>) => todo.status === 'open' || todo.status === 'returned';
/** States a member or helper may answer from. A call request can still be answered in the app if they change their mind. */
export const todoCanRespond = (todo: Pick<TodoFacts, 'status'>) => todo.status === 'open' || todo.status === 'returned' || todo.status === 'call_requested';

const describeTodo = (todo: TodoFacts): Item => ({ scope: 'todos', minorConsent: todo.only_member });

/** The to-dos a viewer may see, soonest due first; to-dos without a due date come last, oldest first. */
export function visibleTodos<T extends TodoFacts>(viewer: Viewer, member: MemberFacts, todos: T[], today: string): T[] {
  return visibleItems(viewer, member, todos.filter((t) => t.member_id === member.id), describeTodo, today)
    .sort((a, b) => (a.due_on ?? '9999-12-31').localeCompare(b.due_on ?? '9999-12-31') || timeOf(a.created_at) - timeOf(b.created_at));
}

export function todoDecision(viewer: Viewer, member: MemberFacts, todo: TodoFacts, today: string): Decision {
  if (todo.member_id !== member.id) return { allow: false, reason: 'not_this_member' };
  return decide(viewer, member, describeTodo(todo), today);
}

/** Checks a response before it is stored (PORT-078). Returns a plain-language problem, or null when it is fine. */
export function responseProblem(kind: string, input: { text?: string | null; choice?: string | null; hasFile?: boolean }): string | null {
  if (kind === 'upload') return input.hasFile ? null : 'Choose a file or take a photo first.';
  if (kind === 'confirm') return input.choice === 'correct' || (input.choice === 'needs_change' && Boolean(input.text?.trim())) ? null : input.choice === 'needs_change' ? 'Tell us what needs to change.' : 'Choose “Correct” or “Needs change”.';
  if (kind === 'rsvp') return input.choice === 'yes' || input.choice === 'no' || (input.choice === 'change' && Boolean(input.text?.trim())) ? null : input.choice === 'change' ? 'Tell us what you would like to change.' : 'Choose “Yes”, “No” or “Ask to change”.';
  if (kind === 'review') return input.choice === 'read' ? null : 'Confirm that you read it.';
  return input.text?.trim() ? null : 'Write your answer first.';
}

// ---------- Invitations ----------

export interface InviteFacts { expires_at: string | Date; used_at: string | Date | null; revoked_at: string | Date | null; attempts: number }
export const MAX_INVITE_ATTEMPTS = 5;

/** An invitation works once, before it ends, and locks after too many wrong answers. Every failure looks the same to the person. */
export function inviteUsable(invite: InviteFacts | null | undefined, at: Date, tries: number = MAX_INVITE_ATTEMPTS): boolean {
  if (!invite || invite.used_at || invite.revoked_at) return false;
  if (invite.attempts >= tries) return false;
  return new Date(invite.expires_at).getTime() > at.getTime();
}

/** Research default, kept as a setting marked "not confirmed": under this age a member gets no sign-in of their own. */
export const DEFAULT_MIN_MEMBER_AGE = 12;
export function memberMayHaveAccount(dateOfBirth: string | null, today: string, minAge = DEFAULT_MIN_MEMBER_AGE): boolean {
  const age = ageOn(dateOfBirth, today);
  return age !== null && age >= minAge;
}

/** Notification wording never carries a title, a service or a name (PORT-099). */
export const NEUTRAL_NOTICE = { normal: 'You have 1 item to review.', discreet: 'New notification' } as const;
