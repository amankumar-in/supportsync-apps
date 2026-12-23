// Who may see and do what in the member app. Everything here is a pure function (no database, no clock of
// its own) so the rules can be tested exactly. Every member-facing list and action goes through `decide`.
//
// Order of the check (requirement PORT-058):
//   1. the member looking at their own record is always allowed;
//   2. an item from a service the member consented to alone as a minor is refused to everyone else, whatever grants exist;
//   3. a member under a safety hold is refused to every helper;
//   4. otherwise an active grant that has not ended must cover the item's scope.
// A refusal never tells the helper why: the caller shows the same neutral "nothing to show right now" for every reason.
export const SCOPES = ['appointments', 'todos', 'messages', 'documents', 'care_plan', 'health', 'billing', 'coverage'];
export const isScope = (value) => typeof value === 'string' && SCOPES.includes(value);
/** Why a helper holds a grant. Decides what happens at the member's 18th birthday and what a helper may never be given. */
export const GRANT_BASES = ['parent_guardian_of_minor', 'conservator_or_court', 'member_choice'];
const day = (value) => {
    if (!value)
        return null;
    if (value instanceof Date)
        return value.toISOString().slice(0, 10);
    return String(value).slice(0, 10);
};
/**
 * Age in whole years on a date. A birthday of 29 February is kept on 28 February in years without one (PORT-005),
 * so a person born on 29 February turns 18 at the start of 28 February in a non-leap year.
 */
export function ageOn(dateOfBirth, today) {
    const dob = day(dateOfBirth);
    if (!dob || !/^\d{4}-\d{2}-\d{2}$/.test(dob) || !/^\d{4}-\d{2}-\d{2}$/.test(today))
        return null;
    const year = Number(today.slice(0, 4));
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    let birthday = dob.slice(5);
    if (birthday === '02-29' && !leap)
        birthday = '02-28';
    let age = year - Number(dob.slice(0, 4));
    if (today.slice(5) < birthday)
        age -= 1;
    return age;
}
/** What the family-or-helper record allows at most. A grant can be narrower than this, never wider. */
export function scopeCeiling(contact) {
    const out = [];
    if (contact.may_schedule)
        out.push('appointments');
    if (contact.may_discuss || contact.may_sign)
        out.push('todos');
    if (contact.may_receive_messages)
        out.push('messages');
    if (contact.may_discuss)
        out.push('documents', 'care_plan', 'health', 'billing', 'coverage');
    return out;
}
/** Is the helper's authority on the member record in force on this day? */
export function contactProblem(contact, today) {
    if (!contact || contact.deleted)
        return 'no_grant';
    const revoked = day(contact.revoked_on);
    if (revoked && revoked <= today)
        return 'authority_ended';
    const from = day(contact.valid_from);
    if (from && from > today)
        return 'grant_not_started';
    const until = day(contact.valid_until);
    if (until && until < today)
        return 'authority_ended';
    return null;
}
/** Is the grant itself in force on this day? The last day of a grant is its end date; it is over the day after. */
export function grantProblem(grant, member, today) {
    if (!grant)
        return 'no_grant';
    if (grant.member_id !== member.id)
        return 'not_this_member';
    if (grant.revoked_at)
        return 'grant_revoked';
    const from = day(grant.starts_on);
    if (from && from > today)
        return 'grant_not_started';
    const until = day(grant.expires_on);
    if (until && until < today)
        return 'grant_expired';
    // A parent's or guardian's grant ends at the start of the member's 18th birthday (PORT-006).
    if (grant.basis === 'parent_guardian_of_minor') {
        const age = ageOn(member.date_of_birth, today);
        if (age === null || age >= 18)
            return 'turned_18';
    }
    return null;
}
/** The scopes a helper really has today: the grant's scopes, cut down to what the family-or-helper record allows. */
export function effectiveScopes(grant, contact, member, today) {
    if (!grant || !contact)
        return [];
    if (member.is_minor_consent || member.safety_hold)
        return [];
    if (grantProblem(grant, member, today) || contactProblem(contact, today))
        return [];
    if (grant.contact_id !== contact.id || contact.member_id !== member.id)
        return [];
    const ceiling = new Set(scopeCeiling(contact));
    return grant.scopes.filter(isScope).filter((s) => ceiling.has(s));
}
/** The one visibility check. Returns allow or deny with the reason; the reason is for the log, never for the helper. */
export function decide(viewer, member, item, today) {
    if (viewer.kind === 'member') {
        return viewer.memberId === member.id ? { allow: true, reason: 'own_record' } : { allow: false, reason: 'not_this_member' };
    }
    if (item.minorConsent || member.is_minor_consent)
        return { allow: false, reason: 'minor_consent' };
    if (member.safety_hold)
        return { allow: false, reason: 'safety_hold' };
    if (!viewer.grant || viewer.grant.account_id !== viewer.accountId)
        return { allow: false, reason: 'no_grant' };
    const grantIssue = grantProblem(viewer.grant, member, today);
    if (grantIssue)
        return { allow: false, reason: grantIssue };
    if (!viewer.contact || viewer.contact.id !== viewer.grant.contact_id || viewer.contact.member_id !== member.id)
        return { allow: false, reason: 'no_grant' };
    const contactIssue = contactProblem(viewer.contact, today);
    if (contactIssue)
        return { allow: false, reason: contactIssue };
    if (item.sensitive)
        return { allow: false, reason: 'sensitive' };
    const ceiling = scopeCeiling(viewer.contact);
    if (!viewer.grant.scopes.includes(item.scope) || !ceiling.includes(item.scope))
        return { allow: false, reason: 'outside_scope' };
    return { allow: true, reason: 'grant' };
}
/**
 * Filters a list for a viewer. This is the single place the minor-consent rule is applied to lists, so that
 * a parent or guardian gets no item, no count and no gap that shows something was left out.
 */
