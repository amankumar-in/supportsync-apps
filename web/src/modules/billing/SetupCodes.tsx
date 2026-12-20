// Service code library: the code and modifier combinations charges may use. Loaded from the DHCS table; agencies add, change or retire rows.
import { CloudDownloadOutlined, DownloadOutlined, EditOutlined, PlusOutlined, StopOutlined, UndoOutlined } from '@ant-design/icons';
import { App, Button, Input, Select, Table, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { Filter } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { billingPost, listAll, useBillingRefresh } from './data';
import { codeText, count, errorText, LoadError, NothingHere, PickTag, saveCsv, today, usePhone, usePickLabel } from './shared';
import { patchRecord, type ServiceCode } from './setupData';

export function SetupCodes({ readOnly }: { readOnly: boolean }) {
  const { can, picklist } = useMeta();
  const { message, modal } = App.useApp();
  const phone = usePhone();
  const pick = usePickLabel();
  const refresh = useBillingRefresh();
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [program, setProgram] = useState<string | undefined>();
  const [status, setStatus] = useState<string | undefined>('active');
  const [page, setPage] = useState(1);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<ServiceCode | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const t = setTimeout(() => { setQ(text.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [text]);

  const filters = useMemo<Filter[]>(() => [...(program ? [{ field: 'program_type', op: 'eq' as const, value: program }] : []), ...(status ? [{ field: 'status', op: 'eq' as const, value: status }] : [])], [program, status]);
  const params = useMemo(() => ({ q: q || undefined, filters, sort: [{ field: 'code', dir: 'asc' as const }, { field: 'modifier_1', dir: 'asc' as const }], page, pageSize: 25 }), [q, filters, page]);
  const query = useRecords('service_code', params);
  const any = useRecords('service_code', { pageSize: 1 });
  const rows = (query.data?.records ?? []) as ServiceCode[];
  const canAdd = can('service_code.create') && !readOnly;
  const canEdit = can('service_code.edit') && !readOnly;
  const empty = any.data?.total === 0;

  const seed = async () => {
    setBusy(true);
    try {
      const result = await billingPost<{ added: number; source: string }>('/reference/service-codes/seed');
      message.success(result.added ? `${count(result.added, 'code')} loaded from ${result.source}` : 'The library already has codes, so nothing was loaded.');
      refresh();
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  const setActive = (row: ServiceCode, active: boolean) => modal.confirm({
    title: active ? `Bring back ${codeText({ service_code: row.code, modifier_1: row.modifier_1, modifier_2: row.modifier_2 })}?` : `Retire ${codeText({ service_code: row.code, modifier_1: row.modifier_1, modifier_2: row.modifier_2 })}?`,
    content: active ? 'New charges can use this code again.' : 'New charges can no longer use this code. Charges and claims already made keep it, and the row stays in the library.',
    okText: active ? 'Bring back' : 'Retire',
    onOk: async () => {
      try { await patchRecord('service_code', row.id, active ? { status: 'active', effective_to: null } : { status: 'inactive', effective_to: row.effective_to ?? today() }); message.success(active ? 'Code is active again' : 'Code retired'); refresh(); }
      catch (e) { message.error(errorText(e)); }
    },
  });
  const exportCsv = async () => {
    try {
      const all = await listAll<ServiceCode>('service_code', { q: q || undefined, filters, sort: [{ field: 'code', dir: 'asc' }] }, 5000);
      saveCsv('service-codes.csv', ['Code', 'Modifier 1', 'Modifier 2', 'Name', 'Program', 'Unit', 'Unit rule', 'Staff', 'Phone or video', 'Outreach', 'Amount required', 'Source', 'Page', 'From', 'To', 'Status'],
        all.map((r) => [r.code, r.modifier_1, r.modifier_2, r.name, pick('program_type', r.program_type), r.unit_basis, pick('unit_rule', r.unit_rule), pick('staff_classification', r.staff_classification), r.telehealth ? 'Yes' : 'No', r.outreach ? 'Yes' : 'No', r.amount_required ? 'Yes' : 'No', r.source, r.source_page, r.effective_from, r.effective_to, pick('active_status', r.status)]));
    } catch (e) { message.error(errorText(e)); }
  };

  const flags = (r: ServiceCode) => (
    <span className="bl-row">
      {r.staff_classification && <Tag variant="filled">{pick('staff_classification', r.staff_classification)} staff</Tag>}
      {r.telehealth ? <Tag variant="filled">Phone or video</Tag> : null}
      {r.outreach ? <Tag variant="filled">Outreach</Tag> : null}
      {r.amount_required ? <Tag variant="filled">Needs an amount</Tag> : null}
      {r.standard ? <Tooltip title={r.source ? `${r.source}${r.source_page ? `, page ${r.source_page}` : ''}` : undefined}><Tag color="blue" variant="filled">From the DHCS table</Tag></Tooltip> : <Tag color="purple" variant="filled">Added by your agency</Tag>}
    </span>
  );
  const actions = (r: ServiceCode) => (
    <span className="bl-row bl-nowrap">
      <Button type="text" size="small" icon={<EditOutlined />} aria-label={`Edit ${r.code}`} onClick={() => setEditing(r)}>Edit</Button>
      {r.status === 'inactive'
        ? <Button type="text" size="small" icon={<UndoOutlined />} onClick={() => setActive(r, true)}>Bring back</Button>
        : <Button type="text" size="small" icon={<StopOutlined />} onClick={() => setActive(r, false)}>Retire</Button>}
    </span>
  );

  if (empty && !q) {
    return (
      <NothingHere text="The code library is empty. A charge can only use a code and modifier combination that is in the library.">
        <div className="bl-row bl-set-center">
          {can('claim.view') && !readOnly && <Button type="primary" icon={<CloudDownloadOutlined />} loading={busy} onClick={() => void seed()}>Load the DHCS table for ECM and Community Supports</Button>}
          {canAdd && <Button icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add a code by hand</Button>}
        </div>
        <RecordForm object="service_code" open={adding} onClose={() => setAdding(false)} onSaved={() => refresh()} />
      </NothingHere>
    );
  }

  return (
    <div>
      <Typography.Paragraph type="secondary">A charge is refused when its code and modifiers are not in this library. In California the code together with its modifier names the service: for example G9012 with U2 is ECM by non-clinical staff, in person.</Typography.Paragraph>
      <div className="bl-toolbar">
        <Input.Search className="bl-search" allowClear placeholder="Code or words" aria-label="Search service codes" value={text} onChange={(e) => setText(e.target.value)} />
        <Select className="bl-filter" allowClear placeholder="Any program" aria-label="Program" value={program} onChange={(v) => { setProgram(v); setPage(1); }} options={(picklist('program_type')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} popupMatchSelectWidth={false} />
        <Select className="bl-filter" allowClear placeholder="Active and retired" aria-label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Retired' }]} />
        <span className="ss-toolbar-spacer" />
        <Button icon={<DownloadOutlined />} onClick={() => void exportCsv()}>Export CSV</Button>
        {canAdd && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add a code</Button>}
      </div>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load the code library" /> : phone ? (
        <div className="bl-card-list">
          {rows.map((r) => (
            <div className="bl-card-item" key={r.id}>
              <div className="bl-card-item-head"><Typography.Text strong className="bl-mono">{codeText({ service_code: r.code, modifier_1: r.modifier_1, modifier_2: r.modifier_2 })}</Typography.Text>{r.status === 'inactive' ? <Tag variant="filled">Retired</Tag> : <PickTag list="active_status" value={r.status ?? 'active'} />}</div>
              <span>{r.name}</span>
              <span className="bl-hint">{pick('program_type', r.program_type)}{r.unit_basis ? ` · ${r.unit_basis}` : ''}</span>
              {flags(r)}
            </div>
          ))}
          {!query.isLoading && !rows.length && <NothingHere text="No code matches these filters" />}
        </div>
      ) : (
        <Table<ServiceCode>
          className="bl-table" size="middle" rowKey="id" loading={query.isFetching} dataSource={rows} scroll={{ x: 'max-content' }}
          pagination={{ current: page, pageSize: 25, total: query.data?.total ?? 0, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true, showTotal: (total) => count(total, 'code') }}
          locale={{ emptyText: <NothingHere text="No code matches these filters" /> }}
          rowClassName={(r) => (r.status === 'inactive' ? 'bl-set-row-ended' : '')}
          columns={[
            { title: 'Code', width: 130, render: (_, r) => <Typography.Text strong className="bl-mono">{codeText({ service_code: r.code, modifier_1: r.modifier_1, modifier_2: r.modifier_2 })}</Typography.Text> },
            { title: 'Service', render: (_, r) => <div className="bl-set-wrap"><div>{r.name}</div>{r.description && r.description !== r.name ? <div className="bl-hint">{r.description}</div> : null}</div> },
            { title: 'Program', render: (_, r) => pick('program_type', r.program_type) || '—' },
            { title: 'Unit', render: (_, r) => <div><div>{r.unit_basis || '—'}</div>{r.unit_rule ? <div className="bl-hint">{pick('unit_rule', r.unit_rule)}</div> : null}</div> },
            { title: 'Used when', render: (_, r) => flags(r) },
            { title: 'In force', render: (_, r) => <span className="bl-nowrap">{formatDate(r.effective_from) || 'No start'} to {formatDate(r.effective_to) || 'no end'}</span> },
            { title: 'Status', render: (_, r) => (r.status === 'inactive' ? <Tag variant="filled">Retired</Tag> : <PickTag list="active_status" value={r.status ?? 'active'} />) },
            ...(canEdit ? [{ title: '', key: 'actions', fixed: 'right' as const, render: (_: unknown, r: ServiceCode) => actions(r) }] : []),
          ]}
        />
      )}
      <RecordForm object="service_code" open={adding} onClose={() => setAdding(false)} onSaved={() => refresh()} />
      <RecordForm object="service_code" open={Boolean(editing)} record={editing} onClose={() => setEditing(null)} onSaved={() => refresh()} />
    </div>
  );
}
