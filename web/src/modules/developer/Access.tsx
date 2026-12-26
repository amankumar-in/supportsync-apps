// What a key reaches, record type by record type. Precedent: GitHub's fine-grained tokens, which list every permission with its own drop-down.
import { Button, Input } from 'antd';
import { useState } from 'react';
import { Icon } from '../../ui/Icon';
import { Choose } from '../../ui/Choose';
import { GROUPS, NO_SCOPES, type Reach, type RecordType, type Scopes } from './data';

export function Access({ types, value = NO_SCOPES, onChange, id }: { types: RecordType[]; value?: Scopes; onChange?: (v: Scopes) => void; id?: string }) {
  const [find, setFind] = useState(''); const [only, setOnly] = useState<'all' | 'chosen'>('all'); const words = find.trim().toLowerCase(); const n = Object.keys(value.records).length;
  const rows = types.filter((t) => (only === 'all' || value.records[t.key]) && `${t.plural} ${t.label} ${GROUPS[t.group] ?? ''}`.toLowerCase().includes(words)); const groups = [...new Set(rows.map((t) => t.group))].sort((a, b) => (GROUPS[a] ?? a).localeCompare(GROUPS[b] ?? b));
  const set = (key: string, to: Reach | 'none') => { const records = { ...value.records }; if (to === 'none') delete records[key]; else records[key] = to; onChange?.({ ...value, records }); };
  return (
    <div className="dv-access" id={id}>
      <div className="dv-access-head"><Input allowClear prefix={<Icon name="search" />} placeholder="Search record types" aria-label="Search record types" value={find} onChange={(e) => setFind(e.target.value)} /><Choose label="Which record types" value={only} onChange={(v) => setOnly(v)} options={[{ value: 'all', label: 'All' }, { value: 'chosen', label: `Chosen (${n})` }]} /></div>
      <div className="dv-access-list" tabIndex={0} role="group" aria-label="Record types">
        {!rows.length && <p className="dv-small l-quiet l-small l-any">{only === 'chosen' && !words ? 'No record types chosen' : 'No record types match your search'}</p>}
        {groups.map((g) => { const mine = rows.filter((t) => t.group === g); return <section key={g}><h4>{GROUPS[g] ?? g}<Button size="small" type="link" onClick={() => onChange?.({ ...value, records: { ...value.records, ...Object.fromEntries(mine.filter((t) => !value.records[t.key]).map((t) => [t.key, 'read' as const])) } })}>Read all</Button></h4>
          {mine.map((t) => <div key={t.key} className="dv-access-row"><span>{t.plural}</span><Choose<Reach | 'none'> label={`Access to ${t.plural.toLowerCase()}`} value={value.records[t.key] ?? 'none'} onChange={(v) => set(t.key, v)} options={[{ value: 'none', label: 'None' }, { value: 'read', label: 'Read' }, ...(t.write ? [{ value: 'write' as const, label: 'Change' }] : [])]} /></div>)}</section>; })}
      </div>
    </div>
  );
}