export function visibleItems(viewer, member, items, describe, today) {
    return items.filter((item) => decide(viewer, member, describe(item), today).allow);
}
/** May the helper appear to be helping this member at all? False gives the same neutral screen as "no grant". */
export function helperCanOpen(viewer, member, today) {
    if (viewer.kind === 'member')
        return viewer.memberId === member.id;
    return effectiveScopes(viewer.grant, viewer.contact, member, today).length > 0 && viewer.grant?.account_id === viewer.accountId;
}
// ---------- To-dos ----------
export const TODO_KINDS = ['answer', 'upload', 'confirm', 'rsvp', 'review'];
/** What a paper or photo is, as the person sending it says (PORT-093). */
export const UPLOAD_CATEGORIES = ['id', 'insurance', 'income', 'other'];
/** What a confirm to-do may show a member, and only once it is verified as theirs (PORT-079). */
export const TODO_FACTS = ['phone', 'email'];
export const TODO_STATES = ['open', 'reported', 'verified', 'returned', 'call_requested', 'done', 'cancelled'];
/** States that still need something from the member. Only these are listed under "Things we need from you". */
export const todoIsOpen = (todo) => todo.status === 'open' || todo.status === 'returned';
/** States a member or helper may answer from. A call request can still be answered in the app if they change their mind. */
export const todoCanRespond = (todo) => todo.status === 'open' || todo.status === 'returned' || todo.status === 'call_requested';
const describeTodo = (todo) => ({ scope: 'todos', minorConsent: todo.only_member });
/** The to-dos a viewer may see, soonest due first; to-dos without a due date come last, oldest first. */
export function visibleTodos(viewer, member, todos, today) {
    return visibleItems(viewer, member, todos.filter((t) => t.member_id === member.id), describeTodo, today)
        .sort((a, b) => (a.due_on ?? '9999-12-31').localeCompare(b.due_on ?? '9999-12-31') || String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')));
}
export function todoDecision(viewer, member, todo, today) {
    if (todo.member_id !== member.id)
        return { allow: false, reason: 'not_this_member' };
    return decide(viewer, member, describeTodo(todo), today);
}
/** Checks a response before it is stored (PORT-078). Returns a plain-language problem, or null when it is fine. */
export function responseProblem(kind, input) {
    if (kind === 'upload')
        return input.hasFile ? null : 'Choose a file or take a photo first.';
    if (kind === 'confirm')
        return input.choice === 'correct' || (input.choice === 'needs_change' && Boolean(input.text?.trim())) ? null : input.choice === 'needs_change' ? 'Tell us what needs to change.' : 'Choose “Correct” or “Needs change”.';
    if (kind === 'rsvp')
        return input.choice === 'yes' || input.choice === 'no' || (input.choice === 'change' && Boolean(input.text?.trim())) ? null : input.choice === 'change' ? 'Tell us what you would like to change.' : 'Choose “Yes”, “No” or “Ask to change”.';
    if (kind === 'review')
        return input.choice === 'read' ? null : 'Say that you have read it.';
    return input.text?.trim() ? null : 'Write your answer first.';
}
export const MAX_INVITE_ATTEMPTS = 5;
/** An invitation works once, before it ends, and locks after too many wrong answers. Every failure looks the same to the person. */
export function inviteUsable(invite, at) {
    if (!invite || invite.used_at || invite.revoked_at)
        return false;
    if (invite.attempts >= MAX_INVITE_ATTEMPTS)
        return false;
    return new Date(invite.expires_at).getTime() > at.getTime();
}
/** Research default, kept as a setting marked "not confirmed": under this age a member gets no sign-in of their own. */
export const DEFAULT_MIN_MEMBER_AGE = 12;
export function memberMayHaveAccount(dateOfBirth, today, minAge = DEFAULT_MIN_MEMBER_AGE) {
    const age = ageOn(dateOfBirth, today);
    return age !== null && age >= minAge;
}
/** Notification wording never carries a title, a service or a name (PORT-099). */
export const NEUTRAL_NOTICE = { normal: 'You have 1 item to review.', discreet: 'New notification' };
