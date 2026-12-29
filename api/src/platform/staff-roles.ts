// More than one role per person, each with its dates, and what no role can ever be given.
// Precedent: Salesforce permission sets beside a profile, and its rule that a permission is held when any of them gives it. Two roles add up; how far each
// reaches (own, team, all records) stays with the record types that role opens, so a second role never widens what the first one shows.
import { query } from '../db/client.js';
import { dayIn } from '../lib/agency-date.js';
import { now } from '../lib/clock.js';
import { NEVER_TRAINEE } from './default-roles.js';
import { registerDdl } from './ddl.js';
import { getObject } from './registry.js';

registerDdl(
  `alter table role add column if not exists based_on text`,
  `alter table role add column if not exists assigned_at timestamptz`,
  `alter table role add column if not exists retired_at timestamptz`,
  // The administrator of a real agency opens no cases (`adminWithoutCases`); new record types and permissions about members do not come to this role by themselves.
  `alter table role add column if not exists no_cases boolean not null default false`,
  `alter table membership add column if not exists access_ends_on date`,
  `create table if not exists staff_role (
     id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, role_id uuid not null references role(id),
     starts_on date, ends_on date, added_by text, created_at timestamptz not null)`,
  `create unique index if not exists staff_role_one on staff_role (agency_id, user_id, role_id)`,
  // A role that somebody ever had is kept, so that the audit trail goes on naming it.
  `create or replace function role_was_given() returns trigger language plpgsql as $f$ begin update role set assigned_at = coalesce(new.updated_at, new.created_at) where id = new.role_id and assigned_at is null; return new; end $f$`,
  `create or replace function role_was_added() returns trigger language plpgsql as $f$ begin update role set assigned_at = new.created_at where id = new.role_id and assigned_at is null; return new; end $f$`,
  `drop trigger if exists role_was_given on membership`, `create trigger role_was_given after insert or update of role_id on membership for each row execute function role_was_given()`,
  `drop trigger if exists role_was_added on staff_role`, `create trigger role_was_added after insert on staff_role for each row execute function role_was_added()`,
  `update role r set assigned_at = r.created_at where r.assigned_at is null and exists (select 1 from membership m where m.role_id = r.id)`,
  // Everything a person may do through any of their roles today. A list of people who may do something asks here, not the main role alone.
  `create or replace function held_permissions(agency uuid, who text) returns text[] language sql stable as $f$
     select coalesce(array_agg(distinct p), '{}') from (
       select unnest(r.permissions) as p from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2
       union all select unnest(r.permissions) from staff_role s join role r on r.id = s.role_id where s.agency_id = $1 and s.user_id = $2
         and (s.starts_on is null or s.starts_on <= agency_day($1, now())) and (s.ends_on is null or s.ends_on >= agency_day($1, now()))) x $f$`,
  // The keys of those roles, with the standard role a copy was made from: what is asked of a role is asked of its copies and of a second role too.
  `create or replace function held_role_keys(agency uuid, who text) returns text[] language sql stable as $f$
     select coalesce(array_agg(distinct k) filter (where k is not null), '{}') from (
       select r.key as k from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 union all select r.based_on from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2
       union all select unnest(array[r.key, r.based_on]) from staff_role s join role r on r.id = s.role_id where s.agency_id = $1 and s.user_id = $2
         and (s.starts_on is null or s.starts_on <= agency_day($1, now())) and (s.ends_on is null or s.ends_on >= agency_day($1, now()))) x $f$`,
);

/** `within`: every record of the programs and sites a person is held to (`within.ts`). Never on a role, only on a person whose role shows all. */
export type Reach = 'own' | 'team' | 'within' | 'all';
export interface RolePart { id: string; key: string; name: string; based_on: string | null; permissions: string[]; record_access: Reach; starts_on?: string | null; ends_on?: string | null }

/** The further roles of a person, beside the main one (`m` is the membership). */
export const MORE_ROLES = `(select coalesce(json_agg(json_build_object('id', x.id, 'key', x.key, 'name', x.name, 'based_on', x.based_on, 'permissions', x.permissions, 'record_access', x.record_access, 'starts_on', s.starts_on, 'ends_on', s.ends_on) order by x.name), '[]') from staff_role s join role x on x.id = s.role_id where s.agency_id = m.agency_id and s.user_id = m.user_id) as more_roles`;

