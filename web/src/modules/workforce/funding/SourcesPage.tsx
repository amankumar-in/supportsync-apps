// Funding sources and cost codes, with the program codes beside them. Follows the funding sources and GL codes page of CaseWorthy.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { Head, MoreActions, Page, Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { Reminders } from './Reminders';
import { errorText, FormDialog, Loaded, NoAccess, PickTag, RecordDialog, required, useDelete } from './shared';

interface Source { id: string; name: string; type: string; cost_code: string | null; payer_id: string | null; grant_id: string | null; active: boolean }
interface Code { value: string; label: string; active: boolean; used: number }
interface Setup { can_edit: boolean; sources: Source[]; cost_codes: Code[]; defaults: Array<{ payer_id: string; program_id: string; cost_code: string }>; programs: Array<{ id: string; name: string; code: string | null }>; payers: Array<{ id: string; name: string }> }
const inUse = (active: boolean) => <Status tone={active ? 'good' : 'none'}>{active ? 'In use' : 'Not in use'}</Status>;

export function SourcesPage() {
  const { can, refresh } = useMeta(); const allowed = can('funding.manage') || can('grant.view'); const client = useQueryClient();
  const query = useQuery({ queryKey: ['funding', 'setup'], queryFn: () => act<Setup>('get_funding_setup', {}), enabled: allowed });
  if (!allowed) return <Page><NoAccess what="see funding sources" /></Page>; const done = () => { void refresh(); void client.invalidateQueries(); };
  return (
    <Page cards parts>
      <Head title="Funding sources and cost codes" />
      <Loaded query={query} rows={8} title="Could not load the funding sources">{(d) => <><Sources d={d} /><CostCodes d={d} onDone={done} />{d.cost_codes.some((c) => c.active) && d.payers.length > 0 && <Defaults d={d} onDone={done} />}<ProgramCodes d={d} /><Reminders /></>}</Loaded>
    </Page>
  );
}

function Sources({ d }: { d: Setup }) {
  const [open, setOpen] = useState<Source | 'new' | null>(null); const remove = useDelete('funding_source', 'funding source'); const code = (v: string | null) => d.cost_codes.find((c) => c.value === v)?.label ?? ''; const own = open !== 'new' && open ? open : null;
  // A plan's source is named after the payer, and a grant's after the grant: there only the cost code and the state are the agency's to set.
  const fields = [...(own?.payer_id || own?.grant_id ? [] : ['name']), ...(d.cost_codes.length ? ['cost_code'] : []), 'active', 'notes'];
  return (
    <Section title="Funding sources" extra={d.can_edit && <Button onClick={() => setOpen('new')}>Add funding source</Button>}>
      <DataTable<Source> opens={{ run: setOpen, when: () => d.can_edit }} rowKey="id" dataSource={d.sources} pagination={false} cards={['t', 's']} locale={{ emptyText: 'No funding sources' }}
        columns={[
          { title: 'Funding source', key: 'n', render: (_, r) => <b>{r.name}</b> }, { title: 'Type', key: 't', render: (_, r) => <PickTag list="funding_source_type" value={r.type} /> },
          ...(d.cost_codes.length ? [{ title: 'Cost code', key: 'c', render: (_: unknown, r: Source) => code(r.cost_code) }] : []), { title: 'Status', key: 's', render: (_, r) => inUse(r.active) },
          ...(d.can_edit ? [{ title: '', key: 'x', align: 'right' as const, render: (_: unknown, r: Source) => (r.payer_id || r.grant_id || r.type === 'agency_unfunded' ? null : <MoreActions label={`More for ${r.name}`} items={[{ key: 'd', label: 'Delete', danger: true, onClick: () => remove(r.id, r.name) }]} />) }] : []),
        ]} />
      {open && <RecordDialog object="funding_source" fields={fields} record={own ? (own as unknown as RecordRow) : null} title={own ? own.name : 'Add funding source'} ok={own ? 'Save funding source' : 'Add funding source'} onClose={() => setOpen(null)} done={own ? 'Funding source saved' : 'Funding source added'} />}
    </Section>
  );
}

