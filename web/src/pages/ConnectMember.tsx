import { useQuery } from '@tanstack/react-query';
import { Select } from 'antd';
import { useState } from 'react';
import { api } from '../lib/api';

/** Finds a member on a page that stands outside the workspace, so it names the agency itself. */
export function SearchMember({ agencyId, value, onChange }: { agencyId: string; value: string | null; onChange: (id: string | null) => void }) {
  const [find, setFind] = useState(''); const q = useQuery({ queryKey: ['connect-member', agencyId, find], queryFn: () => api<{ options: Array<{ id: string; name: string }> }>(`/api/o/member/lookup?q=${encodeURIComponent(find)}`, { headers: { 'x-agency-id': agencyId } }), placeholderData: (old) => old });
  return <><h2 id="connect-member">Member</h2><Select className="ss-full" size="large" aria-labelledby="connect-member" placeholder="Search members" value={value ?? undefined} loading={q.isFetching} showSearch={{ filterOption: false, onSearch: setFind }} options={(q.data?.options ?? []).map((o) => ({ value: o.id, label: o.name }))} onChange={(v: string) => onChange(v)} /></>;
}
