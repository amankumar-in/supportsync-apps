// Story and photo consents: each authorization with its status, permitted use and expiry.
// Follows a consent register in Hootsuite and Sprout Social's asset rights tracking: status, expiry, and what the consent covers.
import { MoreOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Dropdown, Input, Select, Tag, Typography } from 'antd';
import type { TableProps } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { Filter, RecordRow } from '../../../lib/types';
import { getConsentUses, mkt, revokeConsent, useMarketingAccess, useMarketingRefresh, type ConsentUses } from './data';
import { ActionDialog, ChannelTags, count, dateState, errorText, ExpiryTag, FieldsModal, FilterFold, Loaded, MarketingFrame, NoAccess, NothingHere, PickTag, usePhone, usePickLabel, type ActionRequest } from './shared';
import { DataTable } from '../../../platform/DataTable';

const CONSENT_FIELDS = ['kind', 'request_reference', 'staff_user_id', 'scope', 'signed_on', 'expires_on', 'authorization_document', 'name_may_be_used', 'photo_may_be_used', 'notes'];
const PAGE_SIZE = 25;

export function ConsentsPage() {
  const access = useMarketingAccess();
  const { message, modal } = App.useApp();
  const { personName, picklist } = useMeta();
  const phone = usePhone();
  const label = usePickLabel();
  const refresh = useMarketingRefresh();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<string | undefined>();
  const [kind, setKind] = useState<string | undefined>();
  const [expiry, setExpiry] = useState<string | undefined>();
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState<{ field: string; dir: 'asc' | 'desc' }>({ field: 'expires_on', dir: 'asc' });
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const [request, setRequest] = useState<ActionRequest | null>(null);
  const today = agencyToday();
  const soon = dayjs(today).add(30, 'day').format('YYYY-MM-DD');
  const filters: Filter[] = [
    ...(status ? [{ field: 'status', op: 'eq' as const, value: status === 'expired' ? 'signed' : status }] : []),
    ...(status === 'expired' ? [{ field: 'expires_on', op: 'lt' as const, value: today }] : []),
    ...(kind ? [{ field: 'kind', op: 'eq' as const, value: kind }] : []),
    ...(expiry === 'expired' ? [{ field: 'expires_on', op: 'lt' as const, value: today }] : []),
    ...(expiry === 'soon' ? [{ field: 'expires_on', op: 'between' as const, value: [today, soon] }] : []),
  ];
  const query = useRecords('marketing_consent', { q: q || undefined, filters, sort: [sort], page, pageSize: PAGE_SIZE }, access.consents);
  if (!access.consents) return <NoAccess what="view story and photo consents" />;

  const revoke = async (r: RecordRow) => {
    let uses: ConsentUses | null = null;
    try { uses = await getConsentUses(r.id); } catch (e) { modal.error({ title: 'Could not load consent usage', content: errorText(e) }); return; }
    const used = uses.posts.length + uses.assets.length;
    setRequest({
      title: `Revoke ${String(r.number ?? 'consent')}`, okText: 'Revoke consent', danger: true,
      body: used ? (
        <Alert type="warning" showIcon className="ss-gap-bottom" title={`Used by ${count(uses.posts.length, 'post')} and ${count(uses.assets.length, 'library item')}`}
          description={<ul className="wf-mkt-list">{uses.posts.map((p) => <li key={p.id}><Link to={mkt.post(p.id)}>{p.number} {p.title}</Link> · {label('marketing_post_status', p.status)}</li>)}{uses.assets.map((a) => <li key={a.id}>{a.name} · {label('marketing_item_status', a.status)}</li>)}</ul>} />
      ) : null,
      fields: [{ name: 'reason', label: 'Reason', kind: 'textarea' }],
      onSubmit: async (v) => {
        const result = await revokeConsent(r.id, String(v.reason ?? '').trim());
        refresh();
        void message.success(`Consent revoked${result.posts.length || result.assets.length ? ` · ${count(result.posts.length, 'post')} and ${count(result.assets.length, 'library item')} updated` : ''}`);
      },
    });
  };
  const order = (key: string) => (sort.field === key ? (sort.dir === 'asc' ? 'ascend' as const : 'descend' as const) : null);
  const shownStatus = (r: RecordRow) => (r.status === 'signed' && dateState(r.expires_on).tone === 'past' ? 'expired' : r.status);
  const actions = (r: RecordRow) => {
    const items = [
      ...(access.editConsent && r.status !== 'revoked' ? [{ key: 'edit', label: 'Edit', onClick: () => setEditing(r) }] : []),
      ...(access.manage && r.status !== 'revoked' ? [{ key: 'revoke', label: 'Revoke', danger: true, onClick: () => void revoke(r) }] : []),
    ];
    return items.length ? <Dropdown menu={{ items }} trigger={['click']}><Button type="text" icon={<MoreOutlined />} aria-label={`Actions for ${String(r.number ?? 'consent')}`} /></Dropdown> : null;
  };
  const who = (r: RecordRow) => (r.kind === 'staff_media' ? personName(r.staff_user_id) || 'Staff member' : String(r.request_reference ?? '—'));
  const columns: TableProps<RecordRow>['columns'] = phone
    ? [{
      title: 'Consent', key: 'consent',
      render: (_: unknown, r: RecordRow) => (
        <div className="wf-mkt-cell-stack">
          <div className="wf-mkt-cell-row"><strong>{String(r.number ?? '')} · {who(r)}</strong>{actions(r)}</div>
          <span className="wf-mkt-cell-meta"><PickTag list="marketing_consent_status" value={shownStatus(r)} />{r.expires_on ? `Expires ${formatDate(r.expires_on)}` : 'No expiration date'}</span>
          <ChannelTags channels={r.scope} />
        </div>
      ),
    }]
    : [
      { title: 'Number', dataIndex: 'number', key: 'number', width: 110, sorter: true, sortOrder: order('number'), render: (_: unknown, r: RecordRow) => (access.editConsent && r.status !== 'revoked' ? <Button type="link" className="wf-mkt-link-button" onClick={() => setEditing(r)}>{String(r.number ?? '')}</Button> : String(r.number ?? '')) },
      { title: 'Type', dataIndex: 'kind', key: 'kind', width: 210, sorter: true, sortOrder: order('kind'), render: (v: unknown) => <PickTag list="marketing_consent_kind" value={v} /> },
      { title: 'Subject', dataIndex: 'request_reference', key: 'request_reference', width: 170, sorter: true, sortOrder: order('request_reference'), render: (_: unknown, r: RecordRow) => who(r) },
      { title: 'Status', dataIndex: 'status', key: 'status', width: 130, sorter: true, sortOrder: order('status'), render: (_: unknown, r: RecordRow) => <PickTag list="marketing_consent_status" value={shownStatus(r)} /> },
      { title: 'Permitted use', dataIndex: 'scope', key: 'scope', render: (v: unknown) => <ChannelTags channels={v} /> },
      { title: 'Signed date', dataIndex: 'signed_on', key: 'signed_on', width: 130, sorter: true, sortOrder: order('signed_on'), render: (v: unknown) => formatDate(v) || <span className="ss-empty">—</span> },
      { title: 'Expiration date', dataIndex: 'expires_on', key: 'expires_on', width: 200, sorter: true, sortOrder: order('expires_on'), render: (v: unknown, r: RecordRow) => <span className="wf-mkt-tags"><span>{formatDate(v) || '—'}</span>{r.status === 'signed' && dateState(v).tone !== 'ok' ? <ExpiryTag date={v} /> : null}</span> },
      { title: 'Authorization reference', dataIndex: 'authorization_document', key: 'authorization_document', width: 200, render: (v: unknown) => (v ? String(v) : <Tag color="orange" variant="filled">Not on file</Tag>) },
      { title: '', key: 'actions', width: 56, fixed: 'right' as const, render: (_: unknown, r: RecordRow) => actions(r) },
    ];
  const statuses = picklist('marketing_consent_status')?.options ?? [];
  const kinds = picklist('marketing_consent_kind')?.options ?? [];
  const reset = () => setPage(1);
  return (
    <MarketingFrame title="Consents" actions={access.createConsent && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add consent</Button>}>
      <div className="wf-mkt-filter-row">
        <FilterFold active={[q, status, kind, expiry].filter(Boolean).length}>
          <Input.Search className="wf-mkt-search" allowClear placeholder="Search consents" aria-label="Search consents" onSearch={(v) => { setQ(v.trim()); reset(); }} />
          <Select allowClear className="wf-mkt-select" placeholder="Status" aria-label="Status" value={status} onChange={(v) => { setStatus(v); reset(); }} options={statuses.map((o) => ({ value: o.value, label: o.label }))} />
          <Select allowClear className="wf-mkt-select" placeholder="Type" aria-label="Type" value={kind} onChange={(v) => { setKind(v); reset(); }} options={kinds.map((o) => ({ value: o.value, label: o.label }))} />
          <Select allowClear className="wf-mkt-select" placeholder="Expiration" aria-label="Expiration" value={expiry} onChange={(v) => { setExpiry(v); reset(); }} options={[{ value: 'expired', label: 'Expired' }, { value: 'soon', label: 'Expires within 30 days' }]} />
        </FilterFold>
      </div>
      <Loaded query={query} rows={6}>
        {(data) => (
          <DataTable<RecordRow> opens={{ run: (r) => setEditing(r), when: (r) => access.editConsent && r.status !== 'revoked' }} className="wf-mkt-table" size="middle" rowKey="id" dataSource={data.records} columns={columns} showHeader={!phone} scroll={phone ? undefined : { x: 960 }}
            onChange={(p, _f, s) => { const one = Array.isArray(s) ? s[0] : s; if (one?.order && one.field) setSort({ field: String(one.field), dir: one.order === 'ascend' ? 'asc' : 'desc' }); else setSort({ field: 'expires_on', dir: 'asc' }); setPage(p.current ?? 1); }}
            pagination={{ current: page, pageSize: PAGE_SIZE, total: data.total, showSizeChanger: false, hideOnSinglePage: true, showTotal: (t) => count(t, 'consent') }}
            locale={{ emptyText: <NothingHere text={q || status || kind || expiry ? 'No consents' : 'No consents'} /> }} />
        )}
      </Loaded>
      <FieldsModal object="marketing_consent" fields={CONSENT_FIELDS} open={adding || Boolean(editing)} onClose={() => { setAdding(false); setEditing(null); }} record={editing} title={editing ? `Edit ${String(editing.number ?? 'consent')}` : 'Add consent'}
        intro={<Typography.Text>Enter the request number only. Never enter a person’s name.</Typography.Text>} wide={['notes', 'authorization_document']} onSaved={refresh}
        check={(v) => (v.kind === 'client_story' && !String(v.request_reference ?? '').trim() ? 'Request number is required.' : null)} />
      <ActionDialog request={request} onClose={() => setRequest(null)} />
    </MarketingFrame>
  );
}
