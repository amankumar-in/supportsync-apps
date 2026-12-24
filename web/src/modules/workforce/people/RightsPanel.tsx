// What one person can do: each record type with the functions they have, the role that gives them and how far it reaches.
import { useQuery } from '@tanstack/react-query';
import { Button, Drawer, Input, Select, Skeleton, Tabs } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { GROUPS } from '../../../shell/nav';
import { searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Facts, Nothing, Notice } from '../../../ui/Page';
import { act } from '../../cards/data';
import { FUNCTION } from '../../setup/RolePage';
import { REACH } from '../../setup/RolesSetup';

interface Right { from: string[]; withheld: string | null }
interface Rights {
  name: string; active: boolean; roles: Array<{ id: string; name: string; main: boolean; reach: 'own' | 'team' | 'all'; starts_on: string | null; ends_on: string | null }>; later: Array<{ name: string; starts_on: string }>;
  objects: Array<{ key: string; label: string; group: string; reach: 'own' | 'team' | 'within' | 'all'; functions: Array<Right & { action: string }> }>; special: Array<Right & { key: string; label: string; group: string }>; both_sides: string[]; closed_categories: string[];
}
interface Line { key: string; label: string; area: string; what: string; from: string[]; reach: string; withheld: string | null }
/** One line for each record type and role: what the role allows there. */
const linesOf = (r: Rights): Line[] => r.objects.flatMap((o) => {
  const by = new Map<string, Line>();
  for (const f of o.functions) { const key = `${o.key}:${f.from.join()}:${f.withheld ?? ''}`; const at = by.get(key); const word = FUNCTION[f.action] ?? f.action; if (at) at.what += `, ${word.toLowerCase()}`; else by.set(key, { key, label: o.label, area: GROUPS.find((g) => g.key === o.group)?.label ?? 'Other', what: word, from: f.from, reach: REACH[o.reach], withheld: f.withheld }); }
  return [...by.values()];
});

export function RightsPanel({ userId, name, onClose }: { userId: string; name: string; onClose: () => void }) {
  const { meta } = useMeta(); const { data, error, refetch } = useQuery({ queryKey: ['workforce', 'rights-of', userId], queryFn: () => act<Rights>('show_staff_permissions', { user_id: userId }) }); const [search, setSearch] = useState(''); const [role, setRole] = useState<string>(); const [area, setArea] = useState<string>();
  const term = search.trim().toLowerCase(); const fits = (words: string, from: string[], at: string) => (!term || words.toLowerCase().includes(term)) && (!role || from.includes(role)) && (!area || at === area);
  const lines = data ? linesOf(data) : []; const areas = [...new Set(lines.map((l) => l.area))].map((value) => ({ value, label: value })); const shown = lines.filter((l) => fits(`${l.label} ${l.what}`, l.from, l.area)); const special = (data?.special ?? []).filter((s) => fits(`${s.label} ${s.group}`, s.from, area ?? ''));
  const categories = meta.picklists.find((p) => p.key === 'document_category')?.options ?? []; const closed = (data?.closed_categories ?? []).map((c) => categories.find((o) => o.value === c)?.label).filter(Boolean);
  const withheld = lines.some((l) => l.withheld) || data?.special.some((s) => s.withheld); const more = data && data.roles.length > 1;
  return (
    <Drawer open size={960} title={`What ${name} can do`} onClose={onClose} footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Close</Button></div>}>
      {error ? <Nothing title="This could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>} /> : !data ? <Skeleton active /> : <>
        <Notice of={[!data.active && { tone: 'info', title: `${name} cannot sign in now`, why: 'This is what the roles allow once they can.' }, data.both_sides.length > 0 && { tone: 'info', title: 'Holds both sides of steps that need two people', why: `${data.both_sides.join('. ')}. A second person still has to approve what ${name} asks for.` }]} />
        <Facts items={[['Roles', data.roles.map((r) => `${r.name}${r.ends_on ? ` through ${formatDate(r.ends_on)}` : ''}`).join(', ')], data.later.length > 0 && ['Starts later', data.later.map((r) => `${r.name} on ${formatDate(r.starts_on)}`).join(', ')], closed.length > 0 && ['Closed document categories', closed.join(', ')]]} />
        <div className="ss-list-toolbar rl-gap"><Input allowClear prefix={<Icon name="search" />} className="ss-list-search" placeholder="Search" aria-label="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
          <Select className="rl-level" allowClear placeholder="Area" aria-label="Area" value={area} options={areas} showSearch={searchBox(areas.length)} onChange={setArea} />
          {more && <Select className="rl-level" allowClear placeholder="Role" aria-label="Role" value={role} options={data.roles.map((r) => ({ value: r.name, label: r.name }))} showSearch={searchBox(data.roles.length)} onChange={setRole} />}</div>
        <Tabs className="ss-view-tabs" items={[
          { key: 'records', label: 'Record types', children: <DataTable<Line> opens={null} rowKey="key" dataSource={shown} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} cards={['what', 'from', 'reach']} locale={{ emptyText: <Nothing title={lines.length ? 'No record types found' : 'No record types'} /> }} columns={[
            { title: 'Record type', key: 'label', width: '24%', render: (_, l) => <b>{l.label}</b> }, { title: 'Can', key: 'what', width: '32%', render: (_, l) => l.what }, { title: 'Through the role', key: 'from', render: (_, l) => l.from.join(', ') }, { title: 'Which records', key: 'reach', render: (_, l) => l.reach },
            ...(withheld ? [{ title: 'Off now', key: 'off', render: (_: unknown, l: Line) => l.withheld }] : []),
          ]} /> },
          { key: 'special', label: 'Other rights', children: <DataTable<Rights['special'][number]> opens={null} rowKey="key" dataSource={special} pagination={false} cards={['group', 'from']} locale={{ emptyText: <Nothing title={data.special.length ? 'No rights found' : 'No other rights'} /> }} columns={[
            { title: 'Right', key: 'label', width: '46%', render: (_, s) => <b>{s.label}</b> }, { title: 'Area', key: 'group', render: (_, s) => s.group }, { title: 'Through the role', key: 'from', render: (_, s) => s.from.join(', ') },
            ...(withheld ? [{ title: 'Off now', key: 'off', render: (_: unknown, s: Rights['special'][number]) => s.withheld }] : []),
          ]} /> },
        ]} />
      </>}
    </Drawer>
  );
}
