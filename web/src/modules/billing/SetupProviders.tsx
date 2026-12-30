// Billing providers: the legal entity, NPI and addresses written on claims. A claim uses the one in effect on the date of service (BILL-001, 003, 004).
import { Button } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { RecordForm } from '../../platform/RecordForm';
import { Icon } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { Nothing, Notice, Status } from '../../ui/Page';
import { LoadError, paths } from './shared';
import { maskTaxId } from './setupData';
import { datesOf, None, PeriodStatus, SetupPage } from './setupShared';

const text = (value: unknown) => (value === null || value === undefined || value === '' ? '' : String(value));
const address = (r: RecordRow, prefix = '') => [r[`${prefix}street`], r[`${prefix}unit`], r[`${prefix}city`], [r[`${prefix}state`], r[`${prefix}zip`]].filter(Boolean).join(' ')].filter(Boolean).map(String).join(', ');
/** What a claim needs from the billing provider and does not have yet. */
function missing(r: RecordRow): string[] {
  const out: string[] = [];
  if (!r.tax_id) out.push('tax ID');
  if (!r.taxonomy) out.push('taxonomy code');
  if (!r.street || !r.city || !r.state || !r.zip) out.push('address');
  else if (String(r.zip).replace(/\D/g, '').length < 9) out.push('9-digit ZIP code');
  if (!r.phone) out.push('phone');
  return out;
}

export function SetupProviders() {
  const { can } = useMeta(); const [form, setForm] = useState<RecordRow | 'new' | null>(null);
  // A list hides the tax ID. Opened alone, the record shows it to whoever may change it.
  const opened = useRecord('billing_provider', form && form !== 'new' ? form.id : undefined);
  const phone = useSize() === 'phone';
  const query = useRecords('billing_provider', { pageSize: 100, sort: [{ field: 'legal_name', dir: 'asc' }] });
  const canAdd = can('billing_provider.create'); const canEdit = can('billing_provider.edit'); const rows = query.data?.records ?? [];
  const taxId = (r: RecordRow) => (r._masked?.includes('tax_id') ? 'On file' : maskTaxId(r.tax_id));
  return (
    <SetupPage title="Billing providers" actions={canAdd && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setForm('new')}>Add billing provider</Button>}>
      <Notice of={[rows.length > 0 && !rows.some((r) => r.is_default) && { tone: 'warn', title: 'No provider is the default', why: 'A contract without its own billing provider uses the default. Open one and choose Default.' }]} />
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load billing providers" /> : (
        <DataTable<RecordRow> once opens={{ run: (r) => setForm(r), to: (r) => paths.record('billing_provider', r.id), when: () => canEdit }} rowKey="id" loading={query.isLoading} dataSource={rows} pagination={false} scroll={{ x: 'max-content' }} cards={['NPI', 'Tax ID', 'Address', 'In effect', 'Status']}
          locale={{ emptyText: <Nothing title="No billing providers">{canAdd ? 'Claims need the billing provider’s legal name, NPI, and address.' : undefined}</Nothing> }}
          columns={[
            { title: 'Legal name', key: 'n', render: (_, r) => <span className="bl-needs"><b>{text(r.legal_name)}</b>{r.display_name && r.display_name !== r.legal_name ? <span className="bl-under">Known as {text(r.display_name)}</span> : null}</span> },
            { title: 'NPI', key: 'npi', render: (_, r) => <span className="ss-keep">{phone && 'NPI '}{text(r.npi)}</span> },
            { title: 'Tax ID', key: 'tax', render: (_, r) => (taxId(r) ? <span className="ss-keep">{taxId(r)}</span> : <None />) },
            { title: 'Taxonomy code', key: 'tx', render: (_, r) => (r.taxonomy ? <span className="ss-keep">{text(r.taxonomy)}</span> : <None />) },
            { title: 'CLIA number', key: 'clia', render: (_, r) => (r.clia_number ? <span className="ss-keep">{text(r.clia_number)}</span> : <None />) },
            { title: 'Address', key: 'a', render: (_, r) => <span className="bl-needs">{address(r) || <None />}{address(r, 'pay_to_') && <span className="bl-under">Payments to {address(r, 'pay_to_')}</span>}</span> },
            { title: 'In effect', key: 'd', render: (_, r) => <span className="bl-nowrap">{datesOf(r)}</span> },
            { title: 'Status', key: 's', render: (_, r) => { const gaps = missing(r); return <span className="bl-row">{r.is_default ? <Status tone="info">Default</Status> : null}<PeriodStatus of={r} />{gaps.length > 0 && <Status tone="warn">Missing {gaps.join(', ')}</Status>}</span>; } },
          ]} />
      )}
      <RecordForm object="billing_provider" open={form === 'new' || Boolean(form && opened.data)} record={form === 'new' ? null : opened.data ?? null} onClose={() => setForm(null)} />
    </SetupPage>
  );
}
