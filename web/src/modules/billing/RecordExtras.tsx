// What billing adds to other record pages: a Billing tab on a member, the charge status on a note,
// units and charges on an authorization, and contracts and rates on a payer.
import { RecordsCard } from './RecordsCard';
import { CheckCircleFilled, DollarOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Skeleton, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { billingPost, useAll, useBilling, useBillingRefresh, useReport } from './data';
import { AuthFlags, UnitsBar, type AuthUseReport, type AuthUseRow } from './ReportMoney';
import { Stats } from './reportShared';
import { codeText, count, DeadlineTag, errorText, fixFor, label, levelMeta, LoadError, Money, NotConfirmedTag, NothingHere, paths, PickTag, usePickLabel } from './shared';
import type { Charge, Claim, Finding } from './types';
import { DataTable } from '../../platform/DataTable';

const NoRole = ({ what }: { what: string }) => <Alert type="info" showIcon title={`Your role can’t see ${what}`} description="Ask an administrator for access." />;
const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));

/** Each thing scrub found, with a link to where it is fixed. Never shows a rate or an amount. */
function FindingList({ charge }: { charge: Charge }) {
  const findings = (charge.check_results?.findings ?? []).filter((f) => !f.overridden);
  if (!findings.length) return charge.hold_detail ? <span>{charge.hold_detail}</span> : null;
  return (
    <ul className="bl-ext-findings">
      {findings.map((finding: Finding) => {
        const fix = fixFor(finding, charge);
        const level = levelMeta(finding.level);
        return (
          <li key={finding.code}>
            <Tag color={level.color} variant="filled">{level.label}</Tag>
            <span>{finding.message}</span>
            {finding.owner && <span className="bl-hint"> Owner: {finding.owner}</span>}
            {fix && <> <Link to={fix.to}>{fix.label}</Link></>}
          </li>
        );
      })}
    </ul>
  );
}

// ----- Member: Billing tab -----
interface MemberBalance { balance: number; owed: number; unapplied: number; not_billable: number }
interface LedgerLine { id: string; kind: 'charge' | 'entry'; date: string; number: string | null; chargeNumber: string | null; claimId: string | null; type: string; description: string; amount: number; change: number; balance: number; by: string | null }
interface MemberLedger { balance: number; accountBalance: number; lines: LedgerLine[] }

