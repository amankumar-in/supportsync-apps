// The places an account opens, in the account menu of the agency app and of the console alike: where you are is ticked, and a place that asks for more says so.
// Precedents: Linear's and Fibery's "Switch workspace" (all places in one list, a tick at the present one).
import { useQuery } from '@tanstack/react-query';
import type { MenuProps } from 'antd';
import { doors, openDoor, type Door } from '../lib/sign-in';
import { Icon } from '../ui/Icon';

/** `here`: the ID of the open agency, or 'console'. Changing the agency loads the app afresh, so that nothing of the one before stays. */
export function usePlacesMenu(here: string, go: (to: string) => void): NonNullable<MenuProps['items']> {
  const mine = useQuery({ queryKey: ['doors'], queryFn: doors, retry: false, staleTime: 60_000 }).data?.doors ?? []; if (mine.length < 2) return [];
  const name = (d: Door) => d.name ?? (d.place === 'console' ? 'SupportSync console' : d.place === 'member' ? 'Member website' : 'Agency app'); const at = (d: Door) => (d.agency_id ?? d.place) === here;
  return [{ key: 'places', type: 'group', label: 'Go to', children: mine.map((d) => ({ key: `at-${d.agency_id ?? d.place}`, icon: at(d) ? <Icon name="check" /> : <span className="ss-icon-gap" />, label: <span className="ss-place-line"><span>{name(d)}</span>{d.asks && !at(d) && <small>{d.asks === 'passkey' ? 'Passkey' : d.asks === 'sso' ? 'Work account' : 'Second step'}</small>}</span>, onClick: () => { if (!at(d)) go(openDoor(d)); } })) }, { type: 'divider' }];
}
