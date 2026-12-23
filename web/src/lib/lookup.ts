// Every picker of a record asks here. The words go in the body and not in the address, because they can be a member's name and servers log addresses.
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from './api';

export interface LookupOption { id: string; name: string; subtitle?: string | null }
export interface LookupFilter { field: string; op: string; value?: unknown }
/** Work that must find a member outside the person's caseload (api/src/platform/lookup-purposes.ts). Name it on the picker; the server decides who may and writes it down. */
export type LookupPurpose = 'booking' | 'intake' | 'filing' | 'reporting';
interface Found { options: LookupOption[]; hint?: 'name' | 'details' | null }

export const findRecords = (object: string, ask: { q?: string; filters?: LookupFilter[]; ids?: string[]; purpose?: LookupPurpose; limit?: number }, agencyId?: string): Promise<Found> =>
  api<Found>(`/api/o/${object}/lookup`, { method: 'POST', json: ask, ...(agencyId ? { headers: { 'x-agency-id': agencyId } } : {}) });

const HINTS = { name: 'No matches. For a member outside your caseload, enter 3 letters of the name.', details: 'No matches. For a member outside your caseload, enter the last name and date of birth, or the member number.' };
/** What an empty list says. */
export const nothingFound = (found: Found | undefined, searching: boolean): string => (searching ? 'Searching…' : found?.hint ? HINTS[found.hint] : 'No matches');

/** Names of chosen records of which the page holds only the ID. "Restricted" when the person may not see them. */
export function useChosen(object: string, ids: string[]): Map<string, string> {
  // Records chosen one after another keep the names already loaded.
  const [known, setKnown] = useState(new Map<string, string>()); const missing = ids.filter((id) => !known.has(id));
  useQuery({ queryKey: ['lookup', object, 'names', missing], enabled: missing.length > 0, staleTime: 60_000, queryFn: async () => {
    const { options } = await findRecords(object, { ids: missing }); setKnown((k) => new Map([...k, ...missing.map((id): [string, string] => [id, options.find((o) => o.id === id)?.name ?? 'Deleted record'])])); return options;
  } });
  return known;
}
