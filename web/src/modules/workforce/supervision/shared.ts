// What the tabs of the Supervision page share.
import { formatDate } from '../../../lib/format';
import { addDays } from '../people/helpers';

export interface Card {
  user_id: string; name: string; role: string | null; supervisee_type: string | null; supervisors: Array<{ id: string; user_id: string; name: string; primary: boolean; substitute: boolean; start_date: string | null; end_date: string | null }>;
  placement_end: string | null; required_supervision_hours: number | null; max_hours: number | null; required_total_hours: number | null; approved_total: number; approved_supervision: number; members_assigned: number; flags: Array<{ text: string; rule: string }>; awaiting_cosign: number;
  trainee: boolean; grants: number; training_overdue: number;
}
export interface Overview { cards: Card[]; supervisors: Array<{ user_id: string; name: string; supervisees: number; counted: number; over_limit: boolean }>; canManage: boolean; rule: { categories: string[]; min: number | null; max: number | null; confirmed: boolean }; setting: 'exempt' | 'non_exempt' | null; limit: { persons: number; source: string } }
export const round = (n: number) => Math.round(n * 100) / 100;
export const weekLabel = (monday: string) => `${formatDate(monday)} to ${formatDate(addDays(monday, 6))}`;
