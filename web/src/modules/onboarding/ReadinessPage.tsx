// Health plans and go-live: each plan and program the agency works with, what the plan has not confirmed yet, what stays locked by it and the next step, and the drafts
// its lawyer approves. Precedent: the implementation checklist of an EHR, where each payer has its own line, status and next step.
import { App, Button, Form, Input, Select, Skeleton } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, download } from '../../lib/api';
import { errorText } from '../../console/api';
import { formatDate } from '../../lib/format';
import { CellDrawer, GoLiveTag, LevelTag } from '../../onboarding/CellView';
import { LegalList } from '../../onboarding/Legal';
import type { CellRequest, LegalTemplate, Option, SetupCell } from '../../onboarding/types';
import { DataTable } from '../../platform/DataTable';
import { FormDialog } from '../billing/shared';
import '../../styles/onboarding.css';
import { PartTabs } from '../../platform/Views';
import { Head, Nothing, Page, Section, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

interface Data { cells: SetupCell[]; requests: CellRequest[]; legal: LegalTemplate[]; plans: Option[]; programs: Option[] }
const need = (label: string) => [{ required: true, message: `${label} is required.` }];

export function ReadinessPage() {
  const client = useQueryClient(); const { message } = App.useApp(); const [params, setParams] = useSearchParams(); const open = params.get('cell'); const [adding, setAdding] = useState(false); const [busy, setBusy] = useState(false);
  const show = (cell: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (cell) n.set('cell', cell); else n.delete('cell'); return n; }, { replace: true });
  const query = useQuery({ queryKey: ['readiness'], queryFn: () => api<Data>('/api/readiness') }); const d = query.data; const refresh = () => client.invalidateQueries({ queryKey: ['readiness'] });
  const label = (list: Option[], value: string) => list.find((o) => o.value === value)?.label ?? value; const waiting = d?.requests.filter((r) => r.status !== 'confirmed') ?? [];
  const save = async () => { setBusy(true); try { await download('/api/readiness/export'); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const add = async (v: { planId: string; program: string; note?: string }) => { await api('/api/readiness/requests', { json: v }); await refresh(); void message.success('Health plan added'); };
  return (
    <Page cards parts className="is-setup">
      <Head title="Health plans and go-live" actions={<>{Boolean(d?.cells.length) && <Button loading={busy} onClick={() => void save()}>Export</Button>}<Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add health plan</Button></>} />
      {query.isLoading && <Skeleton active />}
      {query.error && <Nothing title="Health plans could not be loaded" action={<Button onClick={() => void query.refetch()}>Try again</Button>} />}
      {d && (
        <PartTabs activeKey={params.get('tab') ?? 'plans'} onChange={(tab) => setParams(tab === 'plans' ? {} : { tab }, { replace: true })} items={[
          { key: 'plans', label: 'Health plans', children: (
            <>
              <DataTable<SetupCell> rowKey="id" pagination={false} dataSource={d.cells} opens={{ run: (c) => show(c.id) }} cards={['Program', 'Readiness', 'Next step']} locale={{ emptyText: <Nothing sign="shield" title="No health plans yet" action={<Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add health plan</Button>}>Add the first plan your agency works with.</Nothing> }} columns={[
                { title: 'Health plan', key: 'plan', render: (_, c) => <b>{c.planName}</b> }, { title: 'Program', dataIndex: 'programName' },
                { title: 'Readiness', key: 'level', render: (_, c) => <LevelTag cell={c} /> }, { title: 'Plan forms', key: 'research', responsive: ['xl'], render: (_, c) => c.researchLabel },
                { title: 'Not confirmed', key: 'open', render: (_, c) => (c.open.length ? `${c.open.length} ${c.open.length === 1 ? 'item' : 'items'}` : '') },
                { title: 'Next step', key: 'next', render: (_, c) => c.next && <>{c.next.path ? <Link to={c.next.path} onClick={(e) => e.stopPropagation()}>{c.next.text}</Link> : c.next.text}{c.next.who === 'supportsync' && <small className="l-quiet l-block l-small">SupportSync</small>}</> },
                { title: 'Go-live', key: 'live', responsive: ['lg'], render: (_, c) => <GoLiveTag cell={c} /> },
              ]} />
              {waiting.length > 0 && <Section title="Orders with SupportSync"><DataTable<CellRequest> rowKey="id" size="small" pagination={false} dataSource={waiting} opens={null} cards={['Program', 'Status']} columns={[{ title: 'Health plan', render: (_, r) => label(d.plans, r.plan_id) }, { title: 'Program', render: (_, r) => label(d.programs, r.program) }, { title: 'Added', render: (_, r) => formatDate(r.requested_at) }, { title: 'Status', render: (_, r) => <Tag tone={r.status === 'pending' ? 'info' : 'none'}>{r.status === 'pending' ? 'Waiting for SupportSync' : 'Declined'}</Tag> }]} /></Section>}
            </>
          ) },
          { key: 'legal', label: 'Notices and consents', children: <LegalList templates={d.legal} onRecord={async (key, input) => { await api(`/api/readiness/legal/${key}`, { json: input }); await refresh(); void client.invalidateQueries({ queryKey: ['onboarding'] }); }} /> },
        ]} />
      )}
      {open && <CellDrawer id={open} base="/api/readiness/cells" call={api} side="client" can={() => false} onClose={() => show(null)} />}
      {adding && <FormDialog<{ planId: string; program: string; note?: string }> title="Add health plan" ok="Add health plan" about="Staff can work by hand at once. SupportSync confirms the order." onClose={() => setAdding(false)} onSave={add}>
        <Form.Item name="planId" label="Health plan" rules={need('Health plan')}><Select options={d?.plans} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
        <Form.Item name="program" label="Program" rules={need('Program')}><Select options={d?.programs} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
        <Form.Item name="note" label="Note"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>
      </FormDialog>}
    </Page>
  );
}
