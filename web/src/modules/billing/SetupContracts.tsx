// Payer contracts: the list, and one contract with its rates and its terms.
import { ArrowLeftOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Result, Skeleton, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import { RecordForm } from '../../platform/RecordForm';
import { count, label, LoadError, NotConfirmedTag, NothingHere, paths, PickTag, usePhone, usePickLabel } from './shared';
import { filingSentence, periodOf, PERIOD_LABEL, type Contract } from './setupData';
import { SetupContractTerms } from './SetupContractTerms';
import { SetupRates } from './SetupRates';
import { DataTable, useRowOpens, type RowOpens } from '../../platform/DataTable';

const filingShort = (c: Contract) => (c.filing_rule === 'months_after_service_month' && Number(c.filing_months) > 0 ? `End of month ${c.filing_months} after the service month` : Number(c.timely_filing_days) > 0 ? `${count(Number(c.timely_filing_days), 'day')} after service` : null);

function ContractDetail({ id, onBack, readOnly }: { id: string; onBack: () => void; readOnly: boolean }) {
  const { can } = useMeta();
  const pick = usePickLabel();
  const query = useRecord('payer_contract', id);
  const [tab, setTab] = useState('rates');
  const back = <Button type="link" icon={<ArrowLeftOutlined />} className="bl-set-back" onClick={onBack}>Payer contracts</Button>;
  if (query.isLoading) return <>{back}<Skeleton active paragraph={{ rows: 8 }} /></>;
  if (query.error || !query.data) {
    const status = query.error instanceof ApiError ? query.error.status : 0;
    return <>{back}{status === 404 ? <Result status="404" title="Contract not found" /> : <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this contract" />}</>;
  }
  const contract = query.data as Contract;
  const period = periodOf(contract);
  return (
    <div>
      {back}
      <div className="bl-set-contract-head">
        <div className="bl-grow">
          <Typography.Title level={4} className="bl-section-title">{contract.name}</Typography.Title>
          <Typography.Text type="secondary">{label(contract, 'payer_id', 'No payer')} · {label(contract, 'program_id', 'All programs')} · {formatDate(contract.effective_from)} – {formatDate(contract.effective_to) || 'No end date'}</Typography.Text>
        </div>
        <span className="bl-row">
          {period !== 'current' && <Tag variant="filled">{PERIOD_LABEL[period]}</Tag>}
          <PickTag list="active_status" value={contract.status ?? 'active'} />
          {contract.terms_confirmed ? <Tag color="green" variant="filled">Terms confirmed</Tag> : <NotConfirmedTag />}
        </span>
      </div>
      <dl className="bl-kv bl-set-summary">
        <dt>Unit rule</dt><dd>{pick('unit_rule', contract.unit_rule) || 'None'} {!contract.terms_confirmed && contract.unit_rule ? <NotConfirmedTag what="This unit rule" /> : null}</dd>
        <dt>Timely filing limit</dt><dd>{filingSentence(contract)} {!contract.terms_confirmed && filingShort(contract) ? <NotConfirmedTag what="These filing terms" /> : null}</dd>
        {contract.terms_confirmed && contract.confirmation_reference ? <><dt>Confirmed</dt><dd>{contract.confirmation_reference}</dd></> : null}
      </dl>
      <Tabs
        activeKey={tab} onChange={setTab} destroyOnHidden
        items={[
          ...(can('rate.view') ? [{ key: 'rates', label: 'Rates', children: <SetupRates contract={contract} readOnly={readOnly} /> }] : []),
          { key: 'terms', label: 'Terms', children: <SetupContractTerms contract={contract} canEdit={can('payer_contract.edit') && !readOnly} /> },
        ]}
      />
    </div>
  );
}

export function SetupContracts({ contractId, onOpen, readOnly }: { contractId: string | null; onOpen: (id: string | null) => void; readOnly: boolean }) {
  const opens: RowOpens<Contract> = { run: (c) => onOpen(c.id), to: (c) => `${paths.setup}?tab=contracts&contract=${c.id}` };
  const rowOpens = useRowOpens<Contract>();
  const card = (r: Contract, base: string) => { const o = rowOpens(r, opens); return { ...o, className: [base, o.className].filter(Boolean).join(' ') }; };
  const { can } = useMeta();
  const phone = usePhone();
  const pick = usePickLabel();
  const query = useRecords('payer_contract', { pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] }, !contractId);
  const [adding, setAdding] = useState(false);
  const canAdd = can('payer_contract.create') && !readOnly;
  if (contractId) return <ContractDetail key={contractId} id={contractId} onBack={() => onOpen(null)} readOnly={readOnly} />;

  const rows = (query.data?.records ?? []) as Contract[];
  const unconfirmed = rows.filter((c) => !c.terms_confirmed && (c.status ?? 'active') === 'active').length;
  const confirmedTag = (c: Contract) => (c.terms_confirmed ? <Tag color="green" variant="filled">Confirmed</Tag> : <NotConfirmedTag />);
  const open = (c: Contract) => <Button type="link" className="bl-set-link" onClick={() => onOpen(c.id)}>{c.name}</Button>;
  return (
    <div className="bl-stack">
      <div className="bl-row-spread">
        <span className="bl-grow" />
        {canAdd && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add contract</Button>}
      </div>
      {unconfirmed > 0 && <Alert type="warning" showIcon title={`${unconfirmed} active ${unconfirmed === 1 ? 'contract' : 'contracts'} with unconfirmed terms`} description="Charges and claims carry a warning until the terms are confirmed against the signed contract." />}
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load payer contracts" /> : !query.isLoading && !rows.length ? (
        <NothingHere text="No payer contracts">{canAdd && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add contract</Button>}</NothingHere>
      ) : phone ? (
        <div className="bl-card-list">
          {rows.map((c) => (
            <div key={c.id} {...card(c, 'bl-card-item')}>
              <div className="bl-card-item-head">{open(c)}{confirmedTag(c)}</div>
              <dl className="bl-kv">
                <dt>Payer</dt><dd>{label(c, 'payer_id')}</dd><dt>Program</dt><dd>{label(c, 'program_id', 'All programs')}</dd>
                <dt>Effective</dt><dd>{formatDate(c.effective_from)} – {formatDate(c.effective_to) || 'No end date'}</dd>
                <dt>Unit rule</dt><dd>{pick('unit_rule', c.unit_rule) || 'None'}</dd><dt>Timely filing limit</dt><dd>{filingShort(c) ?? 'None'}</dd>
              </dl>
            </div>
          ))}
        </div>
      ) : (
        <DataTable<Contract> opens={opens}
          className="bl-table" size="middle" rowKey="id" loading={query.isLoading} dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Contract', render: (_, c) => open(c) },
            { title: 'Payer', render: (_, c) => label(c, 'payer_id') },
            { title: 'Program', render: (_, c) => label(c, 'program_id', 'All programs') },
            { title: 'Effective', render: (_, c) => { const p = periodOf(c); return <span className="bl-row bl-nowrap">{formatDate(c.effective_from)} – {formatDate(c.effective_to) || 'No end date'}{p !== 'current' && <Tag variant="filled">{PERIOD_LABEL[p]}</Tag>}</span>; } },
            { title: 'Unit rule', render: (_, c) => <span className="bl-set-wrap">{pick('unit_rule', c.unit_rule) || <Typography.Text type="warning">None</Typography.Text>}</span> },
            { title: 'Timely filing limit', render: (_, c) => filingShort(c) ?? <Tag variant="filled">None</Tag> },
            { title: 'Terms', render: (_, c) => confirmedTag(c) },
            { title: 'Status', render: (_, c) => <PickTag list="active_status" value={c.status ?? 'active'} /> },
          ]}
        />
      )}
      <RecordForm object="payer_contract" open={adding} onClose={() => setAdding(false)} onSaved={(saved) => onOpen(saved.id)} title="Add payer contract" />
    </div>
  );
}
