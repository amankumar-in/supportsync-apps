// Billing providers: the legal entity, NPI and addresses written on claims.
import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Tag, Typography } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { RecordForm } from '../../platform/RecordForm';
import { LoadError, NothingHere, usePhone } from './shared';
import { maskTaxId, periodOf, PERIOD_LABEL } from './setupData';
import { Link } from 'react-router';
import { DataTable, useRowOpens, type RowOpens } from '../../platform/DataTable';

const text = (value: unknown) => (value === null || value === undefined || value === '' ? '' : String(value));
const address = (r: RecordRow, prefix = '') => [r[`${prefix}street`], r[`${prefix}unit`], r[`${prefix}city`], [r[`${prefix}state`], r[`${prefix}zip`]].filter(Boolean).join(' ')].filter(Boolean).map(String).join(', ');
/** What a claim needs from the billing provider and does not have yet. */
function missing(r: RecordRow): string[] {
  const out: string[] = [];
  if (!r.tax_id) out.push('Tax ID');
  if (!r.taxonomy) out.push('Taxonomy');
  if (!r.street || !r.city || !r.state || !r.zip) out.push('Address');
  else if (String(r.zip).replace(/\D/g, '').length < 9) out.push('9-digit ZIP');
  if (!r.phone) out.push('Phone');
  return out;
}

export function SetupProviders({ readOnly }: { readOnly: boolean }) {
  const opens: RowOpens<RecordRow> = { run: (r) => setEditing(r), to: (r) => `/o/billing_provider/${r.id}`, when: () => canEdit };
  const rowOpens = useRowOpens<RecordRow>();
  const card = (r: RecordRow, base: string) => { const o = rowOpens(r, opens); return { ...o, className: [base, o.className].filter(Boolean).join(' ') }; };
  const { can } = useMeta();
  const phone = usePhone();
  const query = useRecords('billing_provider', { pageSize: 100, sort: [{ field: 'legal_name', dir: 'asc' }] });
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const canAdd = can('billing_provider.create') && !readOnly;
  const canEdit = can('billing_provider.edit') && !readOnly;
  const rows = query.data?.records ?? [];
  const taxId = (r: RecordRow) => (r._masked?.includes('tax_id') ? text(r.tax_id) : maskTaxId(r.tax_id)) || <Typography.Text type="warning">None</Typography.Text>;
  const tags = (r: RecordRow) => {
    const period = periodOf(r as { effective_from?: string | null; effective_to?: string | null });
    const gaps = missing(r);
    return (
      <span className="bl-row">
        {r.is_default ? <Tag color="blue" variant="filled">Default</Tag> : null}
        {period !== 'current' && <Tag variant="filled">{PERIOD_LABEL[period]}</Tag>}
        {gaps.length > 0 && <Tag color="orange" variant="filled">Missing: {gaps.join(', ')}</Tag>}
      </span>
    );
  };

  return (
    <div className="bl-stack">
      <div className="bl-row-spread">
        <span className="bl-grow" />
        {canAdd && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add billing provider</Button>}
      </div>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load billing providers" /> : null}
      {!query.error && !query.isLoading && rows.length === 0 && (
        <NothingHere text="No billing providers">{canAdd && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add billing provider</Button>}</NothingHere>
      )}
      {!query.error && rows.length > 0 && !rows.some((r) => r.is_default) && <Alert type="warning" showIcon title="No default billing provider" description="Mark one provider as the default." />}
      {!query.error && (query.isLoading || rows.length > 0) && (phone ? (
        <div className="bl-card-list">
          {rows.map((r) => (
            <div key={r.id} {...card(r, 'bl-card-item')}>
              <div className="bl-card-item-head"><Link to={`/o/billing_provider/${r.id}`} className="ss-row-link">{text(r.legal_name)}</Link>{tags(r)}</div>
              <dl className="bl-kv">
                {r.display_name ? <><dt>Display name</dt><dd>{text(r.display_name)}</dd></> : null}
                <dt>NPI</dt><dd className="bl-mono">{text(r.npi)}</dd>
                <dt>Tax ID</dt><dd className="bl-mono">{taxId(r)}</dd>
                <dt>Taxonomy</dt><dd className="bl-mono">{text(r.taxonomy) || '—'}</dd>
                <dt>Address</dt><dd>{address(r) || '—'}</dd>
              </dl>
            </div>
          ))}
        </div>
      ) : (
        <DataTable<RecordRow> opens={opens}
          className="bl-table" size="middle" rowKey="id" loading={query.isLoading} dataSource={rows} pagination={false} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Legal name', render: (_, r) => <div><Link to={`/o/billing_provider/${r.id}`} className="ss-row-link">{text(r.legal_name)}</Link>{r.display_name ? <div className="bl-hint">Display name: {text(r.display_name)}</div> : null}</div> },
            { title: 'NPI', render: (_, r) => <span className="bl-mono">{text(r.npi)}</span> },
            { title: 'Tax ID', render: (_, r) => <span className="bl-mono">{taxId(r)}</span> },
            { title: 'Taxonomy', render: (_, r) => <span className="bl-mono">{text(r.taxonomy) || '—'}</span> },
            { title: 'Service address', render: (_, r) => address(r) || '—' },
            { title: 'Pay-to address', render: (_, r) => address(r, 'pay_to_') || <span className="bl-muted">Same as service</span> },
            { title: 'Effective', render: (_, r) => `${formatDate(r.effective_from) || '—'} – ${formatDate(r.effective_to) || 'No end date'}` },
            { title: 'Status', render: (_, r) => tags(r) },
            ...(canEdit ? [{ title: '', key: 'edit', fixed: 'right' as const, render: (_: unknown, r: RecordRow) => <Button type="text" icon={<EditOutlined />} aria-label={`Edit ${text(r.legal_name)}`} onClick={() => setEditing(r)}>Edit</Button> }] : []),
          ]}
        />
      ))}
      <Typography.Text type="secondary" className="bl-hint">Tax ID is shown in full only while editing.</Typography.Text>
      <RecordForm object="billing_provider" open={adding} onClose={() => setAdding(false)} />
      <RecordForm object="billing_provider" open={Boolean(editing)} record={editing} onClose={() => setEditing(null)} />
    </div>
  );
}
