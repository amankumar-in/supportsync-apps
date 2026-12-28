// How each place of a member stands and the member's way through the program, asked once for the whole page (api modules/casework/places.ts).
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { memberAddress, type MemberPlace } from '../../lib/member-places';
import type { PathStep } from '../../ui/Cards';
import { registerPlaceStates, type PlaceState } from '../registry';

interface Answer { places: Partial<Record<MemberPlace, PlaceState>>; path: Array<{ key: string; title: string; note: string | null; state: 'done' | 'now' | 'todo'; place: MemberPlace; part?: string }> }
/** The key begins with "case": whatever refreshes the member's case refreshes these words too. */
export function useMemberPlaces(memberId: string) {
  const chosen = useSearchParams()[0].get('case'); const episode = chosen && /^[0-9a-f-]{36}$/.test(chosen) ? chosen : undefined;
  return useQuery({ queryKey: ['case', memberId, 'places', episode ?? null], queryFn: () => act<Answer>('get_member_places', { member_id: memberId, ...(episode ? { episode_id: episode } : {}) }), staleTime: 15_000 });
}
export const usePath = (memberId: string): PathStep[] => (useMemberPlaces(memberId).data?.path ?? []).map((s) => ({ key: s.key, title: s.title, note: s.note, state: s.state, to: memberAddress(memberId, s.place, s.part) }));
/** The words beside the places of a member that is open. */
registerPlaceStates('member', (record) => useMemberPlaces(String(record.id)).data?.places ?? {});
/** Whether the first place of the member is the one that is open: what stands in the way is said there, and only what can harm somebody stands on every place. */
export const useOnOverview = () => ['overview', 'case', ''].includes(useSearchParams()[0].get('tab') ?? '');