export function MemberBillingTab({ member }: { member: RecordRow }) {
  const { can, meta } = useMeta();
  const memberBilling = Boolean((meta.agency.settings as { billing?: { memberBilling?: { on?: boolean } } } | null)?.billing?.memberBilling?.on);
  const pick = usePickLabel();
  const seeCharges = can('service_line.view');
  const seeClaims = can('claim.view');
  const showMoney = can('rate.view');
  const mine = [{ field: 'member_id', op: 'eq' as const, value: member.id }];
  const coverage = useRecords('coverage', { filters: mine, sort: [{ field: 'rank', dir: 'asc' }], pageSize: 20 }, can('coverage.view'));
  const charges = useRecords('service_line', { filters: mine, sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 100 }, seeCharges);
  const claims = useRecords('claim', { filters: mine, sort: [{ field: 'service_from', dir: 'desc' }], pageSize: 100 }, seeClaims);
  const balance = useBilling<MemberBalance>(['member-balance', member.id], `/members/${member.id}/balance`, { enabled: seeCharges && showMoney });
  const seeLedger = showMoney && can('billing_transaction.view');
  const ledger = useBilling<MemberLedger>(['member-ledger', member.id], `/members/${member.id}/ledger`, { enabled: seeLedger });

  if (!seeCharges && !seeClaims) return <NoRole what="billing" />;
  const chargeRows = (charges.data?.records ?? []) as Charge[];
  const claimRows = (claims.data?.records ?? []) as Claim[];
  const sum = (rows: Claim[], key: 'total_charge' | 'total_paid' | 'balance') => rows.reduce((s, r) => s + Number(r[key] ?? 0), 0);
  const open = claimRows.filter((c) => !['voided', 'superseded'].includes(c.status));
  const held = chargeRows.filter((c) => c.status === 'held').length;
  const ready = chargeRows.filter((c) => c.status === 'ready').length;

  return (
    <div className="bl-stack bl-ext">
      <Stats items={[
        ...(seeCharges ? [{ label: 'Charges', value: charges.data?.total ?? '…', hint: `${ready} ready to bill · ${held} on hold` }] : []),
        ...(seeClaims ? [{ label: 'Claims', value: claims.data?.total ?? '…' }] : []),
        ...(seeClaims && showMoney ? [
          { label: 'Billed', value: <Money value={sum(open, 'total_charge')} /> }, { label: 'Paid', value: <Money value={sum(claimRows, 'total_paid')} />, hint: 'Includes replaced claims, net of reversals' },
          { label: 'Payer balance', value: <Money value={sum(open, 'balance')} strong /> },
        ] : []),
        ...(balance.data ? [{ label: 'Member balance', value: <Money value={balance.data.balance} />, hint: balance.data.not_billable ? <><Money value={balance.data.not_billable} /> cannot be billed to the member</> : balance.data.unapplied ? <><Money value={balance.data.unapplied} /> unapplied credit</> : undefined }] : []),
      ]} />
      {memberBilling && (
        <>
          <Link to={`/billing/member-accounts?tab=accounts&member=${member.id}`}>Member account</Link>
          <RecordsCard object="member_statement" title="Statements" addText="" empty="No statements" readOnly filters={mine} columns={['number', 'statement_date', 'balance', 'status', 'sent_at']} />
          <RecordsCard object="member_receipt" title="Receipts" addText="" empty="No receipts" readOnly filters={mine} columns={['number', 'received_on', 'amount', 'method', 'status']} />
          <RecordsCard object="payment_plan" title="Payment plans" addText="" empty="No payment plans" readOnly filters={mine} columns={['number', 'total', 'paid', 'installment', 'frequency', 'next_due', 'status']} />
        </>
      )}
      <RecordsCard object="monthly_service_setup" title="CHI/PIN initiations" addText="Add initiation" empty="No CHI/PIN initiations" filters={mine} defaults={{ member_id: member.id }} columns={['number', 'family', 'practitioner_id', 'initiating_visit_on', 'consent_on', 'consent_form', 'end_date']} />
      <RecordsCard object="abn_notice" title="Advance Beneficiary Notices (ABN)" addText="Add ABN" empty="No ABNs" filters={mine} defaults={{ member_id: member.id }} columns={['number', 'service_code', 'service_description', 'option_chosen', 'given_on', 'signed_on', 'valid_until']} />

      {can('coverage.view') && (
        <section>
          <div className="bl-row-spread bl-ext-head">
            <Typography.Title level={5} className="bl-section-title">Coverage</Typography.Title>
            <Link to={`/eligibility?member=${member.id}`}>Check eligibility</Link>
          </div>
          {coverage.error ? <LoadError error={coverage.error} onRetry={() => void coverage.refetch()} /> : (
            <DataTable<RecordRow> opens={{ to: (r) => paths.record('coverage', r.id) }}
              size="small" rowKey="id" loading={coverage.isLoading} dataSource={coverage.data?.records ?? []} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No coverage on file" /> }}
              columns={[
                { title: 'Payer', render: (_, r) => (r.payer_id ? <Link to={paths.record('payer', text(r.payer_id))}>{label(r, 'payer_id')}</Link> : '—') },
                { title: 'Priority', render: (_, r) => (Number(r.rank) === 1 ? 'Primary' : Number(r.rank) === 2 ? 'Secondary' : r.rank ? `Rank ${text(r.rank)}` : 'None') },
                { title: 'Member ID', render: (_, r) => <span className="bl-code">{text(r.member_number_text) || 'Missing'}</span> },
                { title: 'Coverage dates', render: (_, r) => `${formatDate(r.effective_date) || '—'} – ${formatDate(r.end_date) || 'No end date'}` },
                { title: 'Last verified', render: (_, r) => (r.last_verified_on ? <>{formatDate(r.last_verified_on)} <Tag color={/^active/i.test(text(r.last_verified_result)) ? 'green' : 'red'} variant="filled">{text(r.last_verified_result)}</Tag></> : <Tag color="orange" variant="filled">Not verified</Tag>) },
              ]}
            />
          )}
        </section>
      )}

      {seeCharges && (
        <section>
          <div className="bl-row-spread bl-ext-head">
            <Typography.Title level={5} className="bl-section-title">Charges</Typography.Title>
            <Link to={`${paths.charges}?member=${member.id}`}>Open charges</Link>
          </div>
          {charges.error ? <LoadError error={charges.error} onRetry={() => void charges.refetch()} /> : (
            <DataTable<Charge> opens={{ to: (r) => `${paths.charges}?charge=${r.id}` }}
              size="small" rowKey="id" loading={charges.isLoading} dataSource={chargeRows} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No charges" /> }}
              columns={[
                { title: 'Charge', render: (_, r) => <Link to={`${paths.charges}?charge=${r.id}`} className="ss-row-link">{r.number}</Link> },
                { title: 'Date of service', render: (_, r) => formatDate(r.service_date) },
                { title: 'Code', render: (_, r) => <span className="bl-code">{codeText(r)}</span> },
                { title: 'Units', align: 'right', dataIndex: 'units' },
                { title: 'Status', render: (_, r) => <><PickTag list="line_status" value={r.status} />{r.status === 'held' && r.hold_reason && <div className="bl-hint">{pick('hold_reason', r.hold_reason)}</div>}</> },
                { title: 'Claim', render: (_, r) => (r.claim_id ? <Link to={paths.claim(r.claim_id)}>{label(r, 'claim_id', 'Open')}</Link> : <span className="ss-empty">—</span>) },
                ...(showMoney ? [
                  { title: 'Charge', align: 'right' as const, render: (_: unknown, r: Charge) => <Money value={r.charge} /> }, { title: 'Paid', align: 'right' as const, render: (_: unknown, r: Charge) => <Money value={r.paid} /> },
                  { title: 'Balance', align: 'right' as const, render: (_: unknown, r: Charge) => <Money value={r.balance} strong /> },
                ] : []),
              ]}
            />
          )}
        </section>
      )}

      {seeClaims && (
        <section>
          <div className="bl-row-spread bl-ext-head">
            <Typography.Title level={5} className="bl-section-title">Claims</Typography.Title>
            <Link to={`${paths.claims}?member=${member.id}`}>Open claims</Link>
          </div>
          {claims.error ? <LoadError error={claims.error} onRetry={() => void claims.refetch()} /> : (
            <DataTable<Claim> opens={{ to: (r) => paths.claim(r.id) }}
              size="small" rowKey="id" loading={claims.isLoading} dataSource={claimRows} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No claims" /> }}
              columns={[
                { title: 'Claim', render: (_, r) => <Link to={paths.claim(r.id)} className="ss-row-link">{r.number}</Link> },
                { title: 'Payer', render: (_, r) => label(r, 'payer_id') },
                { title: 'Dates of service', render: (_, r) => `${formatDate(r.service_from)}${r.service_to && r.service_to !== r.service_from ? ` – ${formatDate(r.service_to)}` : ''}` },
                { title: 'Status', render: (_, r) => <PickTag list="claim_status" value={r.status} /> },
                { title: 'Submitted', render: (_, r) => formatDate(r.submitted_at) || <span className="ss-empty">Not submitted</span> },
                ...(showMoney ? [
                  { title: 'Billed', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.total_charge} /> }, { title: 'Paid', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.total_paid} /> },
                  { title: 'Balance', align: 'right' as const, render: (_: unknown, r: Claim) => <Money value={r.balance} strong /> },
                ] : []),
              ]}
            />
          )}
        </section>
      )}

      {seeLedger && (
        <section>
          <div className="bl-row-spread bl-ext-head">
            <Typography.Title level={5} className="bl-section-title">Account ledger</Typography.Title>
            {ledger.data && <span className="bl-hint">Balance: <Money value={ledger.data.balance} strong /></span>}
          </div>
          {ledger.error ? <LoadError error={ledger.error} onRetry={() => void ledger.refetch()} /> : (
            <DataTable<LedgerLine> opens={null}
              size="small" rowKey="id" loading={ledger.isLoading} dataSource={ledger.data?.lines ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No ledger entries" /> }}
              columns={[
                { title: 'Date', render: (_, r) => formatDate(r.date) },
                { title: 'Entry', render: (_, r) => (r.kind === 'charge' ? <Link to={`${paths.charges}?charge=${r.id}`}>{r.number}</Link> : <span className="bl-stack-tight">{r.claimId ? <Link to={paths.claim(r.claimId)}>{r.number ?? 'Open'}</Link> : r.number}<span className="bl-hint">Charge {r.chargeNumber}</span></span>) },
                { title: 'Type', render: (_, r) => <span className="bl-stack-tight">{r.kind === 'charge' ? <span>Charge</span> : <PickTag list="billing_tx_type" value={r.type} />}{r.description && <span className="bl-hint bl-set-wrap">{r.description}</span>}{r.by && <span className="bl-hint">Posted by {r.by}</span>}</span> },
                { title: 'Amount', align: 'right', render: (_, r) => <Money value={r.amount} /> },
                { title: 'Balance', align: 'right', render: (_, r) => <Money value={r.balance} strong /> },
              ]}
            />
          )}
        </section>
      )}
    </div>
  );
}