/** The members this person is, or acts for as a helper, by their own sign-in to the member website (`m` is the membership). At work they never open them: they read their own records there (PLAT-041). */
export const OWN_MEMBERS = `(select array_agg(distinct x.member_id::text) from (select pa.member_id from portal_account pa where pa.agency_id = m.agency_id and pa.user_id = m.user_id and pa.member_id is not null
  union all select g.member_id from portal_account pa join portal_grant g on g.agency_id = pa.agency_id and g.account_id = pa.id and g.revoked_at is null where pa.agency_id = m.agency_id and pa.user_id = m.user_id) x) as own_members`;

const ORDER: Reach[] = ['own', 'team', 'within', 'all'];
const widest = (of: Reach[]): Reach => ORDER[Math.max(...of.map((r) => ORDER.indexOf(r)))]!;

/** What a person holds today through all their roles. */
export function together(main: RolePart, more: RolePart[], timezone: string): { permissions: string[]; roles: RolePart[]; record_access: Reach; reach: (object: string) => Reach } {
  const today = dayIn(timezone, now()); const roles = [main, ...more.filter((r) => (!r.starts_on || r.starts_on <= today) && (!r.ends_on || r.ends_on >= today))];
  const held = roles.map((r) => ({ role: r, may: new Set(r.permissions.filter((p) => !lockOf(r, p))) })); const all = new Set(held.flatMap((h) => [...h.may]));
  // Somebody in training and an auditor stay limited. A second role is refused to them (workforce/leaving.ts), so this only guards what is on file.
  const limited = roles.find(limitsOf); if (limited) for (const p of [...all]) if (lockOf(limited, p)) all.delete(p);
  return { permissions: [...all], roles, record_access: widest(roles.map((r) => r.record_access)),
    reach: (object) => { const by = held.filter((h) => h.may.has(`${object}.view`)); return by.length ? widest(by.map((h) => h.role.record_access)) : 'own'; } };
}
/** How far a person sees in one record type: with two roles, only the ones that open this type count. */
export const reachOf = (ctx: { role: { record_access: Reach; reach?: (object: string) => Reach } }, object: string): Reach => ctx.role.reach?.(object) ?? ctx.role.record_access;

/** The IDs of every role a person holds today. */
export const heldIds = (ctx: { role: { id: string; held?: Array<{ id: string }> } }): string[] => (ctx.role.held?.map((r) => r.id) ?? [ctx.role.id]).filter(Boolean); // The system's own work holds no role.

