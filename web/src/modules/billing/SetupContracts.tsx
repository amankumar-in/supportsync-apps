// Payer contracts: the list, and one contract on a page of its own with its rates, its terms and the payer's rules.
// Precedent: the fee schedule and contract pages of the leading practice billing products, where terms and rates stand together with their dates.
import { useRecordOffers } from '../../platform/RecordOffers';
import { MoreActions } from '../../ui/Page';
import { Button, Skeleton, Tabs } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import { DataTable } from '../../platform/DataTable';
import { RecordForm } from '../../platform/RecordForm';
import { Head, Nothing, Notice, Page, Status } from '../../ui/Page';
import { RecordFiles } from '../documents/files/RecordFiles';
import { count, label, LoadError, paths, usePickLabel } from './shared';
import { filingSentence, type Contract } from './setupData';
import { SetupContractTerms } from './SetupContractTerms';
import { SetupRates } from './SetupRates';
import { PayerRules } from './SetupRules';
import { datesOf, None, PeriodStatus, SetupPage } from './setupShared';

const Confirmed = ({ c }: { c: Contract }) => (c.terms_confirmed ? <Status tone="good">Confirmed</Status> : <Status tone="warn">Not confirmed</Status>);
const Standing = ({ c }: { c: Contract }) => <>{c.status === 'inactive' ? <Status tone="none">Inactive</Status> : <PeriodStatus of={c} />}</>;

/** Changes of this contract or its rates that a second person has not decided: until then the lists below show what is in effect. */
function Waiting({ contract }: { contract: string }) {
  const q = useRecords('billing_change', { filters: [{ field: 'status', op: 'eq', value: 'pending' }], pageSize: 200 });
  const mine = (q.data?.records ?? []).filter((c) => c.record_id === contract || [c.after, c.before].some((v) => (v as { contract_id?: string } | null)?.contract_id === contract)); if (!mine.length) return null;
  return <Notice of={[{ tone: 'info', title: `${count(mine.length, 'change')} ${mine.length === 1 ? 'waits' : 'wait'} for approval`, why: 'Not used on charges yet.', action: <Link className="ant-btn ant-btn-default ant-btn-sm" to={mine.length === 1 ? paths.setupAt('changes', mine[0]!.id) : paths.setupAt('changes')}>Show changes</Link> }]} />;
}

export function ContractPage({ id }: { id: string }) {
  const offers = useRecordOffers('payer_contract', id);
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const query = useRecord('payer_contract', id); const back = { to: paths.setupAt('contracts'), label: 'Payer contracts' };
  if (query.isLoading) return <Page><Head title="Payer contract" back={back} /><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  if (query.error || !query.data) return <Page><Head title="Payer contract" back={back} />{query.error instanceof ApiError && query.error.status === 404 ? <Nothing title="This contract no longer exists" /> : <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this contract" />}</Page>;
  const c = query.data as Contract; const tabs = [...(can('rate.view') ? [{ key: 'rates', label: 'Rates' }] : []), { key: 'terms', label: 'Terms' }, ...(can('payer_coding_rule.view') ? [{ key: 'rules', label: 'Payer rules' }] : []), ...(can('document.view') ? [{ key: 'documents', label: 'Documents' }] : [])];
  const tab = tabs.some((t) => t.key === params.get('tab')) ? params.get('tab')! : tabs[0]!.key;
  return (
    <SetupPage title={c.name} tab="Payer contract" back={back} status={<><Confirmed c={c} /><Standing c={c} /></>} actions={offers.menu ? <MoreActions items={[]} folded={offers.menu} /> : undefined} about={`${label(c, 'payer_id', 'No payer')}, ${label(c, 'program_id', 'all programs')}. ${datesOf(c)}.`}>
      {offers.banner}
      <Tabs className="ss-view-tabs" activeKey={tab} onChange={(k) => setParams(k === tabs[0]!.key ? {} : { tab: k }, { replace: true })} items={tabs} />
      {can('billing_change.view') && tab !== 'documents' && <Waiting contract={c.id} />}
      {tab === 'rates' ? <SetupRates contract={c} /> : tab === 'rules' ? <PayerRules payerId={c.payer_id} payerName={label(c, 'payer_id')} contractId={c.id} /> : tab === 'documents' ? <RecordFiles object="payer_contract" id={c.id} label={c.name} emptyText="No documents" /> : <SetupContractTerms contract={c} canEdit={can('payer_contract.edit')} />}
    </SetupPage>
  );
}

export function SetupContracts() {
  const { can } = useMeta(); const pick = usePickLabel(); const navigate = useNavigate(); const [adding, setAdding] = useState(false); const canAdd = can('payer_contract.create');
  const query = useRecords('payer_contract', { pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] }); const rows = (query.data?.records ?? []) as Contract[];
  return (
    <SetupPage title="Payer contracts and rates" actions={canAdd && <Button type="primary" onClick={() => setAdding(true)}>Add contract</Button>}>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load payer contracts" /> : (
        <DataTable<Contract> opens={{ to: (c) => paths.setupAt('contracts', c.id) }} rowKey="id" loading={query.isLoading} dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Payer', 'Program', 'In effect', 'Terms']}
          locale={{ emptyText: <Nothing title="No payer contracts">{canAdd ? 'Charges need a contract with rates before they can be claimed.' : undefined}</Nothing> }}
          columns={[
            { title: 'Contract', key: 'n', render: (_, c) => <span className="bl-needs"><b>{c.name}</b>{c.contract_reference && <span className="bl-under">{c.contract_reference}</span>}</span> },
            { title: 'Payer', key: 'p', render: (_, c) => label(c, 'payer_id') },
            { title: 'Program', key: 'g', render: (_, c) => label(c, 'program_id', 'All programs') },
            { title: 'In effect', key: 'd', render: (_, c) => <span className="bl-nowrap">{datesOf(c)}</span> },
            { title: 'Units', key: 'u', render: (_, c) => <span className="bl-needs">{pick('unit_rule', c.unit_rule) || <None>Not set</None>}</span> },
            { title: 'Claims due', key: 'f', render: (_, c) => <span className="bl-needs">{filingSentence({ ...c, reduction_tiers: null })}</span> },
            { title: 'Terms', key: 't', render: (_, c) => <span className="bl-row"><Confirmed c={c} /><Standing c={c} />{c.terms_confirmed && c.confirmed_on ? <span className="bl-under">{formatDate(c.confirmed_on)}</span> : null}</span> },
          ]} />
      )}
      <RecordForm object="payer_contract" open={adding} onClose={() => setAdding(false)} onSaved={(saved) => navigate(paths.setupAt('contracts', saved.id))} title="Add contract" />
    </SetupPage>
  );
}
