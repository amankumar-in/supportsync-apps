// Payer contracts: the list, and one contract with its rates and its terms.
import { ArrowLeftOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Result, Skeleton, Table, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import { RecordForm } from '../../platform/RecordForm';
import { label, LoadError, NotConfirmedTag, NothingHere, PickTag, usePhone, usePickLabel } from './shared';
import { filingSentence, periodOf, PERIOD_LABEL, type Contract } from './setupData';
import { SetupContractTerms } from './SetupContractTerms';
import { SetupRates } from './SetupRates';

const filingShort = (c: Contract) => (c.filing_rule === 'months_after_service_month' && Number(c.filing_months) > 0 ? `End of month ${c.filing_months} after the service month` : Number(c.timely_filing_days) > 0 ? `${c.timely_filing_days} days after service` : null);

function ContractDetail({ id, onBack, readOnly }: { id: string; onBack: () => void; readOnly: boolean }) {
  const { can } = useMeta();
  const pick = usePickLabel();
  const query = useRecord('payer_contract', id);
  const [tab, setTab] = useState('rates');
  const back = <Button type="link" icon={<ArrowLeftOutlined />} className="bl-set-back" onClick={onBack}>All payer contracts</Button>;
  if (query.isLoading) return <>{back}<Skeleton active paragraph={{ rows: 8 }} /></>;
  if (query.error || !query.data) {
    const status = query.error instanceof ApiError ? query.error.status : 0;
    return <>{back}{status === 404 ? <Result status="404" title="This contract was not found" subTitle="It may have been deleted, or the link may be wrong." /> : <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this contract" />}</>;
  }
  const contract = query.data as Contract;
  const period = periodOf(contract);
  return (
    <div>
      {back}
      <div className="bl-set-contract-head">
        <div className="bl-grow">
          <Typography.Title level={4} className="bl-section-title">{contract.name}</Typography.Title>
          <Typography.Text type="secondary">{label(contract, 'payer_id', 'No payer')} · {label(contract, 'program_id', 'Every program')} · {formatDate(contract.effective_from)} to {formatDate(contract.effective_to) || 'no end date'}</Typography.Text>
        </div>
        <span className="bl-row">
          {period !== 'current' && <Tag variant="filled">{PERIOD_LABEL[period]}</Tag>}
          <PickTag list="active_status" value={contract.status ?? 'active'} />
          {contract.terms_confirmed ? <Tag color="green" variant="filled">Terms confirmed</Tag> : <NotConfirmedTag />}
        </span>
      </div>
      <dl className="bl-kv bl-set-summary">
        <dt>Units</dt><dd>{pick('unit_rule', contract.unit_rule) || 'No unit rule chosen'} {!contract.terms_confirmed && contract.unit_rule ? <NotConfirmedTag what="This unit rule" /> : null}</dd>
        <dt>Filing</dt><dd>{filingSentence(contract)} {!contract.terms_confirmed && filingShort(contract) ? <NotConfirmedTag what="These filing terms" /> : null}</dd>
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
        <Typography.Text type="secondary" className="bl-grow">What each payer agreed to for a program: the rates, how units are counted and when claims are due. Nothing here is built in or copied from another payer; every value comes from the signed contract.</Typography.Text>
        {canAdd && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add a contract</Button>}
      </div>
      {unconfirmed > 0 && <Alert type="warning" showIcon title={`${unconfirmed} active ${unconfirmed === 1 ? 'contract has' : 'contracts have'} terms that are not confirmed`} description="Charges and claims under them carry a warning until someone checks the terms against the signed contract and switches on the confirmation." />}
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load payer contracts" /> : !query.isLoading && !rows.length ? (
        <NothingHere text="No payer contract yet. Charges are held as “Rate not set” until a contract and its rates are entered.">{canAdd && <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add a contract</Button>}</NothingHere>
      ) : phone ? (
        <div className="bl-card-list">
          {rows.map((c) => (
            <div className="bl-card-item" key={c.id}>
              <div className="bl-card-item-head">{open(c)}{confirmedTag(c)}</div>
              <dl className="bl-kv">
                <dt>Payer</dt><dd>{label(c, 'payer_id')}</dd><dt>Program</dt><dd>{label(c, 'program_id', 'Every program')}</dd>
                <dt>In force</dt><dd>{formatDate(c.effective_from)} to {formatDate(c.effective_to) || 'no end date'}</dd>
                <dt>Units</dt><dd>{pick('unit_rule', c.unit_rule) || 'Not chosen'}</dd><dt>Filing</dt><dd>{filingShort(c) ?? 'Deadline not entered'}</dd>
              </dl>
            </div>
          ))}
        </div>
      ) : (
        <Table<Contract>
          className="bl-table" size="middle" rowKey="id" loading={query.isLoading} dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
          onRow={(c) => ({ onDoubleClick: () => onOpen(c.id) })}
          columns={[
            { title: 'Contract', render: (_, c) => open(c) },
            { title: 'Payer', render: (_, c) => label(c, 'payer_id') },
            { title: 'Program', render: (_, c) => label(c, 'program_id', 'Every program') },
            { title: 'In force', render: (_, c) => { const p = periodOf(c); return <span className="bl-row bl-nowrap">{formatDate(c.effective_from)} to {formatDate(c.effective_to) || 'no end date'}{p !== 'current' && <Tag variant="filled">{PERIOD_LABEL[p]}</Tag>}</span>; } },
            { title: 'Units', render: (_, c) => <span className="bl-set-wrap">{pick('unit_rule', c.unit_rule) || <Typography.Text type="warning">Not chosen</Typography.Text>}</span> },
            { title: 'Claims are due', render: (_, c) => filingShort(c) ?? <Tag variant="filled">Deadline not entered</Tag> },
            { title: 'Terms', render: (_, c) => confirmedTag(c) },
            { title: 'Status', render: (_, c) => <PickTag list="active_status" value={c.status ?? 'active'} /> },
          ]}
        />
      )}
      <RecordForm object="payer_contract" open={adding} onClose={() => setAdding(false)} onSaved={(saved) => onOpen(saved.id)} title="New payer contract" />
    </div>
  );
}
