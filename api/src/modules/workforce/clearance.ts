// "Cleared to work with members: yes, or no and what is missing", one answer per person (WORK-035 to 043, 046, 080). Precedent: HHAeXchange and
// Rippling compliance holds, where a missing or lapsed item stops assignment until it is on file. Worked out from the records the product already
// keeps (credentials, exclusion screening, training completions); nothing is stored about the answer itself. A missing item counts as not cleared.
import { hiringChecksOn } from './exclusions/flag.js';
import { HELD_SQL } from './lookups/held.js';
import { dayIn } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import type { AgencyRow } from '../../lib/context.js';
import { allObjects } from '../../platform/registry.js';
import { now } from '../../lib/clock.js';
import { addDays, dayOf, daysBetween, readableDay } from './logic.js';
import { workforceSettings, type WorkforceSettings } from './settings.js';

export type ClearanceMode = 'block' | 'warn' | 'off';
interface ItemDef {
  key: string; label: string;
  /** The credential type that proves it, or the exclusion list, or the training category. */
  from: { credential: string } | { list: string } | { training: string };
  /** Health items are named only to HR and the person. */ health?: boolean;
  /** Only these roles need it; otherwise every role that needs clearance. */ roles?: string[];
  /** Only for a person who uses their own computer. */ ownComputer?: boolean;
}

export const CLEARANCE_ITEMS: ItemDef[] = [
  { key: 'background', label: 'Background check', from: { credential: 'background_check' } },
  { key: 'fingerprint', label: 'Fingerprint clearance', from: { credential: 'fingerprint_clearance' } },
  { key: 'tb', label: 'TB test', from: { credential: 'tb_test' }, health: true },
  { key: 'license', label: 'Professional license', from: { credential: 'professional_license' }, roles: ['clinician'] },
  { key: 'oig', label: 'OIG exclusion check', from: { list: 'oig_leie' } },
  { key: 'sam', label: 'SAM exclusion check', from: { list: 'sam' } },
  { key: 'medi_cal', label: 'Medi-Cal suspended provider check', from: { list: 'medi_cal_suspended' } },
  { key: 'hipaa', label: 'HIPAA privacy and security training', from: { training: 'hipaa_privacy_and_security' } },
  { key: 'confidentiality', label: 'Confidentiality agreement', from: { credential: 'confidentiality_agreement' } },
  { key: 'encryption', label: 'Personal computer encrypted', from: { credential: 'device_encryption' }, ownComputer: true },
];
/** The roles that need clearance unless the agency chooses others: those who work with members. */
export const CLEARANCE_ROLES = ['supervisor', 'care_manager', 'clinician', 'intake_coordinator', 'trainee'];

export const clearanceRules = (settings: WorkforceSettings) => ({
  on: settings.clearance?.on === true, roles: settings.clearance?.roles ?? CLEARANCE_ROLES,
  modes: Object.fromEntries(CLEARANCE_ITEMS.map((i) => [i.key, settings.clearance?.modes?.[i.key] ?? 'block'])) as Record<string, ClearanceMode>,
});

export interface ClearanceItem { key: string; label: string; mode: ClearanceMode; health: boolean; ok: boolean; /** What is wrong, or null. */ why: string | null; until: string | null; /** Met, but the next check is past its day: said, and takes nothing away. */ late?: boolean; override: { reason: string; until: string; by: string } | null }
export interface Clearance { needed: boolean; cleared: boolean; enforced: boolean; items: ClearanceItem[]; /** Blocking items that are not met and not overridden. */ missing: ClearanceItem[] }

