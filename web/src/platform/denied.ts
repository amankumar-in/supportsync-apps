// What a page says when it is closed to a person, or its record is gone: who to ask, by name (SCRM-210).
import { useMeta } from '../lib/meta';
import { inSales } from '../lib/sales-home';
import type { Meta } from '../lib/types';

const adminsBut = (meta: Meta) => meta.people.filter((p) => p.status === 'active' && p.role_key === 'agency_admin' && p.id !== meta.user.id).map((p) => p.name).slice(0, 2);
const isAdmin = (meta: Meta) => meta.people.some((p) => p.id === meta.user.id && p.role_key === 'agency_admin');
export function useAskAdmin(): string {
  const { meta } = useMeta();
  if (inSales) return 'Ask an administrator of the console for access.';
  // Nobody is sent to themselves: an administrator is told where access is given.
  if (isAdmin(meta)) return 'What a role may open is set under Admin, Roles.';
  const names = adminsBut(meta);
  return `Ask ${names.length ? names.join(' or ') : 'your agency administrator'} for access.`;
}

/** A page behind a switch of the agency. While the switch is off the page is closed to everybody, so it says that, and not that a role lacks it. */
interface Switched { name: string; on: (settings: Record<string, unknown>) => boolean; to: string; label: string; may: string }
const part = (settings: Record<string, unknown>, key: string) => (settings[key] ?? {}) as Record<string, unknown>;
const SWITCHED: Record<string, Switched> = {
  'feature.medications': { name: 'Medication administration', on: (s) => part(s, 'meds').on === true, to: '/admin/medications', label: 'Medications and orders', may: 'setup.agency' },
  'feature.prescribing': { name: 'Prescribing', on: (s) => part(s, 'prescribing').on === true, to: '/admin/medications', label: 'Medications and orders', may: 'setup.agency' },
  'feature.foster_care': { name: 'Foster care', on: (s) => part(s, 'foster').on === true, to: '/admin/foster-care', label: 'Foster care settings', may: 'setup.agency' },
  'feature.time_clock': { name: 'The time clock', on: (s) => part(s, 'time').on === true, to: '/admin/time-cards', label: 'Time card settings', may: 'time.manage' },
  'feature.expenses': { name: 'Expenses and mileage', on: (s) => part(s, 'time').expenses !== false, to: '/admin/time-cards', label: 'Time card settings', may: 'time.manage' },
  'feature.member_billing': { name: 'Member billing', on: (s) => part(part(s, 'billing'), 'memberBilling').on === true, to: '/billing/setup/member', label: 'Member billing setup', may: 'payer_contract.view' },
};
export interface TurnedOff { title: string; why: string; to: { path: string; label: string } | null }
/** What to say on a closed page that waits for a switch, or null when the switch is on and the role is the reason. */
export function useTurnedOff(permission: string | readonly string[] | undefined): TurnedOff | null {
  const { meta, can } = useMeta();
  const key = [permission ?? []].flat().find((p) => SWITCHED[p]); const f = key ? SWITCHED[key]! : null;
  if (!f || f.on(meta.agency.settings as Record<string, unknown>)) return null;
  const names = adminsBut(meta);
  return can(f.may) ? { title: `${f.name} is turned off`, why: `Your agency has not turned it on. It is turned on under Admin, ${f.label}.`, to: { path: f.to, label: f.label } }
    : { title: `${f.name} is turned off`, why: `Your agency has not turned it on. ${names.length ? names.join(' or ') : 'Your agency administrator'} can turn it on.`, to: null };
}
/** The same words where a hook cannot be called, such as in the message of a page that returns early. */
export function AskAdmin(): string { return useAskAdmin(); }
export const MAY_BE_DELETED = 'It may have been deleted, or the address may be wrong.';
