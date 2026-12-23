// Chooses several people or records for a field that keeps a list of them (`listOf`), and shows such a list by name.
import { useQuery } from '@tanstack/react-query';
import { Select } from 'antd';
import { useState } from 'react';
import { api } from '../lib/api';
import { findRecords, useChosen, type LookupOption } from '../lib/lookup';
import { useMeta } from '../lib/meta';


/** An agency's roles are not records; their names come from setup. */
const useRoles = (on: boolean): LookupOption[] => useQuery({ queryKey: ['setup-roles'], enabled: on, queryFn: () => api<{ roles: LookupOption[] }>('/api/setup/roles'), staleTime: 60_000 }).data?.roles ?? [];

function useNames(listOf: string, ids: string[]): Map<string, string> {
  const { meta } = useMeta();
  const found = useChosen(listOf, listOf === 'user' || listOf === 'role' ? [] : ids);
  const roles = useRoles(listOf === 'role');
  const people = meta.people;
  return new Map(ids.map((id) => [id, listOf === 'role' ? roles.find((r) => r.id === id)?.name ?? '…' : listOf === 'user' ? people.find((u) => u.id === id)?.name ?? 'Former staff' : found.get(id) ?? '…']));
}

export function ListInput({ listOf, value, onChange, id, disabled, placeholder = 'Any' }: { placeholder?: string; listOf: string; value?: string[] | null; onChange?: (value: string[] | null) => void; id?: string; disabled?: boolean }) {
  const { object, meta } = useMeta();
  const [search, setSearch] = useState('');
  const ids = Array.isArray(value) ? value : [];
  const names = useNames(listOf, ids);
  const query = useQuery({ queryKey: ['lookup', listOf, search, undefined], enabled: listOf !== 'user' && listOf !== 'role', queryFn: () => findRecords(listOf, { q: search }), staleTime: 10_000 });
  const roles = useRoles(listOf === 'role');
  const listed: LookupOption[] = listOf === 'role' ? roles : listOf === 'user' ? meta.people.filter((u) => u.status === 'active').map((u) => ({ id: u.id, name: u.name })) : query.data?.options ?? [];
  const options = [...ids.filter((x) => !listed.some((o) => o.id === x)).map((x) => ({ value: x, label: names.get(x) })), ...listed.map((o) => ({ value: o.id, label: o.name }))];
  return (
    <Select mode="multiple" id={id} disabled={disabled} allowClear className="ss-full" placeholder={placeholder} notFoundContent={query.isFetching ? 'Searching…' : 'No matches'} value={ids} options={options} loading={query.isFetching} maxTagCount="responsive"
      showSearch={listOf === 'user' || listOf === 'role' ? { optionFilterProp: 'label' } : { filterOption: false, onSearch: setSearch }} onChange={(next) => onChange?.(next.length ? next : null)} aria-label={listOf === 'role' ? 'Roles' : object(listOf)?.plural ?? 'Staff'} />
  );
}

export function ListNames({ listOf, value }: { listOf: string; value: unknown }) {
  const ids = Array.isArray(value) ? value.map(String) : [];
  const names = useNames(listOf, ids);
  return ids.length ? <>{ids.map((x) => names.get(x)).join(', ')}</> : null;
}