function CostCodes({ d, onDone }: { d: Setup; onDone: () => void }) {
  const [open, setOpen] = useState<Code | 'new' | null>(null); const { message } = App.useApp(); const own = open !== 'new' && open ? open : null;
  const set = async (c: Code, active: boolean) => { try { await act('save_cost_code', { value: c.value, label: c.label, active }); message.success(active ? 'Cost code in use' : 'Cost code retired'); onDone(); } catch (e) { message.error(errorText(e)); } };
  return (
    <Section title="Cost codes" extra={d.can_edit && <Button onClick={() => setOpen('new')}>Add cost code</Button>}>
      <DataTable<Code> opens={{ run: setOpen, when: () => d.can_edit }} rowKey="value" dataSource={d.cost_codes} pagination={false} cards={['u', 's']} locale={{ emptyText: 'No cost codes' }}
        columns={[
          { title: 'Cost code', key: 'n', render: (_, c) => <b>{c.label}</b> }, { title: 'Entries', key: 'u', align: 'right', render: (_, c) => c.used || '' }, { title: 'Status', key: 's', render: (_, c) => <Status tone={c.active ? 'good' : 'none'}>{c.active ? 'In use' : 'Retired'}</Status> },
          ...(d.can_edit ? [{ title: '', key: 'x', align: 'right' as const, render: (_: unknown, c: Code) => <MoreActions label={`More for ${c.label}`} items={[{ key: 'e', label: 'Rename', onClick: () => setOpen(c) }, { key: 'r', label: c.active ? 'Retire' : 'Use again', onClick: () => void set(c, !c.active) }]} /> }] : []),
        ]} />
      {open && <FormDialog<{ label: string }> title={own ? 'Rename cost code' : 'Add cost code'} ok={own ? 'Save' : 'Add cost code'} initial={{ label: own?.label ?? '' }} onClose={() => setOpen(null)} onSave={async (v) => { await act('save_cost_code', { ...(own ? { value: own.value } : {}), label: v.label.trim() }); onDone(); }}>
        <Form.Item name="label" label="Cost code" rules={[required('Cost code')]}><Input maxLength={80} placeholder="6100 Program salaries" /></Form.Item>
      </FormDialog>}
    </Section>
  );
}

function Defaults({ d, onDone }: { d: Setup; onDone: () => void }) {
  const { message } = App.useApp(); const rows = d.payers.flatMap((p) => d.programs.map((g) => ({ key: `${p.id}|${g.id}`, payer: p, program: g, code: d.defaults.find((x) => x.payer_id === p.id && x.program_id === g.id)?.cost_code ?? null }))); const label = (v: string | null) => d.cost_codes.find((c) => c.value === v)?.label ?? '';
  const set = async (r: (typeof rows)[number], code: string | null) => { try { await act('set_default_cost_code', { payer_id: r.payer.id, program_id: r.program.id, cost_code: code }); onDone(); } catch (e) { message.error(errorText(e)); } };
  return (
    <Section title="Default cost codes">
      <DataTable<(typeof rows)[number]> opens={null} rowKey="key" dataSource={rows} pagination={rows.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} cards={['g', 'c']}
        columns={[
          { title: 'Health plan', key: 'p', render: (_, r) => <b>{r.payer.name}</b> }, { title: 'Program', key: 'g', render: (_, r) => r.program.name },
          { title: 'Cost code', key: 'c', render: (_, r) => (d.can_edit ? <Select allowClear className="wf-code-select" placeholder="None" aria-label={`Default cost code of ${r.payer.name}, ${r.program.name}`} value={r.code ?? undefined} onChange={(v?: string) => void set(r, v ?? null)} options={d.cost_codes.filter((c) => c.active || c.value === r.code).map((c) => ({ value: c.value, label: c.active ? c.label : `${c.label} (retired)` }))} /> : label(r.code)) },
        ]} />
    </Section>
  );
}

const ProgramCodes = ({ d }: { d: Setup }) => (
  <Section title="Program codes" extra={<Link to="/o/program">Programs</Link>}>
    <DataTable<Setup['programs'][number]> opens={{ to: (p) => `/o/program/${p.id}` }} rowKey="id" dataSource={d.programs} pagination={false} cards={['c']} locale={{ emptyText: 'No programs' }}
      columns={[{ title: 'Program', key: 'n', render: (_, p) => <b>{p.name}</b> }, { title: 'Program code', key: 'c', render: (_, p) => p.code }]} />
  </Section>
);