/** The answer for each person asked about. `agency` may be passed by a caller that has it, so a request reads the settings once. */
export async function clearanceFor(agencyId: string, userIds: string[], agency?: { settings: unknown; timezone: string }): Promise<Map<string, Clearance>> {
  const [row] = agency ? [agency] : await query<{ settings: unknown; timezone: string }>(`select settings, timezone from agency where id = $1`, [agencyId]);
  const settings = workforceSettings({ settings: (row?.settings ?? {}) as Record<string, unknown> });
  const rules = clearanceRules(settings); const today = dayIn(row?.timezone ?? 'America/Los_Angeles', now());
  const answer = new Map<string, Clearance>(); if (!userIds.length) return answer;
  const args = [agencyId, userIds]; const guided = await hiringChecksOn(agencyId);
  const [people, creds, checks, trainings, overrides] = await Promise.all([
    query<{ user_id: string; role_keys: string[]; own_computer: boolean | null }>(`select m.user_id, array(select unnest(array[r.key, r.based_on]) from role r where r.id = m.role_id union select r.key from staff_role s join role r on r.id = s.role_id where s.agency_id = m.agency_id and s.user_id = m.user_id and (s.starts_on is null or s.starts_on <= $3::date) and (s.ends_on is null or s.ends_on >= $3::date)) as role_keys, p.own_computer from membership m left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null where m.agency_id = $1 and m.user_id = any($2::text[])`, [...args, today]),
    query<{ user_id: string; type: string; expiry_date: unknown; verification_status: string | null; cleared_to_start: boolean | null; proof: boolean; held: 'review' | 'no' | null }>(`select user_id, type, expiry_date, verification_status, cleared_to_start, (document_id is not null or coalesce(evidence_note, '') <> '') as proof, ${HELD_SQL} as held from o_staff_credential c where agency_id = $1 and user_id = any($2::text[]) and deleted_at is null`, args),
    query<{ user_id: string; list: string; result: string; checked_on: unknown }>(`select distinct on (e.user_id, e.list) e.user_id, e.list, e.result, e.checked_on from o_exclusion_screening e left join exclusion_check k on k.agency_id = e.agency_id and k.screening_id = e.id where e.agency_id = $1 and e.user_id = any($2::text[]) and e.deleted_at is null
      order by e.user_id, e.list, (e.result = 'confirmed_match' and ($3 or k.screening_id is not null)) desc, (e.result = 'possible_match' and ($3 or k.screening_id is not null)) desc, e.checked_on desc, e.created_at desc`, [...args, guided]),
    query<{ user_id: string; category: string; expires_on: unknown }>(`select t.user_id, c.category, t.expires_on from o_training_completion t join o_training_course c on c.id = t.course_id and c.agency_id = t.agency_id where t.agency_id = $1 and t.user_id = any($2::text[]) and t.deleted_at is null and t.status = 'verified' and t.passed is not false`, args),
    query<{ user_id: string; item: string; reason: string; ends_on: unknown; by: string }>(`select o.user_id, o.item, o.reason, o.ends_on, u.name as by from o_clearance_override o join "user" u on u.id = o.approved_by where o.agency_id = $1 and o.user_id = any($2::text[]) and o.deleted_at is null and o.ends_on >= $3::date order by o.ends_on`, [...args, today]),
  ]);
  for (const person of people) {
    const needed = person.role_keys.some((k) => rules.roles.includes(k)); // An additional role counts like the main one.
    const items = CLEARANCE_ITEMS.filter((def) => needed && rules.modes[def.key] !== 'off' && (!def.roles || person.role_keys.some((k) => def.roles!.includes(k))) && (!def.ownComputer || person.own_computer === true)).map((def): ClearanceItem => {
      let why: string | null = 'list' in def.from ? 'Not checked' : def.key === 'hipaa' ? 'Not completed' : def.key === 'confidentiality' ? 'Not signed' : 'Not on file'; let until: string | null = null; let late = false;
      if ('credential' in def.from) {
        const type = def.from.credential;
        const mine = creds.filter((c) => c.user_id === person.user_id && c.type === type).map((c) => ({ ...c, expiry: dayOf(c.expiry_date) }));
        const good = mine.filter((c) => c.verification_status === 'verified' && (!c.expiry || c.expiry >= today) && !c.held && (type !== 'background_check' || c.cleared_to_start === true));
        const held = mine.find((c) => c.held === 'no') ?? mine.find((c) => c.held);
        if (held) why = held.held === 'no' ? 'HR decided against it' : 'On hold for HR';
        else if (good.length) { why = null; until = good.some((c) => !c.expiry) ? null : good.map((c) => c.expiry!).sort().at(-1)!; }
        else if (mine.length) {
          // The same words as the list of credentials uses for the same record (credentialState in logic.ts).
          const open = mine.filter((c) => c.verification_status !== 'verified');
          const last = mine.map((c) => c.expiry).filter((x): x is string => Boolean(x) && x! < today).sort().at(-1);
          why = last ? `Expired ${readableDay(last)}` : open.length ? (open.every((c) => !c.proof && c.verification_status !== 'pending') ? 'Missing proof' : 'Pending verification') : 'Not cleared to start';
        }
      } else if ('list' in def.from) {
        // With the hiring checks, and for every entry they made, a match stands until somebody decided it: a later check that finds nothing does not take it away. Without them the newest entry counts, as before.
        const list = def.from.list; const last = checks.find((c) => c.user_id === person.user_id && c.list === list); const on = dayOf(last?.checked_on);
        if (last && on) {
          if (last.result === 'possible_match') why = 'Possible match, waiting for review';
          else if (last.result === 'confirmed_match') why = 'Confirmed match';
          // A recheck that is overdue takes away nothing somebody had: only a check never done, or a match, stops the work. It is said, and the people who check are asked.
          else { why = null; until = addDays(on, settings.screeningEveryDays - 1); late = until < today; }
        }
      } else {
        const category = def.from.training; const mine = trainings.filter((t) => t.user_id === person.user_id && t.category === category).map((t) => dayOf(t.expires_on));
        const good = mine.filter((x) => !x || x >= today);
        if (good.length) { why = null; until = good.some((x) => !x) ? null : (good as string[]).sort().at(-1)!; }
        else if (mine.length) why = `Expired ${readableDay((mine as string[]).sort().at(-1)!)}`;
      }
      const o = why ? overrides.filter((x) => x.user_id === person.user_id && x.item === def.key).at(-1) : undefined;
      return { key: def.key, label: def.label, mode: rules.modes[def.key]!, health: def.health === true, ok: why === null, why, until, ...(late ? { late } : {}), override: o ? { reason: o.reason, until: dayOf(o.ends_on)!, by: o.by } : null };
    });
    const missing = items.filter((i) => i.mode === 'block' && !i.ok && !i.override);
    answer.set(person.user_id, { needed, enforced: rules.on, items, missing, cleared: missing.length === 0 });
  }
  return answer;
}