// ---------- What a role cannot be given ----------
/** Decisions that must stay with a standard role, because the person who makes them must not be the one who asks. */
const PROTECTED: Record<string, string> = {
  'privacy.grant_sensitive': 'Only the privacy officer and the agency administrator can approve access to restricted records.',
  'privacy.access_review': 'Only the privacy officer and the agency administrator can review access.',
  'compliance.legal_hold': 'Only the privacy officer and the agency administrator place and release legal holds.',
  'data.approve_export': 'Only the privacy officer and the agency administrator approve an export of the agency’s data.',
  'data.approve_disposal': 'Only the privacy officer and the agency administrator approve the disposal of records.',
  'address.reveal': 'Only the safety administrator, the privacy officer and the agency administrator see confidential addresses.',
  'safety.lift_hold': 'Only a supervisor and a safety administrator lift a safety hold.',
};
/** Named one by one: they open something about a member without belonging to a record type of care. */
const KEPT_FROM_HR = new Set(['phi.sensitive', 'phi.break_glass', 'messaging.members', 'portal.content', 'intake.mailbox', 'plan_form.attest', 'plan_form.finalize', 'plan_form.send', 'data.merge_members', 'compliance.review_withheld', 'address.reveal', 'dv.roster', 'foster.manage']);
const TRAINEE_NEVER = new Set<string>([...NEVER_TRAINEE, 'data.export', 'data.export_health', 'episode.export_rows', 'lead.export_health', 'plan_form.attest', 'plan_form.finalize', 'plan_form.send', 'notes.cosign', 'notes.approve_funds']);
const kindOf = (role: { key: string; based_on?: string | null }) => role.based_on ?? role.key;
/** A role that limits the person who holds it, so that it cannot stand beside another. */
export const limitsOf = (role: { key: string; based_on?: string | null }): boolean => ['trainee', 'auditor'].includes(kindOf(role));
/** Somebody in training, also with a role that the agency made from the Trainee role. */
export const isTrainee = (ctx: { role: { key: string; held?: Array<{ key: string; based_on?: string | null }> } }): boolean => (ctx.role.held ?? [ctx.role]).some((r) => kindOf(r) === 'trainee');
/** Why this role can never hold this permission, or null. */
export function lockOf(role: { key: string; based_on?: string | null }, permission: string): string | null {
  const kind = kindOf(role); const [object, action] = [permission.slice(0, permission.lastIndexOf('.')), permission.slice(permission.lastIndexOf('.') + 1)];
  if (role.key.startsWith('custom_') && PROTECTED[permission]) return PROTECTED[permission]!;
  if (permission === 'safety.lift_hold' && !['supervisor', 'safety_administrator'].includes(kind)) return PROTECTED[permission]!;
  if (kind === 'trainee') {
    if (TRAINEE_NEVER.has(permission) || (['export', 'print', 'approve'].includes(action) && getObject(object))) return 'Someone in training never exports, prints, attests or approves.';
    if (permission.startsWith('billing.') || getObject(object)?.group === 'billing') return 'Someone in training has no access to billing.';
    if (object === 'grant' || object.startsWith('grant_')) return 'Someone in training has no access to funding.';
  }
  if (kind === 'hr' && (KEPT_FROM_HR.has(permission) || /^(notes|meds|rx|orders|recordings|transcripts)\./.test(permission) || ['care', 'clinical', 'foster', 'billing', 'exchange'].includes(getObject(object)?.group ?? ''))) return 'HR works on staff files and sees no member records. Somebody who also works cases gets an additional role.';
  if (kind === 'auditor' && ['audit.view', 'reports.view'].includes(permission)) return 'An outside auditor reads the approved cases. Reports and the audit trail cover the whole agency.';
  if (kind === 'auditor' && !['view', 'read'].includes(action)) return 'An auditor only reads.';
  return null;
}
/** Every lock of a role, for its page. */
export const locksOf = (role: { key: string; based_on?: string | null }, permissions: string[]): Record<string, string> => Object.fromEntries(permissions.flatMap((p) => { const why = lockOf(role, p); return why ? [[p, why]] : []; }));

// ---------- The administrator without cases ----------
/** Tasks and the calendar stay, with their own entries only. */
const EVERYONES = new Set(['task', 'calendar_event']);
const ABOUT_MEMBERS = new Set(['phi.sensitive', 'phi.break_glass', 'messaging.members', 'portal.content', 'intake.mailbox', 'document.purge', 'plan_form.attest', 'plan_form.finalize', 'episode.export_rows', 'lead.export_health', 'data.merge_members', 'data.restore', 'forms.assign',
  'scheduling.override_conflicts', 'scheduling.override_authorization', 'eligibility.run', 'eligibility.medicare_number', 'compliance.manage', 'compliance.review_withheld', 'safety.lift_hold', 'dv.roster', 'foster.manage', 'foster.pay', 'billing.submit', 'billing.correct', 'billing.post', 'billing.request_write_off', 'billing.write_off', 'billing.write_off_large']);
/** True when this permission opens or changes something about a member. */
export function aboutMembers(permission: string): boolean {
  if (ABOUT_MEMBERS.has(permission) || /^(notes|meds|rx|orders|recordings|transcripts)\./.test(permission)) return true;
  const o = getObject(permission.slice(0, permission.lastIndexOf('.'))); if (!o || EVERYONES.has(o.key)) return false;
  return o.key === 'member' || Boolean(o.phi) || Boolean(o.memberFrom) || o.fields.some((f) => f.ref === 'member' || f.listOf === 'member');
}
/** What a role without cases gets of permissions that are new in the product. */
export const withoutCases = (role: { no_cases?: boolean }, permissions: string[]): string[] => (role.no_cases ? permissions.filter((p) => !aboutMembers(p)) : permissions);
/** Whoever sets up a real agency does not open cases by that alone. An administrator who also works cases gets a second role, which the audit trail then shows. */
export async function adminWithoutCases(agencyId: string): Promise<void> {
  const [r] = await query<{ id: string; permissions: string[] }>(`select id, permissions from role where agency_id = $1 and key = 'agency_admin'`, [agencyId]); if (!r) return;
  await query(`update role set no_cases = true, record_access = 'own', permissions = $2, description = 'Manages users, roles, settings, payers and customization. Opens no cases: whoever works cases too gets an additional role.', updated_at = $3 where id = $1`, [r.id, withoutCases({ no_cases: true }, r.permissions), now()]);
}
