// What a page says when it is closed to a person, or its record is gone: who to ask, by name (SCRM-210).
import { useMeta } from '../lib/meta';

export function useAskAdmin(): string {
  const { meta } = useMeta();
  const names = meta.people.filter((p) => p.status === 'active' && p.role_key === 'agency_admin').map((p) => p.name).slice(0, 2);
  return `Ask ${names.length ? names.join(' or ') : 'your agency administrator'} for access.`;
}
/** The same words where a hook cannot be called, such as in the message of a page that returns early. */
export function AskAdmin(): string { return useAskAdmin(); }
export const MAY_BE_DELETED = 'It may have been deleted, or the address may be wrong.';
