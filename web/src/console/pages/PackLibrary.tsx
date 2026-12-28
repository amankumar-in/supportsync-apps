// Items for a setup pack: from what the product ships, or from any other pack and version. Precedent: "Add components" of a Salesforce change set.
import { Button, Drawer, Input, Select, Space } from 'antd';
import { useState } from 'react';
import { count, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { searchBox } from '../../ui/Choose';
import { Status } from '../../ui/Page';
import { useConsole } from '../api';
import { Problem, QueryState } from '../bits';
import { useSave } from '../useSave';

interface Row { id: string; key: string; label: string; lines: string[]; section: string }
interface Shelf { label: string; version: number | null; versions: number[]; sections: Array<{ key: string; label: string; items: Array<Omit<Row, 'section'>> }> }

export function LibraryPanel({ packId, rev, has, onClose }: { packId: string; rev: number; /** The items that the pack holds already. */ has: Set<string>; onClose: () => void }) {
  const list = useConsole<{ shelves: Array<{ key: string; label: string; group: string }> }>(['pack-library'], '/api/console/pack-library'); const [from, setFrom] = useState('tasks'); const [version, setVersion] = useState<number>(); const [kind, setKind] = useState<string>(); const [text, setText] = useState(''); const [picked, setPicked] = useState<string[]>([]); const { save, busy, problem } = useSave();
  const shelf = useConsole<Shelf>(['pack-library', from, version ?? ''], `/api/console/pack-library/${encodeURIComponent(from)}${version ? `?version=${version}` : ''}`); const all = (list.data?.shelves ?? []).filter((s) => s.key !== `pack:${packId}`); const groups = [...new Set(all.map((s) => s.group))].map((g) => ({ label: g, options: all.filter((s) => s.group === g).map((s) => ({ value: s.key, label: s.label })) }));
  const add = async () => { if (await save(`/api/console/packs/${packId}/draft/take`, 'POST', { rev, from, version: shelf.data?.version ?? null, items: picked }, `${count(picked.length, 'item')} added to the draft`)) onClose(); };
  const other = (key: string, v?: number) => { setFrom(key); setVersion(v); setPicked([]); setKind(undefined); };
  return (
    <Drawer open size={960} title="Add from library" onClose={onClose} footer={<Space wrap><Button onClick={onClose}>Cancel</Button><Button type="primary" disabled={!picked.length} loading={busy} onClick={() => void add()}>{picked.length ? `Add ${count(picked.length, 'item')}` : 'Add'}</Button></Space>}>
      <Problem error={problem ?? list.error} />
      <Space wrap className="ss-gap-bottom"><Select aria-label="Library" className="pc-pick" value={from} onChange={(k: string) => other(k)} options={groups} showSearch={searchBox(all.length)} popupMatchSelectWidth={false} />
        {(shelf.data?.versions.length ?? 0) > 1 && <Select aria-label="Version" value={shelf.data!.version} onChange={(v: number) => other(from, v)} options={shelf.data!.versions.map((v) => ({ value: v, label: `Version ${v}` }))} />}
        {(shelf.data?.sections.length ?? 0) > 1 && <Select allowClear aria-label="Kind of item" className="pc-pick" placeholder="All kinds" value={kind} onChange={(v?: string) => setKind(v)} options={shelf.data!.sections.map((s) => ({ value: s.key, label: s.label }))} />}<Input.Search allowClear aria-label="Find an item" placeholder="Find" value={text} onChange={(e) => setText(e.target.value)} /></Space>
      <QueryState query={shelf}>{(d) => { const rows: Row[] = d.sections.filter((s) => !kind || s.key === kind).flatMap((s) => s.items.map((i) => ({ ...i, section: s.label }))).filter((r) => !text.trim() || `${r.label} ${r.lines.join(' ')}`.toLowerCase().includes(text.trim().toLowerCase()));
        return <DataTable<Row> rowKey="id" size="small" opens={null} pagination={{ pageSize: 50, hideOnSinglePage: true, showTotal: (n) => formatNumber(n) }} cards={['Kind', 'Holds']} dataSource={rows} locale={{ emptyText: text ? 'No item matches' : 'Nothing in here' }} rowSelection={{ selectedRowKeys: picked, preserveSelectedRowKeys: true, onChange: (k) => setPicked(k.map(String)), getCheckboxProps: (r) => ({ 'aria-label': `Choose ${r.label}` }) as object }} columns={[{ title: 'Item', render: (_, r) => <><strong>{r.label}</strong>{has.has(r.id) && <> <Status tone="none">Replaces the one in this pack</Status></>}</> }, { title: 'Kind', render: (_, r) => r.section }, { title: 'Holds', render: (_, r) => r.lines.slice(0, 3).map((l) => <div key={l} className="pc-quiet">{l}</div>) }]} />; }}</QueryState>
    </Drawer>
  );
}
