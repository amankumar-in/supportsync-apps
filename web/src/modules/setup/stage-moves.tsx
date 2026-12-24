// The rules of a stage and what happens to its records when it goes: the same on the page of any picklist and on the Pipelines page.
import { useQuery } from '@tanstack/react-query';
import { formatNumber } from '../../lib/format';
import { Form, Select } from 'antd';
import { act } from '../../lib/act';
import type { PicklistOption } from '../../lib/types';
import { searchBox } from '../../ui/Choose';

/** Moves every record of a stage, a few hundred at a time. Stops with the reason when some cannot be moved. */
export async function moveAll(key: string, from: string, to: string): Promise<number> {
  for (let total = 0; ;) {
    const r = await act<{ moved: number; left: number; failed: Array<{ name: string; why: string }> }>('move_stage_records', { key, from, to }); total += r.moved; if (!r.left) return total;
    if (!r.moved || r.failed.length) { const first = r.failed[0]; throw new Error(`${formatNumber(r.left)} ${r.left === 1 ? 'record' : 'records'} could not be moved.${first ? ` ${first.name}: ${first.why}` : ''}`); }
  }
}
export const useStanding = (key: string) => useQuery({ queryKey: ['picklist', key], queryFn: () => act<{ standing: Record<string, number> }>('get_picklist', { key }) }).data?.standing ?? {};
export const recordsWord = (n: number) => `${formatNumber(n)} ${n === 1 ? 'record' : 'records'}`;

export function MovesTo({ options, self, value, onChange, id }: { options: PicklistOption[]; self: string; value?: string[]; onChange?: (v: string[]) => void; id?: string }) {
  const others = options.filter((o) => o.value !== self && o.active !== false); return <Select id={id} mode="multiple" allowClear placeholder="Any stage" value={value ?? []} onChange={onChange} showSearch={searchBox(others.length)} options={others.map((o) => ({ value: o.value, label: o.label }))} />;
}
/** Where the records of a stage go before it is taken out of use. */
export function MoveRecordsTo({ n, options, self, ...rest }: { n: number; options: PicklistOption[]; self: string; value?: string; onChange?: (v: string) => void }) {
  const others = options.filter((o) => o.value !== self && o.active !== false && o.value !== 'converted'); return <Form.Item label={`Move its ${recordsWord(n)} to`} required htmlFor="st-move"><Select id="st-move" placeholder="Select stage" value={rest.value} onChange={rest.onChange} showSearch={searchBox(others.length)} options={others.map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>;
}
