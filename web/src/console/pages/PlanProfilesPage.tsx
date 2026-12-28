// Every health plan and every county of California, with what is known about each once for all agencies. Precedent: Salesforce Health Cloud's payer directory.
import { Input } from 'antd';
import { useSearchParams } from 'react-router';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Page, Status } from '../../ui/Page';
import { useConsole } from '../api';
import { PageHead, QueryState } from '../bits';

interface Place { key: string; kind: 'plan' | 'county'; name: string; confirmed: number; drafts: number; waiting: number; agencies: number; serves: string[] }

export function PlanProfilesPage() {
  const query = useConsole<{ places: Place[] }>(['plan-profiles'], '/api/console/plan-profiles'); const [params, setParams] = useSearchParams();
  const kind = params.get('view') === 'counties' ? 'county' : 'plan'; const search = params.get('q') ?? '';
  const set = (key: string, value: string | null) => setParams((p) => { const next = new URLSearchParams(p); if (value) next.set(key, value); else next.delete(key); return next; }, { replace: true });
  return (
    <Page>
      <PageHead title="Plans and counties" />
      <QueryState query={query}>{(d) => { const words = search.trim().toLowerCase(); const rows = d.places.filter((p) => p.kind === kind && (!words || p.name.toLowerCase().includes(words))); return <>
        <div className="pc-place-tools ss-gap-bottom">
          <Choose view label="Show" value={kind} onChange={(v) => set('view', v === 'county' ? 'counties' : null)} options={[{ value: 'plan', label: 'Health plans' }, { value: 'county', label: 'Counties' }]} />
          <Input.Search allowClear aria-label="Search by name" placeholder="Search by name" value={search} onChange={(e) => set('q', e.target.value)} />
        </div>
        <DataTable<Place> rowKey="key" pagination={false} scroll={{ x: 'max-content' }} cards={['Rules', 'Agencies']} dataSource={rows} opens={{ to: (p) => `/console/plan-profiles/${p.key}` }} locale={{ emptyText: 'No match' }} columns={[
          { title: kind === 'plan' ? 'Health plan' : 'County', render: (_, p) => <strong>{p.name}</strong> },
          { title: 'Rules', render: (_, p) => (p.waiting ? <Status tone="warn">{p.waiting} waiting for approval</Status> : p.drafts ? <Status tone="warn">{p.drafts} not confirmed</Status> : p.confirmed ? <Status tone="good">{p.confirmed} confirmed</Status> : <span className="pc-quiet">None entered</span>) },
          { title: kind === 'plan' ? 'Counties' : 'Health plans', render: (_, p) => (p.serves.length ? p.serves.join(', ') : <span className="pc-quiet">None entered</span>) }, { title: 'Agencies', align: 'right', dataIndex: 'agencies' },
        ]} />
      </>; }}</QueryState>
    </Page>
  );
}
