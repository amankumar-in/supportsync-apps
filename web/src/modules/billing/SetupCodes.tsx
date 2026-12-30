// Service codes: the code and modifier combinations charges may use, each with the name members read on their bill in English and Spanish.
// Loaded from the state's table; an agency adds, changes or retires rows. A row opens in a panel.
import { App, Button } from 'antd';
import { PartTabs } from '../../platform/Views';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { RecordForm } from '../../platform/RecordForm';
import { Icon } from '../../ui/Icon';
import { Count, MoreActions, Nothing, Status } from '../../ui/Page';
import { billingPost, useBillingRefresh } from './data';
import { PickFilter, SearchBox, Toolbar, useFilters } from './memberShared';
import { codeText, count, errorText, LoadError, today, usePickLabel, useListExport } from './shared';
import { patchRecord, type ServiceCode } from './setupData';
import { None, SetupPage } from './setupShared';

const words = (r: ServiceCode) => codeText({ service_code: r.code, modifier_1: r.modifier_1, modifier_2: r.modifier_2 });
/** The name says the unit already: "per 30 min" under "…, 30 minutes". */
const saysUnit = (name: string, unit: string) => unit.toLowerCase().split(/\W+/).filter((x) => x && x !== 'per').every((x) => name.toLowerCase().includes(x));

