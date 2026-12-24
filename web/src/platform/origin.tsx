// Whether an item of setup is as SupportSync shipped it, changed by the agency or its own, as one column that every list of setup shares, with the way back to the shipped one.
// Precedent: Salesforce Setup marks standard and custom items in each of its lists.
import { useQuery } from '@tanstack/react-query';
import { Button } from 'antd';
import type { ReactNode } from 'react';
import { act } from '../lib/act';
import { useMeta } from '../lib/meta';
import { ORIGIN, useReset, type Group, type Origin } from '../modules/setup/home/SetupItems';
import { Status } from '../ui/Page';

/** The generic lists that hold setup, and the kind of item each is. */
const LISTS: Record<string, string> = { program: 'programs', appointment_type: 'appointment_types', task_template: 'task_templates', agency_holiday: 'holidays', document_template: 'document_templates', message_template: 'message_templates', care_plan_set: 'care_plans', program_rule: 'program_rules' };
interface Column<T> { title: string; key: string; className: string; filters: Array<{ text: string; value: string }>; onFilter: (v: unknown, r: T) => boolean; render: (_: unknown, r: T) => ReactNode }
/** The column "Origin" for a list, or an empty list for somebody who does not set up the agency. `nameOf` gives the key or the name of the item in a row. */
export function useOrigin<T>(group: string | null, nameOf: (row: T) => string | null | undefined, usual: Origin = 'own'): Column<T>[] {
  const { can } = useMeta(); const reset = useReset(); const may = can('setup.customize') || can('setup.agency'); const q = useQuery({ queryKey: ['setup-items', group], queryFn: () => act<{ groups: Group[] }>('list_setup_items', { group }), enabled: Boolean(group) && may, staleTime: 60_000 });
  const items = q.data?.groups[0]?.items; if (!group || !items) return []; const find = (r: T) => { const n = nameOf(r); return items.find((i) => i.key === n) ?? items.find((i) => i.label === n); }; const of = (r: T): Origin => find(r)?.origin ?? usual;
  return [{ title: 'Origin', key: 'origin', className: 'st-origin-cell', filters: (Object.keys(ORIGIN) as Origin[]).map((o) => ({ text: ORIGIN[o][0], value: o })), onFilter: (v, r) => of(r) === v,
    render: (_, r) => { const i = find(r); const o = of(r); return <><Status tone={ORIGIN[o][1]}>{ORIGIN[o][0]}</Status>{i?.from && <div className="st-about">{i.from}</div>}{i?.can_reset && <Button type="link" size="small" className="st-link" onClick={() => reset(group, i)} aria-label={`Reset ${i.label} to shipped`}>Reset to shipped</Button>}</>; } }];
}
export const originGroup = (object: string): string | null => LISTS[object] ?? null;
