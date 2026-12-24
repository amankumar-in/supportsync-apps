// The one answer to "does this person hold a valid license for this?". It reads the credentials on the staff record. A license counts when somebody
// verified it, it is in force on the day, and its type and standing are what the caller accepts. A registration, a waiver and a trainee's standing are
// never a full license: a caller who accepts them says so. What is not on file is said as the reason, and never taken as a yes.
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { getPicklist } from '../../platform/registry.js';
import { licenseProblem } from './logic.js';
import { loadWorkforceSettings } from './settings.js';

/** The values of the list wf_override_license. */
export const LICENSE_TYPES = ['physician', 'np', 'psych_np', 'pa', 'psych_pa', 'rn', 'lvn', 'pharmacist', 'lcsw', 'lpcc', 'lmft', 'psychologist', 'lep', 'other'] as const;
export type LicenseStanding = 'licensed' | 'waivered' | 'registered' | 'clinical_trainee';
export interface License {
  id: string; name: string; /** A value of the list wf_override_license; empty when nobody chose it. */ type: string | null; type_label: string; number: string | null; state: string | null; issued_on: string | null; expires_on: string | null;
  verified: boolean; /** In force on the day asked about. Empty when no expiration date is on file. */ in_force: boolean | null; standing: LicenseStanding | null; standing_label: string;
  /** True for a full license, false for a registration, a waiver or a trainee, empty when the standing is not on file. */ full: boolean | null;
}
export interface LicenseAccepts { /** License types that count. Left out: any type that is on file. */ types?: readonly string[]; /** Standings that count. Left out: a full license only. */ standings?: readonly LicenseStanding[]; /** The day it has to be in force; today when left out. */ on?: string }

const labelOf = (list: string, value: string | null) => (value ? getPicklist(list)?.options.find((o) => o.value === value)?.label ?? value : '');

/** Every professional license on a person's staff record, whatever its state. */
export async function licensesOf(ctx: Pick<Ctx, 'agency'>, userId: string, on = agencyToday(ctx as Ctx)): Promise<License[]> {
  const rows = await query<{ id: string; name: string; license_type: string | null; license_standing: LicenseStanding | null; identifier: string | null; state: string | null; issued: string | null; expires: string | null; verified: boolean }>(
    `select id, name, license_type, license_standing, identifier, state, issue_date::text as issued, expiry_date::text as expires, coalesce(verification_status = 'verified', false) as verified
       from o_staff_credential where agency_id = $1 and user_id = $2 and deleted_at is null and type = 'professional_license' and coalesce(subject, 'staff') = 'staff' order by expiry_date desc nulls last, created_at desc`, [ctx.agency.id, userId]);
  return rows.map((r) => ({
    id: r.id, name: r.name, type: r.license_type, type_label: labelOf('wf_override_license', r.license_type), number: r.identifier, state: r.state, issued_on: r.issued, expires_on: r.expires, verified: r.verified,
    in_force: r.issued && r.issued > on ? false : r.expires ? r.expires >= on : null, standing: r.license_standing, standing_label: labelOf('wf_license_standing', r.license_standing), full: r.license_standing ? r.license_standing === 'licensed' : null,
  }));
}

/** The license that counts, or in one sentence why none does. */
export async function licenseOf(ctx: Pick<Ctx, 'agency'>, userId: string, accepts: LicenseAccepts = {}): Promise<{ license: License; problem: null } | { license: null; problem: string }> {
  const on = accepts.on ?? agencyToday(ctx as Ctx); const standings = accepts.standings ?? ['licensed']; const all = await licensesOf(ctx, userId, on);
  if (!all.length) return { license: null, problem: 'No professional license is on the staff record.' };
  // Checks run in this order, so the reason given is about the license that came closest.
  const checks: Array<[(l: License) => boolean, (l: License) => string]> = [
    [(l) => l.type !== null, (l) => `The license type of ${l.name} is not on file.`],
    [(l) => !accepts.types || accepts.types.includes(l.type!), (l) => `${l.type_label} isn’t an accepted license type for this.`],
    [(l) => l.standing !== null, (l) => `The standing of ${l.name} is not on file.`],
    [(l) => standings.includes(l.standing!), (l) => (l.full ? 'A fully licensed standing isn’t accepted for this.' : `${l.standing_label} is not a full license.`)],
    [(l) => l.in_force !== null, (l) => licenseProblem(l, on)!], [(l) => l.in_force === true, (l) => licenseProblem(l, on)!], [(l) => l.verified, (l) => licenseProblem(l, on)!],
  ];
  let best = { passed: -1, problem: '' };
  for (const l of all) { const n = checks.findIndex(([ok]) => !ok(l)); if (n < 0) return { license: l, problem: null }; if (n > best.passed) best = { passed: n, problem: checks[n]![1](l) }; }
  return { license: null, problem: best.problem };
}

// ---------- Services a license level may give ----------

const CLINICAL_BOARD = ['lcsw', 'lpcc', 'lmft', 'psychologist'] as const;
/** A license type stands for a full license of it. The same type with ":associate" stands for registered, waivered and trainee clinicians. "none" is everybody without a valid license. */
export const SCOPE_LEVELS = [...LICENSE_TYPES, ...CLINICAL_BOARD.map((t) => `${t}:associate` as const), 'none'] as const;
const levelOf = (l: License) => (l.full ? l.type! : `${l.type}:associate`);
export const levelLabel = (level: string) => (level === 'none' ? 'no license' : `${labelOf('wf_override_license', level.split(':')[0]!)}${level.endsWith(':associate') ? ', registered or in training' : ''}`);

/** Says that a service lies outside what the agency lists for a person's license level, or nothing. A warning for whoever books or charges, never a stop. A person with a level that has no list is not limited. */
export async function scopeWarning(ctx: Pick<Ctx, 'agency'>, userId: string, code: string | null | undefined, on?: string): Promise<string | null> {
  if (!code) return null; const { scope } = await loadWorkforceSettings(ctx.agency.id); if (!Object.keys(scope).length) return null; const day = on ?? agencyToday(ctx as Ctx);
  const valid = (await licensesOf(ctx, userId, day)).filter((l) => !licenseProblem(l, day)); const open = valid.find((l) => !l.type || !l.standing);
  if (open) return `The ${open.type ? 'standing' : 'license type'} of ${open.name} is not on file, so ${code.toUpperCase()} can’t be checked against it.`;
  const levels = [...new Set(valid.map(levelOf))]; if (!levels.length) levels.push('none');
  if (levels.some((l) => !scope[l]?.length || scope[l]!.includes(code.toUpperCase()))) return null;
  const [who] = await query<{ name: string }>(`select name from "user" where id = $1`, [userId]);
  return `${code.toUpperCase()} is not among the services listed for ${who?.name ?? 'this person'} (${levels.map(levelLabel).join('; ')}).`;
}