export function SetupCodes() {
  const { can, picklist } = useMeta(); const { message, modal } = App.useApp(); const pick = usePickLabel(); const refresh = useBillingRefresh(); const f = useFilters(); const [params, setParams] = useSearchParams(); const [form, setForm] = useState<ServiceCode | 'new' | null>(null); const [busy, setBusy] = useState(false); const [page, setPage] = useState(1);
  const retired = params.get('show') === 'retired'; const q = f.get('q') ?? ''; const program = f.get('program'); const names = params.get('names') === 'missing';
  const base = useMemo<Filter[]>(() => [...(program ? [{ field: 'program_type', op: 'eq' as const, value: program }] : []), ...(names ? [{ field: 'member_name', op: 'is_empty' as const }] : [])], [program, names]); const filters = [...base, { field: 'status', op: 'eq' as const, value: retired ? 'inactive' : 'active' }];
  const query = useRecords('service_code', { q: q || undefined, filters, sort: [{ field: 'code', dir: 'asc' }, { field: 'modifier_1', dir: 'asc' }], page, pageSize: 50 }); const any = useRecords('service_code', { pageSize: 1 }); const out = useRecords('service_code', { filters: [{ field: 'status', op: 'eq', value: 'inactive' }], pageSize: 1 });
  const rows = (query.data?.records ?? []) as ServiceCode[]; const add = can('service_code.create'); const edit = can('service_code.edit'); const empty = any.data?.total === 0;
  const files = useListExport();
  const seed = async () => { setBusy(true); try { const r = await billingPost<{ added: number; source: string }>('/reference/service-codes/seed'); message.success(r.added ? `${count(r.added, 'code')} added from ${r.source}` : 'The codes were already there'); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); } };
  const setActive = (r: ServiceCode, active: boolean) => modal.confirm({ title: active ? `Use ${words(r)} again?` : `Retire ${words(r)}?`, content: active ? 'New charges can use this code again.' : 'New charges cannot use this code. Charges and claims that have it keep it.', okText: active ? 'Use again' : 'Retire',
    onOk: async () => { try { await patchRecord('service_code', r.id, active ? { status: 'active', effective_to: null } : { status: 'inactive', effective_to: r.effective_to ?? today() }); message.success(active ? 'Code in use again' : 'Code retired'); refresh(); } catch (e) { message.error(errorText(e)); } } });
  return (
    <SetupPage title="Service codes" actions={<><MoreActions label="More actions for service codes" items={empty ? [] : files('service_code', { q: q || undefined, filters, sort: [{ field: 'code', dir: 'asc' }] }, ['code', 'modifier_1', 'modifier_2', 'name', 'member_name', 'member_name_es', 'program_type', 'unit_basis', 'unit_rule', 'staff_classification', 'telehealth', 'outreach', 'amount_required', 'source', 'source_page', 'effective_from', 'effective_to', 'status'],
      ['code', 'modifier_1', 'modifier_2', 'name', 'program_type', 'unit_basis', 'staff_classification', 'source', 'source_page', 'effective_from', 'effective_to', 'status'])} />{empty && can('claim.view') ? <>{add && <Button onClick={() => setForm('new')}>Add code</Button>}<Button type="primary" loading={busy} onClick={() => void seed()}>Load the state’s code table</Button></> : add && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setForm('new')}>Add code</Button>}</>}>
      {empty ? <Nothing title="No service codes">Charges can use only codes that are on this list.</Nothing> : <>
        <PartTabs activeKey={retired ? 'retired' : 'active'} onChange={(k) => { setPage(1); setParams((now) => { const next = new URLSearchParams(now); if (k === 'retired') next.set('show', k); else next.delete('show'); return next; }, { replace: true }); }} items={[{ key: 'active', label: 'In use' }, { key: 'retired', label: <>Retired{out.data?.total ? <Count n={out.data.total} /> : null}</> }]} />
        <section className="pg-sheet"><Toolbar on={(program ? 1 : 0) + (names ? 1 : 0)} search={<SearchBox filters={f} placeholder="Code or service" label="Find a service code" />}><PickFilter filters={f} name="program" label="Program" options={(picklist('program_type')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /><PickFilter filters={f} name="names" label="Name for members" options={[{ value: 'missing', label: 'Not named yet' }]} /></Toolbar>
        {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load service codes" /> : (
          <DataTable<ServiceCode> once opens={{ run: (r) => setForm(r), when: () => edit }} rowKey="id" loading={query.isLoading} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Service', 'Name for members', 'Program']} pagination={{ current: page, pageSize: 50, total: query.data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true, showTotal: (t) => count(t, 'code') }} locale={{ emptyText: <Nothing title={q || base.length ? 'No codes match' : retired ? 'No retired codes' : 'No codes in use'} /> }}
            columns={[
              { title: 'Code', key: 'c', render: (_, r) => <b className="bl-code">{words(r)}</b> },
              { title: 'Service', key: 's', className: 'bl-long', render: (_, r) => <span className="bl-needs">{r.name}{r.unit_basis && !saysUnit(r.name, r.unit_basis) && <span className="bl-under">{r.unit_basis}</span>}</span> },
              ...(rows.some((r) => r.member_name || r.member_name_es) ? [{ title: 'Name for members', key: 'm', render: (_: unknown, r: ServiceCode) => (r.member_name || r.member_name_es ? <span className="bl-needs">{r.member_name || <None>No English name</None>}<span className="bl-under">{r.member_name_es || 'No Spanish name'}</span></span> : <None>None</None>) }] : []),
              { title: 'Program', key: 'p', render: (_, r) => pick('program_type', r.program_type) || <None>Any</None> },
              ...(rows.some((r) => r.staff_classification || r.telehealth || r.outreach) ? [{ title: 'Used for', key: 'u', render: (_: unknown, r: ServiceCode) => [r.staff_classification && `${pick('staff_classification', r.staff_classification)} staff`, r.telehealth && 'telehealth', r.outreach && 'outreach'].filter(Boolean).join(', ') || <None>Any</None> }] : []),
              { title: 'In effect', key: 'd', render: (_, r) => <span className="bl-nowrap">{r.effective_from ? `From ${formatDate(r.effective_from)}` : 'Always'}{r.effective_to ? ` to ${formatDate(r.effective_to)}` : ''}</span> },
              { title: 'Source', key: 'o', render: (_, r) => (r.standard ? <span>State table{r.source_page ? `, page ${r.source_page}` : ''}</span> : <Status tone="none">Added by the agency</Status>) },
              ...(edit ? [{ title: '', key: 'x', render: (_: unknown, r: ServiceCode) => <MoreActions label={`More actions for ${words(r)}`} items={[r.status === 'inactive' ? { key: 'on', label: 'Use again', onClick: () => setActive(r, true) } : { key: 'off', label: 'Retire', onClick: () => setActive(r, false) }]} /> }] : []),
            ]} />
        )}</section>
      </>}
      <RecordForm object="service_code" open={form !== null} record={form === 'new' ? null : form} onClose={() => setForm(null)} onSaved={() => refresh()} />
    </SetupPage>
  );
}