// ----- Note: charge status -----
const CHARGE_WORDS: Record<string, { type: 'success' | 'info' | 'warning' | 'error'; title: string }> = {
  ready: { type: 'success', title: 'Ready to bill' }, encounter_only: { type: 'success', title: 'Ready to report' }, on_claim: { type: 'info', title: 'On claim' }, paid: { type: 'success', title: 'Paid' },
  held: { type: 'warning', title: 'On hold' }, denied: { type: 'error', title: 'Denied' }, non_billable: { type: 'info', title: 'Not billable' }, written_off: { type: 'info', title: 'Written off' },
};

export function NoteChargeBanner({ note }: { note: RecordRow }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const seeCharges = can('service_line.view');
  const charges = useRecords('service_line', { filters: [{ field: 'note_id', op: 'eq', value: note.id }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 5 }, seeCharges);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const signed = note.status === 'signed' || note.status === 'amended';
  if (!note.billable) return null;

  // People who do not work in billing see only that billing has the note; details stay with billing.
  if (!seeCharges) {
    if (!signed) return <Alert type="info" showIcon className="ss-gap-bottom" icon={<DollarOutlined />} title="Billable note" description="Billing receives it when it is signed." />;
    return note.service_line_id ? <Alert type="success" showIcon className="ss-gap-bottom" icon={<CheckCircleFilled />} title="Sent to billing" description="You get a task if a fix is needed." /> : null;
  }
  if (charges.isLoading) return <Skeleton active paragraph={{ rows: 1 }} title={false} className="ss-gap-bottom" />;
  if (charges.error) return <div className="ss-gap-bottom"><LoadError error={charges.error} onRetry={() => void charges.refetch()} title="Could not load charge" /></div>;

  const rows = (charges.data?.records ?? []) as Charge[];
  const create = async () => {
    setBusy(true); setRefused(null);
    try {
      const result = await billingPost<{ created: boolean; reason?: string; line?: { number: string } }>(`/charges/from-note/${note.id}`);
      if (result.created) message.success(`Charge ${result.line?.number ?? ''} created`); else setRefused(result.reason ?? 'No charge created');
      refresh();
    } catch (e) { setRefused(errorText(e)); }
    finally { setBusy(false); }
  };

  if (!rows.length) {
    if (!signed) return <Alert type="info" showIcon className="ss-gap-bottom" icon={<DollarOutlined />} title="Billable note" description="A charge is created when the note is signed." />;
    return (
      <Alert
        type="warning" showIcon className="ss-gap-bottom" title="No charge for this signed note" description={refused ?? 'Create the charge to bill this service.'}
        action={can('service_line.create') ? <Button size="small" type="primary" loading={busy} onClick={() => void create()}>Create charge</Button> : undefined}
      />
    );
  }
  return (
    <>
      {rows.map((charge) => {
        const words = CHARGE_WORDS[charge.status] ?? { type: 'info' as const, title: charge.status };
        return (
          <Alert
            key={charge.id} type={words.type} showIcon className="ss-gap-bottom"
            title={<span>Charge {charge.number} <span className="bl-code">{codeText(charge)}</span>: {words.title}</span>}
            description={(
              <div className="bl-stack-tight">
                {charge.status === 'held' || charge.check_status === 'warn' ? <FindingList charge={charge} /> : null}
                {charge.status === 'non_billable' && charge.non_billable_reason && <span>Reason: {charge.non_billable_reason}</span>}
                <span className="bl-hint">{count(Number(charge.units), 'unit')}{charge.unit_rule_used ? ` · ${charge.unit_rule_used}` : ''}</span>
              </div>
            )}
            action={<span className="bl-row"><Link to={`${paths.charges}?charge=${charge.id}`}>Open charge</Link>{charge.claim_id && <Link to={paths.claim(charge.claim_id)}>Open claim</Link>}</span>}
          />
        );
      })}
    </>
  );
}

// ----- Authorization: units and linked charges -----
export function AuthorizationUseTab({ authorization }: { authorization: RecordRow }) {
  const { can } = useMeta();
  const seeCharges = can('service_line.view');
  const canReport = can('reports.view') && can('claim.view');
  const use = useReport<AuthUseReport>('authorization-utilization', '', canReport);
  const charges = useRecords('service_line', { filters: [{ field: 'authorization_id', op: 'eq', value: authorization.id }], sort: [{ field: 'service_date', dir: 'desc' }], pageSize: 100 }, seeCharges);
  const chargeRows = (charges.data?.records ?? []) as Charge[];
  const fromReport = use.data?.rows.find((r) => r.id === authorization.id);
  const authorized = authorization.units_authorized === null || authorization.units_authorized === undefined ? null : Number(authorization.units_authorized);
  const used = Number(authorization.units_used ?? 0);
  const row: Pick<AuthUseRow, 'units_authorized' | 'units_used' | 'units_held' | 'units_remaining' | 'number'> = fromReport ?? {
    number: text(authorization.number), units_authorized: authorized, units_used: used, units_remaining: authorized === null ? null : authorized - used,
    units_held: chargeRows.filter((c) => c.status === 'held').reduce((s, c) => s + Number(c.units ?? 0), 0),
  };
  const left = row.units_remaining;
  const percent = authorized ? Math.round((row.units_used / authorized) * 100) : null;
  const warnAt = use.data?.warnPercent ?? 80;

  return (
    <div className="bl-stack bl-ext">
      <Card size="small" title="Units">
        <div className="bl-stack-tight">
          <UnitsBar row={row} />
          <div className="bl-row">
            {fromReport ? <AuthFlags flags={fromReport.flags} /> : percent !== null && (percent >= 100 ? <Tag color="red" variant="filled">Units exhausted</Tag> : percent >= warnAt ? <Tag color="orange" variant="filled">Units low</Tag> : <Tag color="green" variant="filled">On track</Tag>)}
            {authorization.end_date ? <span className="bl-row">Ends <DeadlineTag date={text(authorization.end_date)} warnDays={use.data?.warnDays ?? 30} /></span> : <Tag variant="filled">No end date</Tag>}
          </div>
          {left !== null && left <= 0 && <Alert type="error" showIcon title="No units remaining" description="New charges are held until more units are approved." />}
          {left !== null && left > 0 && percent !== null && percent >= warnAt && <Alert type="warning" showIcon title={`${left} ${left === 1 ? 'unit' : 'units'} remaining`} />}
          {row.units_held > 0 && <Typography.Text type="secondary">Held units: {row.units_held}</Typography.Text>}
        </div>
      </Card>
      <section>
        <div className="bl-row-spread bl-ext-head">
          <Typography.Title level={5} className="bl-section-title">Charges</Typography.Title>
        </div>
        {!seeCharges ? <NoRole what="charges" /> : charges.error ? <LoadError error={charges.error} onRetry={() => void charges.refetch()} /> : (
          <DataTable<Charge> opens={{ to: (r) => `${paths.charges}?charge=${r.id}` }}
            size="small" rowKey="id" loading={charges.isLoading} dataSource={chargeRows} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No charges" /> }}
            columns={[
              { title: 'Charge', render: (_, r) => <Link to={`${paths.charges}?charge=${r.id}`} className="ss-row-link">{r.number}</Link> },
              { title: 'Date of service', render: (_, r) => formatDate(r.service_date) },
              { title: 'Code', render: (_, r) => <span className="bl-code">{codeText(r)}</span> },
              { title: 'Units', align: 'right', dataIndex: 'units' },
              { title: 'Counted', render: (_, r) => (r.auth_counted ? 'Yes' : 'No') },
              { title: 'Status', render: (_, r) => <PickTag list="line_status" value={r.status} /> },
              { title: 'Claim', render: (_, r) => (r.claim_id ? <Link to={paths.claim(r.claim_id)}>{label(r, 'claim_id', 'Open')}</Link> : <span className="ss-empty">—</span>) },
            ]}
            summary={() => (chargeRows.length ? (
              <DataTable.Summary.Row>
                <DataTable.Summary.Cell index={0} colSpan={3}><Typography.Text strong>Total</Typography.Text></DataTable.Summary.Cell>
                <DataTable.Summary.Cell index={3} align="right"><Typography.Text strong>{chargeRows.reduce((s, c) => s + Number(c.units ?? 0), 0)}</Typography.Text></DataTable.Summary.Cell>
                <DataTable.Summary.Cell index={4} colSpan={3} />
              </DataTable.Summary.Row>
            ) : null)}
          />
        )}
      </section>
    </div>
  );
}

// ----- Payer: contracts and rates -----
export function PayerContractsTab({ payer }: { payer: RecordRow }) {
  const { can } = useMeta();
  const pick = usePickLabel();
  const seeContracts = can('payer_contract.view');
  const seeRates = can('rate.view');
  const contracts = useRecords('payer_contract', { filters: [{ field: 'payer_id', op: 'eq', value: payer.id }], sort: [{ field: 'effective_from', dir: 'desc' }], pageSize: 50 }, seeContracts);
  const ids = (contracts.data?.records ?? []).map((c) => c.id);
  const rates = useAll('rate', { filters: [{ field: 'contract_id', op: 'in', value: ids }], sort: [{ field: 'service_code', dir: 'asc' }] }, seeRates && ids.length > 0);
  const day = agencyToday();

  if (!seeContracts) return <NoRole what="payer contracts" />;
  if (contracts.isLoading) return <Skeleton active paragraph={{ rows: 5 }} />;
  if (contracts.error) return <LoadError error={contracts.error} onRetry={() => void contracts.refetch()} />;
  const list = contracts.data?.records ?? [];
  if (!list.length) {
    return (
      <NothingHere text="No payer contracts">
        {can('payer_contract.create') && <Link to={`${paths.setup}?tab=contracts`}><Button type="primary">Add contract</Button></Link>}
      </NothingHere>
    );
  }
  return (
    <div className="bl-stack bl-ext">
      {list.map((contract) => {
        const mine = (rates.data ?? []).filter((r) => r.contract_id === contract.id);
        const current = mine.filter((r) => text(r.effective_from).slice(0, 10) <= day && (!r.effective_to || text(r.effective_to).slice(0, 10) >= day));
        const filing = contract.filing_rule === 'months_after_service_month' && contract.filing_months
          ? `End of month ${text(contract.filing_months)} after month of service`
          : contract.timely_filing_days ? `${count(Number(contract.timely_filing_days), 'day')} after date of service` : null;
        return (
          <Card
            key={contract.id} size="small"
            title={<span className="bl-row">{text(contract.name)} <PickTag list="active_status" value={contract.status ?? 'active'} />{!contract.terms_confirmed && <NotConfirmedTag />}</span>}
            extra={<Link to={`${paths.setup}?tab=contracts&contract=${contract.id}`}>{can('payer_contract.edit') ? 'Edit in Billing setup' : 'Open in Billing setup'}</Link>}
          >
            <dl className="bl-kv bl-ext-terms">
              <dt>Program</dt><dd>{label(contract, 'program_id', 'All programs')}</dd>
              <dt>Effective</dt><dd>{formatDate(contract.effective_from)} – {formatDate(contract.effective_to) || 'No end date'}</dd>
              <dt>Unit rule</dt><dd>{pick('unit_rule', contract.unit_rule) || 'None'} {!contract.terms_confirmed && contract.unit_rule ? <NotConfirmedTag what="This unit rule" /> : null}</dd>
              <dt>Timely filing limit</dt><dd>{filing ?? <Tag variant="filled">None</Tag>} {!contract.terms_confirmed && filing ? <NotConfirmedTag what="This filing deadline" /> : null}</dd>
              <dt>Authorization</dt><dd>{contract.auth_required ? 'Required' : 'Not required'}</dd>
              <dt>Claim grouping</dt><dd>{pick('claim_grouping', contract.claim_grouping) || 'One claim per member per month'}</dd>
            </dl>
            <Typography.Title level={5} className="bl-rep-subtitle">Current rates</Typography.Title>
            {!seeRates ? <NoRole what="rates" /> : rates.error ? <LoadError error={rates.error} onRetry={() => void rates.refetch()} /> : (
              <DataTable<RecordRow> opens={null}
                size="small" rowKey="id" loading={rates.isLoading} dataSource={current} pagination={false} scroll={{ x: 'max-content' }}
                locale={{ emptyText: <NothingHere text={mine.length ? 'No current rates' : 'No rates'} /> }}
                columns={[
                  { title: 'Code', render: (_, r) => <span className="bl-code">{codeText({ service_code: r.service_code, modifier_1: r.modifier_1, modifier_2: r.modifier_2, modifier_3: r.modifier_3, modifier_4: r.modifier_4 })}</span> },
                  { title: 'Service', render: (_, r) => text(r.description) },
                  { title: 'Staff classification', render: (_, r) => pick('staff_classification', r.staff_classification) || 'Any' },
                  { title: 'Payment basis', render: (_, r) => pick('payment_basis', r.payment_basis) },
                  { title: 'Rate', align: 'right', render: (_, r) => (Number(r.amount) > 0 ? <><Money value={r.amount} strong />{!contract.terms_confirmed && <> <NotConfirmedTag what="This rate" /></>}</> : <Tag color="orange" variant="filled">No rate</Tag>) },
                  { title: 'Effective from', render: (_, r) => formatDate(r.effective_from) },
                ]}
              />
            )}
            {seeRates && mine.length > current.length && <Typography.Text type="secondary">{count(mine.length - current.length, 'more rate')} in Billing setup</Typography.Text>}
          </Card>
        );
      })}
    </div>
  );
}
