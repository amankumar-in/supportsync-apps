// What the member website, connected apps, notices, invitations and records requests showed or refused about this member, by day, with the reason (PORT-057).
import { useQuery } from '@tanstack/react-query';
import { Button, Skeleton } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { act } from '../../modules/cards/data';
import { Chips, Rows } from '../../ui/Cards';
import { Nothing, Status } from '../../ui/Page';
import { Part } from './Part';

interface Entry { day: string; person_name: string | null; door: string; part: string; allowed: boolean; why: string; n: number; last_at: string }
export function AccessChecks({ memberId, parts }: { memberId: string; parts: Record<string, string> }) {
  const [open, setOpen] = useState(false); const [show, setShow] = useState<'all' | 'refused'>('all');
  const q = useQuery({ queryKey: ['portal-checks', memberId], enabled: open, queryFn: () => act<{ entries: Entry[] }>('list_member_website_checks', { member_id: memberId }) });
  const [many, setMany] = useState(10); const refused = (q.data?.entries ?? []).filter((e) => !e.allowed).length;
  const rows = (q.data?.entries ?? []).filter((e) => show === 'all' || !e.allowed);
  return (
    <Part title="What was shown to whom, and what was refused" extra={<Button type="link" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? 'Hide' : 'Show'}</Button>}>
      {open && (q.error ? <Nothing title="The list could not load" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : <>
        <Chips label="Which checks" items={[{ key: 'all', label: 'All', on: show === 'all', onPick: () => setShow('all') }, { key: 'refused', label: 'Refused', count: refused || undefined, on: show === 'refused', onPick: () => setShow('refused') }]} />
        {q.isLoading ? <Skeleton active paragraph={{ rows: 2 }} /> : !rows.length ? <p className="l-quiet">{show === 'all' ? 'Nothing was opened yet.' : 'Nothing was refused.'}</p> : <Rows items={rows.slice(0, many).map((e) => ({ key: `${e.day}${e.person_name}${e.door}${e.part}${e.why}`, day: e.day, past: true, title: parts[e.part] ?? e.part, note: `${e.person_name ?? 'Person not recorded'}, ${e.door}. ${e.why}. ${e.n === 1 ? formatDateTime(e.last_at) : `${e.n} times that day, last ${formatDateTime(e.last_at)}`}`, end: <Status tone={e.allowed ? 'good' : 'warn'}>{e.allowed ? 'Shown' : 'Refused'}</Status> }))} />}
        {rows.length > many && <Button type="link" className="mpp-all" onClick={() => setMany(many + 20)}>Show more</Button>}
      </>)}
    </Part>
  );
}
