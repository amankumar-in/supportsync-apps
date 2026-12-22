// Library: images, text snippets and templates with their rights, consent link and review state.
// Follows Sprout Social's asset library (approved assets, usage rights, expiry, filter by type and status).
import { MoreOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Dropdown, Form, Input, Select, Tag, Upload } from 'antd';
import type { TableProps } from 'antd';
import { useMemo, useState } from 'react';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { api } from '../../../lib/api';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { assetProblems, readBase64, setItemStatus, uploadAssetFile, useMarketingAccess, useMarketingRefresh } from './data';
import { AssetImage, count, errorText, ExpiryTag, FieldsModal, FilterFold, Loaded, MarketingFrame, NoAccess, NothingHere, PickTag, usePhone } from './shared';
import { DataTable } from '../../../platform/DataTable';

const ASSET_FIELDS = ['name', 'kind', 'content_type', 'audience', 'language', 'body', 'alt_text', 'right_to_use_confirmed', 'is_stock_photo', 'license_note', 'shows_real_person', 'consent_id', 'ai_generated', 'machine_translated', 'last_reviewed_on', 'compliance_notes'];
const MAX_BYTES = 8 * 1024 * 1024;

export function LibraryPage() {
  const access = useMarketingAccess();
  const { message, modal } = App.useApp();
  const { can } = useMeta();
  const phone = usePhone();
  const refresh = useMarketingRefresh();
  const [filters, setFilters] = useState<{ q: string; kind?: string; status?: string; audience?: string; usable: boolean }>({ q: '', usable: false });
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const today = agencyToday();
  const query = useRecords('marketing_asset', {
    q: filters.q || undefined, sort: [{ field: 'name', dir: 'asc' }], pageSize: 500,
    filters: [...(filters.kind ? [{ field: 'kind', op: 'eq' as const, value: filters.kind }] : []), ...(filters.status ? [{ field: 'status', op: 'eq' as const, value: filters.status }] : []), ...(filters.audience ? [{ field: 'audience', op: 'eq' as const, value: filters.audience }] : [])],
  }, access.library);
  const consents = useRecords('marketing_consent', { pageSize: 500 }, can('marketing_consent.view'));
  const consentMap = useMemo(() => new Map((consents.data?.records ?? []).map((c) => [c.id, c])), [consents.data]);
  const { picklist } = useMeta();
  if (!access.library) return <NoAccess what="view the marketing library" />;
  const rows = (query.data?.records ?? []).filter((r) => !filters.usable || assetProblems(r, consentMap, today).length === 0);
  const act = async (record: RecordRow, status: 'approved' | 'retired' | 'draft', done: string) => {
    try { await setItemStatus('assets', record.id, status); refresh(); void message.success(done); }
    catch (e) { modal.error({ title: 'Could not change this item', content: errorText(e) }); }
  };
  const markReviewed = async (record: RecordRow) => {
    try { await api(`/api/o/marketing_asset/${record.id}`, { method: 'PATCH', json: { last_reviewed_on: today, _version: record.updated_at } }); refresh(); void message.success('Review date saved'); }
    catch (e) { modal.error({ title: 'Could not save the review date', content: errorText(e) }); }
  };
  const columns: TableProps<RecordRow>['columns'] = [
    { title: 'Preview', key: 'preview', width: 84, render: (_: unknown, r: RecordRow) => (r.kind === 'image' && r.file_id ? <AssetImage id={r.id} alt={String(r.alt_text ?? r.name ?? '')} /> : <span className="ss-empty">—</span>) },
    { title: 'Name', dataIndex: 'name', key: 'name', sorter: (a, b) => String(a.name).localeCompare(String(b.name)), defaultSortOrder: 'ascend',
      render: (_: unknown, r: RecordRow) => (access.editAsset ? <Button type="link" className="wf-mkt-link-button" onClick={() => setEditing(r)}>{String(r.name ?? '')}</Button> : <span>{String(r.name ?? '')}</span>) },
    { title: 'Type', dataIndex: 'kind', key: 'kind', width: 130, sorter: (a, b) => String(a.kind).localeCompare(String(b.kind)), render: (v: unknown) => <PickTag list="marketing_asset_kind" value={v} /> },
    { title: 'Audience', dataIndex: 'audience', key: 'audience', width: 160, render: (v: unknown) => <PickTag list="marketing_audience" value={v} /> },
    {
      title: 'Rights', key: 'rights', width: 220,
      render: (_: unknown, r: RecordRow) => (
        <span className="wf-mkt-tags">
          {r.kind === 'image' && <Tag color={r.right_to_use_confirmed === true ? 'green' : 'red'} variant="filled">{r.right_to_use_confirmed === true ? 'Right to use confirmed' : 'Right to use missing'}</Tag>}
          {r.is_stock_photo === true && <Tag variant="filled">Stock{r.license_note ? `: ${String(r.license_note)}` : ''}</Tag>}
          {r.ai_generated === true && <Tag variant="filled">AI-generated</Tag>}
          {r.shows_real_person === true && <Tag color="purple" variant="filled">Shows a real person</Tag>}
          {r.kind !== 'image' && r.ai_generated !== true && r.machine_translated !== true && <span className="ss-empty">—</span>}
          {r.machine_translated === true && <Tag variant="filled">Machine translated</Tag>}
        </span>
      ),
    },
    {
      title: 'Consent', key: 'consent', width: 190,
      render: (_: unknown, r: RecordRow) => {
        if (!r.consent_id) return <span className="ss-empty">{r.shows_real_person === true ? 'Missing' : '—'}</span>;
        const c = consentMap.get(String(r.consent_id));
        return <span className="wf-mkt-tags"><span>{String(c?.number ?? r._labels?.consent_id ?? 'Linked')}</span>{c?.expires_on ? <ExpiryTag date={c.expires_on} /> : null}</span>;
      },
    },
    { title: 'Status', dataIndex: 'status', key: 'status', width: 120, sorter: (a, b) => String(a.status).localeCompare(String(b.status)), render: (v: unknown) => <PickTag list="marketing_item_status" value={v} /> },
    { title: 'Last review', dataIndex: 'last_reviewed_on', key: 'last_reviewed_on', width: 130, sorter: (a, b) => String(a.last_reviewed_on ?? '').localeCompare(String(b.last_reviewed_on ?? '')), render: (v: unknown) => (v ? formatDate(v) : <span className="ss-empty">Not reviewed</span>) },
    {
      title: 'Use', key: 'use', width: 260,
      render: (_: unknown, r: RecordRow) => {
        const problems = assetProblems(r, consentMap, today);
        return problems.length
          ? <ul className="wf-mkt-reasons" aria-label="Why this cannot be used">{problems.map((p) => <li key={p}>{p}</li>)}</ul>
          : <Tag color="green" variant="filled">Can be used</Tag>;
      },
    },
    {
      title: '', key: 'actions', width: 56, fixed: 'right' as const,
      render: (_: unknown, r: RecordRow) => {
        const items = [
          ...(access.editAsset ? [{ key: 'edit', label: 'Edit', onClick: () => setEditing(r) }, { key: 'review', label: 'Mark reviewed today', onClick: () => void markReviewed(r) }] : []),
          ...(access.approve && r.status !== 'approved' ? [{ key: 'approve', label: 'Approve', onClick: () => void act(r, 'approved', 'Item approved') }] : []),
          ...(access.manage && r.status === 'approved' ? [{ key: 'draft', label: 'Return to draft', onClick: () => void act(r, 'draft', 'Item returned to draft') }] : []),
          ...(access.manage && r.status !== 'retired' ? [{ key: 'retire', label: 'Retire', danger: true, onClick: () => void act(r, 'retired', 'Item retired') }] : []),
        ];
        return items.length ? <Dropdown menu={{ items }} trigger={['click']}><Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${String(r.name ?? '')}`} /></Dropdown> : null;
      },
    },
  ];
  const phoneColumns: TableProps<RecordRow>['columns'] = [{
    title: 'Item', key: 'item',
    render: (_: unknown, r: RecordRow) => {
      const problems = assetProblems(r, consentMap, today);
      const action = columns.find((c) => c.key === 'actions')!;
      return (
        <div className="wf-mkt-cell-stack">
          <div className="wf-mkt-cell-row">
            {r.kind === 'image' && r.file_id ? <AssetImage id={r.id} alt={String(r.alt_text ?? r.name ?? '')} /> : null}
            <div className="wf-mkt-cell-stack">
              {access.editAsset ? <Button type="link" className="wf-mkt-link-button" onClick={() => setEditing(r)}>{String(r.name ?? '')}</Button> : <strong>{String(r.name ?? '')}</strong>}
              <span className="wf-mkt-cell-meta"><PickTag list="marketing_asset_kind" value={r.kind} /><PickTag list="marketing_item_status" value={r.status} /></span>
            </div>
            {action.render?.(null, r, 0) as React.ReactNode}
          </div>
          {problems.length ? <ul className="wf-mkt-reasons">{problems.map((p) => <li key={p}>{p}</li>)}</ul> : <Tag color="green" variant="filled">Can be used</Tag>}
        </div>
      );
    },
  }];
  const upload = (
    <Form.Item label="Image file" required={!editing} className="wf-mkt-upload">
      <Upload accept="image/png,image/jpeg,image/webp,image/gif" maxCount={1} beforeUpload={(f) => { setFile(f); return false; }} onRemove={() => setFile(null)} fileList={file ? [{ uid: 'file', name: file.name, status: 'done' as const }] : []}>
        <Button icon={<UploadOutlined />}>{file ? 'Replace file' : 'Select file'}</Button>
      </Upload>
    </Form.Item>
  );
  const close = () => { setAdding(false); setEditing(null); setFile(null); };
  const kinds = picklist('marketing_asset_kind')?.options ?? [];
  const audiences = picklist('marketing_audience')?.options ?? [];
  const statuses = picklist('marketing_item_status')?.options ?? [];
  return (
    <MarketingFrame title="Library" actions={access.createAsset && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add item</Button>}>
      <div className="wf-mkt-filter-row">
        <FilterFold active={[filters.q, filters.kind, filters.status, filters.audience, filters.usable].filter(Boolean).length}>
          <Input.Search className="wf-mkt-search" allowClear placeholder="Search library" aria-label="Search library" onSearch={(q) => setFilters((f) => ({ ...f, q: q.trim() }))} />
          <Select allowClear className="wf-mkt-select" placeholder="Type" aria-label="Type" value={filters.kind} onChange={(kind) => setFilters((f) => ({ ...f, kind }))} options={kinds.map((o) => ({ value: o.value, label: o.label }))} />
          <Select allowClear className="wf-mkt-select" placeholder="Status" aria-label="Status" value={filters.status} onChange={(status) => setFilters((f) => ({ ...f, status }))} options={statuses.map((o) => ({ value: o.value, label: o.label }))} />
          <Select allowClear className="wf-mkt-select" placeholder="Audience" aria-label="Audience" value={filters.audience} onChange={(audience) => setFilters((f) => ({ ...f, audience }))} options={audiences.map((o) => ({ value: o.value, label: o.label }))} />
          <Checkbox checked={filters.usable} onChange={(e) => setFilters((f) => ({ ...f, usable: e.target.checked }))}>Can be used</Checkbox>
        </FilterFold>
      </div>
      <Loaded query={query} rows={6}>
        {() => (
          <DataTable<RecordRow> opens={{ run: (r) => setEditing(r), when: () => access.editAsset }} className="wf-mkt-table" size="middle" rowKey="id" dataSource={rows} columns={phone ? phoneColumns : columns} showHeader={!phone} scroll={phone ? undefined : { x: 1100 }}
            pagination={{ pageSize: 20, hideOnSinglePage: true, showSizeChanger: false, showTotal: (t) => count(t, 'item') }}
            locale={{ emptyText: <NothingHere text={filters.q || filters.kind || filters.status || filters.audience || filters.usable ? 'No items' : 'No items'} /> }} />
        )}
      </Loaded>
      <FieldsModal object="marketing_asset" fields={ASSET_FIELDS} open={adding || Boolean(editing)} onClose={close} record={editing} title={editing ? 'Edit library item' : 'Add library item'} width={760}
        intro={editing?.kind === 'image' && editing.file_id ? <AssetImage id={editing.id} alt={String(editing.alt_text ?? editing.name ?? '')} large /> : undefined}
        wide={['name', 'body', 'compliance_notes', 'license_note']}
        defaults={undefined}
        extra={(v) => (
          <>
            {(v.kind ?? editing?.kind) === 'image' && upload}
            {editing?.status === 'approved' && <Alert type="info" showIcon title="Changing the text, image or consent returns this item to draft." />}
          </>
        )}
        check={(v) => {
          if (v.kind === 'image' && !file && !editing?.file_id) return 'Image file is required.';
          if (file && file.size > MAX_BYTES) return 'The image is larger than 8 MB.';
          return null;
        }}
        afterSave={async (saved) => { if (file) await uploadAssetFile(saved.id, { name: file.name, mime: file.type, base64: await readBase64(file) }); }}
        onSaved={() => { refresh(); }} />
    </MarketingFrame>
  );
}
