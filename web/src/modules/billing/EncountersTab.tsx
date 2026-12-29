// ECM encounters: for a month, what the health plan was told about each enrolled member, beside the contacts on file. Members below the number the program
// watches for come first. The number is set on the program's Rules tab; it is an indicator and holds no charge.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Button, Input, Select } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { agencyDay } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { DatePicker } from '../../platform/pickers';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { useSearchParams } from 'react-router';
import { askedPayer, PayerFilter } from './payerFilter';
import { LoadError, MoreFilters, paths, usePhone } from './shared';

interface Row { member_id: string; member: string; episode_id: string; payer_id: string; payer: string; care_manager_id: string | null; care_manager: string | null; contacts: number; charges: number; reported: number; target: number | null; below: boolean }

export function EncountersTab() {
  const [params, setParams] = useSearchParams(); const phone = usePhone(); const [find, setFind] = useState('');
  const given = params.get('month'); const month = given && /^\d{4}-(0[1-9]|1[0-2])$/.test(given) ? given : agencyDay().subtract(1, 'month').format('YYYY-MM'); const payer = params.get('payer'); const staff = params.get('staff'); const below = params.get('show') === 'below';
  const set = (changes: Record<string, string | null | undefined>) => setParams((now) => { const next = new URLSearchParams(now); for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); } return next; }, { replace: true });
  const ask = { month, ...askedPayer(payer) }; const q = useQuery({ queryKey: ['billing', 'encounters', ask], queryFn: () => act<{ from: string; to: string; ended: boolean; members: Row[] }>('list_ecm_encounters', ask), placeholderData: keepPreviousData });
  const all = q.data?.members ?? []; const people = [...new Map(all.filter((r) => r.care_manager_id).map((r) => [r.care_manager_id!, r.care_manager ?? ''])).entries()].map(([value, label]) => ({ value, label })).sort((a, b) => a.label.localeCompare(b.label));
  const words = find.trim().toLowerCase(); const rows = all.filter((r) => (!below || r.below) && (!staff || r.care_manager_id === staff) && (!words || r.member.toLowerCase().includes(words))).sort((a, b) => Number(b.below) - Number(a.below) || a.member.localeCompare(b.member)); const few = all.filter((r) => r.below).length;
  const on = [payer, staff].filter(Boolean).length; const filters = [<PayerFilter key="p" value={payer} onChange={(v) => set({ payer: v })} />, <Select key="s" allowClear className="bl-filter" placeholder="Care manager" aria-label="Care manager" value={staff ?? undefined} onChange={(v?: string) => set({ staff: v })} options={people} showSearch={{ optionFilterProp: 'label' }} />];
  return (
    <>
      <div className="ss-list-toolbar">
        <Input allowClear className="bl-search" prefix={<Icon name="search" />} placeholder="Search members" aria-label="Search members" value={find} onChange={(e) => setFind(e.target.value)} />
        <DatePicker picker="month" allowClear={false} aria-label="Month" format="MMMM YYYY" value={dayjs(`${month}-01`)} disabledDate={(d) => d.isAfter(agencyDay(), 'month')} onChange={(d) => set({ month: d?.format('YYYY-MM') })} />
        <Choose value={below ? 'below' : 'all'} onChange={(v) => set({ show: v === 'below' ? 'below' : null })} options={[{ value: 'all', label: `All members ${all.length}` }, { value: 'below', label: `Below target ${few}` }]} />
        {phone ? <MoreFilters active={on}>{filters}</MoreFilters> : filters}<span className="ls-sort-slot" />{on > 0 && <Button type="text" onClick={() => set({ payer: null, staff: null })}>Clear</Button>}
      </div>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} title="Could not load the encounters" /> :
        <DataTable<Row> rowKey={(r) => `${r.member_id}:${r.payer_id}`} loading={q.isLoading} dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Reported', 'Contacts on file', 'Charges']} locale={{ emptyText: <Nothing title={all.length ? 'No members match' : 'No members were enrolled in ECM that month'} /> }}
          opens={{ to: (r) => `${paths.charges}?${new URLSearchParams({ tab: 'all', member: r.member_id, from: q.data!.from, to: q.data!.to }).toString()}` }} columns={[
            { title: 'Member', key: 'm', render: (_, r) => <b>{r.member}</b>, sorter: (a, b) => a.member.localeCompare(b.member) },
            { title: 'Reported', key: 'r', align: 'right', sorter: (a, b) => a.reported - b.reported, render: (_, r) => r.reported },
            { title: 'Target', key: 't', render: (_, r) => (r.target === null ? '' : r.below ? <Status tone={q.data?.ended ? 'warn' : 'none'}>{q.data?.ended ? `Below ${r.target}` : `${r.target - r.reported} to go`}</Status> : `${r.target} or more`) },
            { title: 'Contacts on file', key: 'c', align: 'right', sorter: (a, b) => a.contacts - b.contacts, render: (_, r) => r.contacts },
            { title: 'Charges', key: 'l', align: 'right', sorter: (a, b) => a.charges - b.charges, render: (_, r) => r.charges },
            { title: 'Payer', key: 'p', render: (_, r) => r.payer },
            { title: 'Care manager', key: 'w', render: (_, r) => r.care_manager ?? <span className="ss-quiet">Not assigned</span> },
          ]} />}
    </>
  );
}
