// What billing adds to other record pages: a Billing tab on a member, the charge status on a note,
// units and charges on an authorization, and contracts and rates on a payer.
import { RecordsCard } from './RecordsCard';
import { CheckCircleFilled, DollarOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Skeleton, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { billingPost, useAll, useBilling, useBillingRefresh, useReport } from './data';
import { AuthFlags, UnitsBar, type AuthUseReport, type AuthUseRow } from './ReportMoney';
import { Stats } from './reportShared';
import { codeText, count, DeadlineTag, errorText, fixFor, label, levelMeta, LoadError, Money, NotConfirmedTag, NothingHere, paths, PickTag, usePickLabel } from './shared';
import type { Charge, Claim, Finding } from './types';

const NoRole = ({ what }: { what: string }) => <Alert type="info" showIcon title={`Your role cannot see ${what}`} description="Ask your agency administrator if you need access." />;
const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));

/** Each thing a check found, as a sentence, with a link to where it is fixed. Never shows a rate or an amount. */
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
            {finding.owner && <span className="bl-hint"> Usually fixed by: {finding.owner}.</span>}
            {fix && <> <Link to={fix.to}>{fix.label}</Link></>}
          </li>
        );
      })}
    </ul>
  );
}

// ----- Member: Billing tab -----
interface MemberBalance { balance: number; owed: number; paid: number; notice: string }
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
        ...(seeCharges ? [{ label: 'Charges', value: charges.data?.total ?? '…', hint: `${ready} ready to bill, ${held} on hold` }] : []),
        ...(seeClaims ? [{ label: 'Claims', value: claims.data?.total ?? '…' }] : []),
        ...(seeClaims && showMoney ? [
          { label: 'Billed to payers', value: <Money value={sum(open, 'total_charge')} /> }, { label: 'Paid by payers', value: <Money value={sum(claimRows, 'total_paid')} />, hint: 'Includes payments on claims later corrected, less what payers took back.' },
          { label: 'Still owed by payers', value: <Money value={sum(open, 'balance')} strong /> },
        ] : []),
        ...(balance.data ? [{ label: 'Owed by the member', value: <Money value={balance.data.balance} />, hint: balance.data.paid ? <>Member has paid <Money value={balance.data.paid} /></> : undefined }] : []),
      ]} />
      {balance.data?.notice && <Alert type="info" showIcon title={balance.data.notice} />}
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
            <Typography.Title level={5} className="bl-section-title">Coverage on file</Typography.Title>
            <Link to={`/eligibility?member=${member.id}`}>Check coverage</Link>
          </div>
          {coverage.error ? <LoadError error={coverage.error} onRetry={() => void coverage.refetch()} /> : (
            <Table<RecordRow>
              size="small" rowKey="id" loading={coverage.isLoading} dataSource={coverage.data?.records ?? []} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No coverage is saved. Charges for this member will wait on hold." /> }}
              columns={[
                { title: 'Payer', render: (_, r) => (r.payer_id ? <Link to={paths.record('payer', text(r.payer_id))}>{label(r, 'payer_id')}</Link> : '—') },
                { title: 'Billed', render: (_, r) => (Number(r.rank) === 1 ? 'First' : Number(r.rank) === 2 ? 'Second' : r.rank ? `Number ${text(r.rank)}` : 'Order not set') },
                { title: 'Member ID', render: (_, r) => <span className="bl-code">{text(r.member_number_text) || 'Missing'}</span> },
                { title: 'Dates', render: (_, r) => `${formatDate(r.effective_date) || 'Start not set'} to ${formatDate(r.end_date) || 'no end date'}` },
                { title: 'Last verified', render: (_, r) => (r.last_verified_on ? <>{formatDate(r.last_verified_on)} <Tag color={/^active/i.test(text(r.last_verified_result)) ? 'green' : 'red'} variant="filled">{text(r.last_verified_result)}</Tag></> : <Tag color="orange" variant="filled">Never verified</Tag>) },
              ]}
            />
          )}
        </section>
      )}

      {seeCharges && (
        <section>
          <div className="bl-row-spread bl-ext-head">
            <Typography.Title level={5} className="bl-section-title">Charges</Typography.Title>
            <Link to={`${paths.charges}?member=${member.id}`}>Open in the charge queue</Link>
          </div>
          {charges.error ? <LoadError error={charges.error} onRetry={() => void charges.refetch()} /> : (
            <Table<Charge>
              size="small" rowKey="id" loading={charges.isLoading} dataSource={chargeRows} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No charges yet. A charge is made when a billable note is signed." /> }}
              columns={[
                { title: 'Charge', render: (_, r) => <Link to={`${paths.charges}?charge=${r.id}`}>{r.number}</Link> },
                { title: 'Service date', render: (_, r) => formatDate(r.service_date) },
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
            <Link to={`${paths.claims}?member=${member.id}`}>Open in the claim list</Link>
          </div>
          {claims.error ? <LoadError error={claims.error} onRetry={() => void claims.refetch()} /> : (
            <Table<Claim>
              size="small" rowKey="id" loading={claims.isLoading} dataSource={claimRows} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No claims yet" /> }}
              columns={[
                { title: 'Claim', render: (_, r) => <Link to={paths.claim(r.id)}>{r.number}</Link> },
                { title: 'Payer', render: (_, r) => label(r, 'payer_id') },
                { title: 'Services', render: (_, r) => `${formatDate(r.service_from)}${r.service_to && r.service_to !== r.service_from ? ` to ${formatDate(r.service_to)}` : ''}` },
                { title: 'Status', render: (_, r) => <PickTag list="claim_status" value={r.status} /> },
                { title: 'Sent', render: (_, r) => formatDate(r.submitted_at) || <span className="ss-empty">Not sent</span> },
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
            {ledger.data && <span className="bl-hint">Still owed: <Money value={ledger.data.balance} strong /></span>}
          </div>
          {ledger.error ? <LoadError error={ledger.error} onRetry={() => void ledger.refetch()} /> : (
            <Table<LedgerLine>
              size="small" rowKey="id" loading={ledger.isLoading} dataSource={ledger.data?.lines ?? []} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="Nothing billed yet. Charges appear here once they go on a claim." /> }}
              columns={[
                { title: 'Date', render: (_, r) => formatDate(r.date) },
                { title: 'Entry', render: (_, r) => (r.kind === 'charge' ? <Link to={`${paths.charges}?charge=${r.id}`}>{r.number}</Link> : <span className="bl-stack-tight">{r.claimId ? <Link to={paths.claim(r.claimId)}>{r.number ?? 'Open'}</Link> : r.number}<span className="bl-hint">on {r.chargeNumber}</span></span>) },
                { title: 'What', render: (_, r) => <span className="bl-stack-tight">{r.kind === 'charge' ? <span>Charge</span> : <PickTag list="billing_tx_type" value={r.type} />}{r.description && <span className="bl-hint bl-set-wrap">{r.description}</span>}{r.by && <span className="bl-hint">Posted by {r.by}</span>}</span> },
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
  ready: { type: 'success', title: 'Ready to bill' }, encounter_only: { type: 'success', title: 'Ready to report (covered by the monthly rate)' }, on_claim: { type: 'info', title: 'On a claim' }, paid: { type: 'success', title: 'Paid' },
  held: { type: 'warning', title: 'Billing is on hold: something needs a fix' }, denied: { type: 'error', title: 'Denied by the payer. Billing is working on it.' }, non_billable: { type: 'info', title: 'Marked not billable' }, written_off: { type: 'info', title: 'Written off' },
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
    if (!signed) return <Alert type="info" showIcon className="ss-gap-bottom" icon={<DollarOutlined />} title="This note is marked billable" description="It goes to billing when it is signed." />;
    return note.service_line_id ? <Alert type="success" showIcon className="ss-gap-bottom" icon={<CheckCircleFilled />} title="Billing has this service" description="If something needs a fix before it can be billed, you get a task with what to do." /> : null;
  }
  if (charges.isLoading) return <Skeleton active paragraph={{ rows: 1 }} title={false} className="ss-gap-bottom" />;
  if (charges.error) return <div className="ss-gap-bottom"><LoadError error={charges.error} onRetry={() => void charges.refetch()} title="Could not load the charge for this note" /></div>;

  const rows = (charges.data?.records ?? []) as Charge[];
  const create = async () => {
    setBusy(true); setRefused(null);
    try {
      const result = await billingPost<{ created: boolean; reason?: string; line?: { number: string } }>(`/charges/from-note/${note.id}`);
      if (result.created) message.success(`Charge ${result.line?.number ?? ''} was made`); else setRefused(result.reason ?? 'No charge was made for this note.');
      refresh();
    } catch (e) { setRefused(errorText(e)); }
    finally { setBusy(false); }
  };

  if (!rows.length) {
    if (!signed) return <Alert type="info" showIcon className="ss-gap-bottom" icon={<DollarOutlined />} title="This note is marked billable" description="A charge is made when the note is signed. Nothing is billed from an unsigned note." />;
    return (
      <Alert
        type="warning" showIcon className="ss-gap-bottom" title="This signed note has no charge" description={refused ?? 'A charge is normally made when a billable note is signed. Make it now so the service can be billed.'}
        action={can('service_line.create') ? <Button size="small" type="primary" loading={busy} onClick={() => void create()}>Create the charge</Button> : undefined}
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
                <span className="bl-hint">{count(Number(charge.units), 'unit')}{charge.unit_rule_used ? `. ${charge.unit_rule_used}` : ''}</span>
              </div>
            )}
            action={<span className="bl-row"><Link to={`${paths.charges}?charge=${charge.id}`}>Open the charge</Link>{charge.claim_id && <Link to={paths.claim(charge.claim_id)}>Open the claim</Link>}</span>}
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
            {fromReport ? <AuthFlags flags={fromReport.flags} /> : percent !== null && (percent >= 100 ? <Tag color="red" variant="filled">Units used up</Tag> : percent >= warnAt ? <Tag color="orange" variant="filled">Units nearly used</Tag> : <Tag color="green" variant="filled">On track</Tag>)}
            {authorization.end_date ? <span className="bl-row">Ends <DeadlineTag date={text(authorization.end_date)} warnDays={use.data?.warnDays ?? 30} /></span> : <Tag variant="filled">No end date entered</Tag>}
          </div>
          {left !== null && left <= 0 && <Alert type="error" showIcon title="No units are left" description="New charges for this authorization wait on hold until the plan approves more units." />}
          {left !== null && left > 0 && percent !== null && percent >= warnAt && <Alert type="warning" showIcon title={`${left} ${left === 1 ? 'unit is' : 'units are'} left`} description="Ask the plan for a reauthorization before the units run out." />}
          {row.units_held > 0 && <Typography.Text type="secondary">{count(row.units_held, 'unit')} sit on charges that are on hold. They count against this authorization when the hold clears.</Typography.Text>}
        </div>
      </Card>
      <section>
        <div className="bl-row-spread bl-ext-head">
          <Typography.Title level={5} className="bl-section-title">Charges counted against this authorization</Typography.Title>
        </div>
        {!seeCharges ? <NoRole what="charges" /> : charges.error ? <LoadError error={charges.error} onRetry={() => void charges.refetch()} /> : (
          <Table<Charge>
            size="small" rowKey="id" loading={charges.isLoading} dataSource={chargeRows} pagination={{ pageSize: 10, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No charges use this authorization yet" /> }}
            columns={[
              { title: 'Charge', render: (_, r) => <Link to={`${paths.charges}?charge=${r.id}`}>{r.number}</Link> },
              { title: 'Service date', render: (_, r) => formatDate(r.service_date) },
              { title: 'Code', render: (_, r) => <span className="bl-code">{codeText(r)}</span> },
              { title: 'Units', align: 'right', dataIndex: 'units' },
              { title: 'Counted', render: (_, r) => (r.auth_counted ? 'Yes' : 'Not yet') },
              { title: 'Status', render: (_, r) => <PickTag list="line_status" value={r.status} /> },
              { title: 'Claim', render: (_, r) => (r.claim_id ? <Link to={paths.claim(r.claim_id)}>{label(r, 'claim_id', 'Open')}</Link> : <span className="ss-empty">—</span>) },
            ]}
            summary={() => (chargeRows.length ? (
              <Table.Summary.Row>
                <Table.Summary.Cell index={0} colSpan={3}><Typography.Text strong>Total on this page of results</Typography.Text></Table.Summary.Cell>
                <Table.Summary.Cell index={3} align="right"><Typography.Text strong>{chargeRows.reduce((s, c) => s + Number(c.units ?? 0), 0)}</Typography.Text></Table.Summary.Cell>
                <Table.Summary.Cell index={4} colSpan={3} />
              </Table.Summary.Row>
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
  const day = new Date().toLocaleDateString('en-CA');

  if (!seeContracts) return <NoRole what="payer contracts" />;
  if (contracts.isLoading) return <Skeleton active paragraph={{ rows: 5 }} />;
  if (contracts.error) return <LoadError error={contracts.error} onRetry={() => void contracts.refetch()} />;
  const list = contracts.data?.records ?? [];
  if (!list.length) {
    return (
      <NothingHere text="No contract is on file for this payer. Charges for it wait on hold until a contract and its rates are entered.">
        {can('payer_contract.create') && <Link to={`${paths.setup}?tab=contracts`}><Button type="primary">Add a contract in Billing setup</Button></Link>}
      </NothingHere>
    );
  }
  return (
    <div className="bl-stack bl-ext">
      {list.map((contract) => {
        const mine = (rates.data ?? []).filter((r) => r.contract_id === contract.id);
        const current = mine.filter((r) => text(r.effective_from).slice(0, 10) <= day && (!r.effective_to || text(r.effective_to).slice(0, 10) >= day));
        const filing = contract.filing_rule === 'months_after_service_month' && contract.filing_months
          ? `End of month ${text(contract.filing_months)} after the month of service`
          : contract.timely_filing_days ? `${text(contract.timely_filing_days)} days after the date of service` : null;
        return (
          <Card
            key={contract.id} size="small"
            title={<span className="bl-row">{text(contract.name)} <PickTag list="active_status" value={contract.status ?? 'active'} />{!contract.terms_confirmed && <NotConfirmedTag />}</span>}
            extra={<Link to={`${paths.setup}?tab=contracts&contract=${contract.id}`}>{can('payer_contract.edit') ? 'Change in Billing setup' : 'Open in Billing setup'}</Link>}
          >
            <dl className="bl-kv bl-ext-terms">
              <dt>Program</dt><dd>{label(contract, 'program_id', 'Every program')}</dd>
              <dt>In force</dt><dd>{formatDate(contract.effective_from)} to {formatDate(contract.effective_to) || 'no end date'}</dd>
              <dt>Units counted as</dt><dd>{pick('unit_rule', contract.unit_rule) || 'Not entered'} {!contract.terms_confirmed && contract.unit_rule ? <NotConfirmedTag what="This unit rule" /> : null}</dd>
              <dt>File claims by</dt><dd>{filing ?? <Tag variant="filled">Deadline not entered</Tag>} {!contract.terms_confirmed && filing ? <NotConfirmedTag what="This filing deadline" /> : null}</dd>
              <dt>Authorization</dt><dd>{contract.auth_required ? 'Required before billing' : 'Not required'}</dd>
              <dt>Claims grouped</dt><dd>{pick('claim_grouping', contract.claim_grouping) || 'One claim per member per month'}</dd>
            </dl>
            <Typography.Title level={5} className="bl-rep-subtitle">Rates in force today</Typography.Title>
            {!seeRates ? <NoRole what="rates" /> : rates.error ? <LoadError error={rates.error} onRetry={() => void rates.refetch()} /> : (
              <Table<RecordRow>
                size="small" rowKey="id" loading={rates.isLoading} dataSource={current} pagination={false} scroll={{ x: 'max-content' }}
                locale={{ emptyText: <NothingHere text={mine.length ? 'No rate is in force today. Earlier or later rates exist in Billing setup.' : 'No rates entered. Charges under this contract wait on hold.'} /> }}
                columns={[
                  { title: 'Code', render: (_, r) => <span className="bl-code">{codeText({ service_code: r.service_code, modifier_1: r.modifier_1, modifier_2: r.modifier_2, modifier_3: r.modifier_3, modifier_4: r.modifier_4 })}</span> },
                  { title: 'Service', render: (_, r) => text(r.description) },
                  { title: 'Staff', render: (_, r) => pick('staff_classification', r.staff_classification) || 'Any' },
                  { title: 'Paid', render: (_, r) => pick('payment_basis', r.payment_basis) },
                  { title: 'Rate', align: 'right', render: (_, r) => (Number(r.amount) > 0 ? <><Money value={r.amount} strong />{!contract.terms_confirmed && <> <NotConfirmedTag what="This rate" /></>}</> : <Tag color="orange" variant="filled">Rate not entered</Tag>) },
                  { title: 'From', render: (_, r) => formatDate(r.effective_from) },
                ]}
              />
            )}
            {seeRates && mine.length > current.length && <Typography.Text type="secondary">{count(mine.length - current.length, 'more rate')} with other dates in Billing setup.</Typography.Text>}
          </Card>
        );
      })}
    </div>
  );
}