/** Health items are named only to HR and to the person: everyone else reads that a health requirement is open. */
/** Who in this agency needs clearance and has it: for the notice to administrators and the setup checklist. */
export async function agencyClearance(agencyId: string): Promise<{ enforced: boolean; cleared: number; blocked: Array<{ user_id: string; name: string }>; required: string[] }> {
  const [agency] = await query<{ settings: unknown; timezone: string }>(`select settings, timezone from agency where id = $1`, [agencyId]);
  const staff = await query<{ user_id: string; name: string }>(`select m.user_id, u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' order by u.name`, [agencyId]);
  const rules = clearanceRules(workforceSettings(agency as Pick<AgencyRow, 'settings'>));
  const all = await clearanceFor(agencyId, staff.map((s) => s.user_id), agency);
  return { enforced: rules.on, cleared: [...all.values()].filter((c) => c.needed && c.cleared).length, blocked: staff.filter((s) => { const c = all.get(s.user_id); return c?.needed && !c.cleared; }),
    required: CLEARANCE_ITEMS.filter((x) => rules.modes?.[x.key] !== 'off').map((x) => x.label) };
}

export function forViewer(c: Clearance, seesHealth: boolean): Clearance {
  if (seesHealth) return c;
  const hide = (i: ClearanceItem): ClearanceItem => (i.health ? { ...i, label: 'A health requirement', why: i.ok ? null : 'Not complete', until: null, override: i.override && { ...i.override, reason: 'Recorded by HR' } } : i);
  return { ...c, items: c.items.map(hide), missing: c.missing.map(hide) };
}

/** The words for why a person may not be given a member, or null when they may. */
export function notClearedWords(c: Clearance | undefined, seesHealth = false): string | null {
  if (!c || !c.enforced || c.cleared) return null;
  return `Not cleared to work with members. Missing: ${forViewer(c, seesHealth).missing.map((i) => i.label.replace(/^A health/, 'a health')).join('; ')}.`;
}

/** The record types about a member: what a person who is not cleared may not open (WORK-035). Their own staff page, credentials and training stay. */
export function withoutMemberRecords(permissions: Set<string>): Set<string> {
  const closed = new Set(allObjects().filter((o) => o.key === 'member' || o.fields.some((f) => f.key === 'member_id')).map((o) => o.key));
  return new Set([...permissions].filter((p) => !closed.has(p.slice(0, p.indexOf('.')))));
}

/** A person's access as clearance leaves it. Nothing is asked of the database while the agency does not enforce clearance. */
export async function accessAfterClearance(agency: { id: string; settings: unknown; timezone: string }, userId: string, permissions: Set<string>): Promise<{ permissions: Set<string>; notCleared: string | null }> {
  if (!clearanceRules(workforceSettings({ settings: (agency.settings ?? {}) as Record<string, unknown> })).on) return { permissions, notCleared: null };
  const words = notClearedWords((await clearanceFor(agency.id, [userId], agency)).get(userId), true);
  return words ? { permissions: withoutMemberRecords(permissions), notCleared: words } : { permissions, notCleared: null };
}
