// A fax number is chosen, never typed: only one that was confirmed with the receiver gets a fax. `onPick` hands over whose it is.
import { useQuery } from '@tanstack/react-query';
import { Select } from 'antd';
import { act } from '../../../lib/act';
import { formatDate, formatPhone } from '../../../lib/format';

export interface FaxChoice { id: string; name: string; number: string; confirmed_on: string | null; plan: boolean }
export function FaxNumber({ value, onChange, onPick, id }: { value?: string; onChange?: (v: string | undefined) => void; onPick?: (f: FaxChoice | null) => void; id?: string }) {
  const q = useQuery({ queryKey: ['fax-numbers'], queryFn: () => act<{ numbers: FaxChoice[] }>('list_fax_numbers') }); const list = q.data?.numbers ?? [];
  return <Select id={id} value={value} allowClear showSearch={{ optionFilterProp: 'label' }} loading={q.isLoading} placeholder="Search recipients" notFoundContent={q.isError ? 'Numbers could not be loaded' : 'No confirmed fax numbers'} onChange={(v: string | undefined) => { onChange?.(v); onPick?.(list.find((f) => f.number === v) ?? null); }}
    options={list.map((f) => ({ value: f.number, label: `${f.name}, ${formatPhone(f.number)}`, key: f.id, title: f.confirmed_on ? `Confirmed ${formatDate(f.confirmed_on)}` : undefined }))} />;
}
