// One payer filter for every billing list: a single payer, or a whole category of payers (Medi-Cal plans, county contracts, grants).
import { Select, type SelectProps } from 'antd';
import { useMemo } from 'react';
import { useMeta } from '../../lib/meta';
import type { Filter } from '../../lib/types';
import { searchBox } from '../../ui/Choose';
import { useAll } from './data';

const CATEGORY = 'category:';
/** No payer has this ID: a category that is still loading, or has no payer any more, finds nothing instead of everything. */
const NOBODY = '00000000-0000-0000-0000-000000000000';
export const isCategory = (value: string | null | undefined): value is string => Boolean(value?.startsWith(CATEGORY));

/** What an action or route is asked with. */
export const askedPayer = (value: string | null | undefined): { payer_id?: string; payer_category?: string } => (!value ? {} : isCategory(value) ? { payer_category: value.slice(CATEGORY.length) } : { payer_id: value });
export const askedPayerBody = (value: string | null | undefined): { payerId?: string; payerCategory?: string } => { const a = askedPayer(value); return { ...(a.payer_id ? { payerId: a.payer_id } : {}), ...(a.payer_category ? { payerCategory: a.payer_category } : {}) }; };

export function usePayers() {
  const { can, picklist } = useMeta(); const all = useAll('payer', { sort: [{ field: 'name', dir: 'asc' }] }, can('payer.view')); const list = all.data; const words = picklist('payer_category')?.options;
  return useMemo(() => {
    const payers = (list ?? []).map((x) => ({ value: x.id, label: String(x._name ?? x.name) })); const used = new Set((list ?? []).map((x) => x.category as string | null).filter(Boolean));
    const categories = (words ?? []).filter((o) => used.has(o.value)).map((o) => ({ value: `${CATEGORY}${o.value}`, label: o.label }));
    const ids = (value: string | null | undefined): string[] | null => (!value ? null : !isCategory(value) ? [value] : (list ?? []).filter((x) => `${CATEGORY}${String(x.category)}` === value).map((x) => x.id));
    const filter = (value: string | null | undefined): Filter[] => { const found = ids(value); return !found ? [] : [{ field: 'payer_id', op: 'in', value: found.length ? found : [NOBODY] }]; };
    return { payers, categories, count: payers.length + categories.length, ids, filter };
  }, [list, words]);
}

export function PayerFilter({ value, onChange, only, className = 'bl-filter' }: { value: string | null | undefined; onChange: (value: string | undefined) => void; /** Only these payers, where the list knows which ones it holds. */ only?: string[]; className?: string }) {
  const all = usePayers(); const payers = only ? all.payers.filter((x) => only.includes(x.value) || x.value === value) : all.payers;
  const categories = only ? all.categories.filter((c) => c.value === value || all.ids(c.value)?.some((id) => only.includes(id))) : all.categories;
  const options: SelectProps['options'] = categories.length ? [{ label: 'Categories', options: categories }, { label: 'Payers', options: payers }] : payers;
  return <Select allowClear className={className} placeholder="Payer" aria-label="Payer" value={value ?? undefined} onChange={(v?: string) => onChange(v)} showSearch={searchBox(payers.length + categories.length)} options={options} />;
}
