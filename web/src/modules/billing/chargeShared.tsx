// Charges: tags, check findings with their fixes, the charge drawer, correcting a charge and entering one by hand.
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { FavoriteStar, lineWords, TemplatePicker, useFavorites, type ChargeTemplate } from './chargeTemplates';
import { EditOutlined, ExportOutlined, FileAddOutlined, ReloadOutlined, StopOutlined, UndoOutlined, WarningOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Col, Descriptions, Divider, Drawer, Form, Input, InputNumber, Modal, Row, Select, Skeleton, Space, Tabs, Tag, Tooltip, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate, formatDateTime, formatMoney, formatTime, agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { listRecords, useRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { ActivityTimeline } from '../../platform/ActivityTimeline';
import { DateInput, LookupInput, PicklistInput, TimeInput, UserInput } from '../../platform/FieldInput';
import { ChargeFunding } from './ChargeFunding';
import { ChargeDrugButton, ChargeHoldButton } from './chargeExtras';
import { billingPatch, billingPost, useBillingRefresh } from './data';
import { RecordsCard } from './RecordsCard';
import { codeText, count, DeadlineTag, errorText, fixFor, label, levelMeta, LoadError, Money, OVERRIDABLE, paths, PickTag, ReasonModal, usePhone, usePickLabel, type ReasonRequest } from './shared';
import type { Charge, Finding } from './types';

// ----- Words -----
export const OPEN_STATUSES = ['ready', 'held', 'encounter_only'];
const VERDICTS: Record<string, { label: string; color: string; about: string }> = {
  accepted: { label: 'Passed', color: 'green', about: 'No errors or warnings' },
  warn: { label: 'Warnings', color: 'gold', about: 'Billable. Review warnings at claim approval.' },
  review: { label: 'Hold', color: 'orange', about: 'Held until the listed issues are fixed' },
  refused: { label: 'Blocked', color: 'red', about: 'Correct the charge or mark it not billable' },
};
export function VerdictTag({ verdict, plain }: { verdict: string | null | undefined; plain?: boolean }) {
  if (!verdict) return <Tag variant="filled">Not scrubbed</Tag>;
  const v = VERDICTS[verdict] ?? { label: verdict, color: 'default', about: '' };
  const tag = <Tag color={v.color} variant="filled">{v.label}</Tag>;
  // Shown below and after a pause, so it never sits over the buttons above it.
  return plain ? tag : <Tooltip title={v.about} placement="bottom" mouseEnterDelay={0.4}>{tag}</Tooltip>;
}
/** Diagnosis codes as written on screen, with their decimal point. */
export const diagnosesOf = (row: Pick<Charge, 'diagnosis_1' | 'diagnosis_2' | 'diagnosis_3' | 'diagnosis_4'>) => [row.diagnosis_1, row.diagnosis_2, row.diagnosis_3, row.diagnosis_4].filter(Boolean) as string[];
export const openFindings = (charge: Charge) => (charge.check_results?.findings ?? []).filter((f) => !f.overridden);

// ----- Findings -----
/** What scrub found on one charge, each with where to fix it and, for the few checks a person may override, an override button. */
export function ChargeFindings({ charge, onAccept, compact }: { charge: Charge; onAccept?: (finding: Finding) => void; compact?: boolean }) {
  const findings = charge.check_results?.findings ?? [];
  if (!findings.length) return <Typography.Text type="secondary">{charge.check_results ? 'Passed scrub' : charge.hold_detail ?? 'Not scrubbed'}</Typography.Text>;
  return (
    <ul className="bl-findings">
      {findings.map((finding) => {
        const fix = fixFor(finding, charge);
        const level = finding.overridden ? levelMeta('info') : levelMeta(finding.level);
        const canAccept = onAccept && !finding.overridden && !charge.claim_id && (finding.overridable || OVERRIDABLE.includes(finding.code));
        return (
          <li key={`${finding.code}-${finding.message}`} className="bl-finding">
            <Tag color={level.color} variant="filled">{level.label}</Tag>
            <span className="bl-finding-text">
              <span>{finding.message}</span>
              {!compact && finding.owner && <span className="bl-hint">Owner: {finding.owner}</span>}
            </span>
            <span className="bl-finding-actions">
              {fix && <Link to={fix.to}>{fix.label}</Link>}
              {canAccept && <Button size="small" onClick={() => onAccept(finding)}>Override</Button>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

// ----- Charge drawer -----
type DrawerTab = 'details' | 'checks' | 'related' | 'history';

/** Everything about one charge, with the actions a biller takes on it. Opened from any list with ?charge=<id>. */
export function ChargeDrawer({ chargeId, onClose, onBuild }: { chargeId: string | null; onClose: () => void; onBuild?: (ids: string[]) => void }) {
  const query = useRecord('service_line', chargeId ?? undefined);
  const charge = query.data as Charge | undefined;
  const phone = usePhone();
  return (
    <Drawer
      open={Boolean(chargeId)} onClose={onClose} size={phone ? 'default' : 'large'} destroyOnHidden rootClassName="bl-phone-drawer"
      title={charge ? <span className="bl-row">Charge {charge.number} <PickTag list="line_status" value={charge.status} /></span> : 'Charge'}
      extra={chargeId ? <Link to={paths.record('service_line', chargeId)} aria-label="Open full record"><Button icon={<ExportOutlined />}>{phone ? '' : 'Full record'}</Button></Link> : null}
    >
      {query.isLoading && <Skeleton active paragraph={{ rows: 10 }} />}
      {!query.isLoading && (query.error || !charge) && <LoadError error={query.error} onRetry={() => void query.refetch()} title="Could not load this charge" />}
      {charge && <ChargeDetail key={charge.id} charge={charge} onBuild={onBuild} onClose={onClose} />}
    </Drawer>
  );
}

function ChargeDetail({ charge, onBuild, onClose }: { charge: Charge; onBuild?: (ids: string[]) => void; onClose: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const navigate = useNavigate();
  const [tab, setTab] = useState<DrawerTab>('details');
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState<ReasonRequest | null>(null);
  const [correcting, setCorrecting] = useState(false);
  const [toMember, setToMember] = useState(false);
  const [copay, setCopay] = useState(false);
  const { meta } = useMeta();
  const memberBilling = Boolean((meta.agency.settings as { billing?: { memberBilling?: { on?: boolean } } } | null)?.billing?.memberBilling?.on);
  const open = OPEN_STATUSES.includes(charge.status) && !charge.claim_id;
  const canEdit = can('service_line.edit');
  const run = async (key: string, action: () => Promise<unknown>, done: string) => {
    setBusy(key);
    try { await action(); message.success(done); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(null); }
  };
  const accept = (finding: Finding) => setReason({
    title: 'Override check', okText: 'Override and rescrub',
    about: <>{finding.message} The override is saved in the charge history with your name.</>,
    onSubmit: async (why) => { await billingPost(`/charges/${charge.id}/override`, { code: finding.code, reason: why }); message.success('Override saved. Charge rescrubbed'); refresh(); },
  });
  const nonBillable = () => setReason(nonBillableRequest([charge.id], async () => { refresh(); }));
  const findings = openFindings(charge);
  const blocking = findings.filter((f) => f.level === 'hold' || f.level === 'refuse');

  return (
    <div className="bl-stack">
      <div className="bl-charge-head">
        <div className="bl-stack-tight">
          <Typography.Title level={4} className="bl-charge-code"><span className="bl-code">{codeText(charge) || 'No code'}</span> · {count(Number(charge.units ?? 0), 'unit')}</Typography.Title>
          <span>{formatDate(charge.service_date)}{charge.start_time ? `, ${formatTime(charge.start_time)}${charge.end_time ? `–${formatTime(charge.end_time)}` : ''}` : ''}{charge.minutes ? ` · ${count(Number(charge.minutes), 'minute')}` : ''}</span>
          <span><Link to={paths.record('member', charge.member_id)}>{label(charge, 'member_id', 'Member')}</Link> · {label(charge, 'payer_id', 'No payer')}</span>
        </div>
        <div className="bl-charge-amount">
          <Money value={charge.charge} strong />
          <span className="bl-hint">Expected <Money value={charge.expected} /></span>
        </div>
      </div>

      {charge.status === 'held' && (
        <Alert type="warning" showIcon icon={<WarningOutlined />} title={`On hold · ${blocking.length ? count(blocking.length, 'issue') : 'Scrub in progress'}`} description={<ChargeFindings charge={{ ...charge, check_results: { ...charge.check_results, findings: blocking } }} onAccept={canEdit && can('billing.submit') ? accept : undefined} compact />} />
      )}
      {charge.status === 'non_billable' && <Alert type="info" showIcon title="Not billable" description={charge.non_billable_reason ?? charge.void_reason ?? 'No reason recorded'} />}
      {charge.claim_id ? <Alert type="info" showIcon title={<>On claim <Link to={paths.claim(charge.claim_id)}>{label(charge, 'claim_id', 'Open claim')}</Link></>} /> : null}

      <Space wrap>
        {open && charge.status !== 'held' && can('claim.create') && onBuild && <Button type="primary" icon={<FileAddOutlined />} onClick={() => { onBuild([charge.id]); onClose(); }}>Create claim</Button>}
        {(open || charge.status === 'held') && canEdit && <Button icon={<ReloadOutlined />} loading={busy === 'recheck'} onClick={() => void run('recheck', () => billingPost(`/charges/${charge.id}/recheck`), 'Charge rechecked')}>Recheck</Button>}
        {canEdit && (open || (charge.claim_id && charge.status === 'on_claim')) && <Button icon={<EditOutlined />} onClick={() => setCorrecting(true)}>Correct</Button>}
        {open && canEdit && <Button icon={<StopOutlined />} onClick={nonBillable}>Not billable</Button>}
        <ChargeHoldButton charge={charge} show={open && canEdit} />
        <ChargeDrugButton charge={charge} show={open && canEdit} />
        {charge.status === 'non_billable' && !charge.voided_at && canEdit && <Button icon={<UndoOutlined />} loading={busy === 'restore'} onClick={() => void run('restore', () => billingPost(`/charges/${charge.id}/restore`), 'Charge restored')}>Mark billable</Button>}
        {charge.note_id && <Button onClick={() => navigate(paths.record('note', charge.note_id!))}>Open note</Button>}
        {memberBilling && open && canEdit && !charge.self_pay && <Button onClick={() => setToMember(true)}>Bill member</Button>}
        {memberBilling && canEdit && !charge.self_pay && charge.status !== 'non_billable' && <Button onClick={() => setCopay(true)}>{charge.copay_due ? 'Edit copay' : 'Record copay'}</Button>}
        {charge.self_pay && canEdit && !Number(charge.paid) && <Button onClick={() => setReason({ title: 'Stop billing member?', okText: 'Bill payer', about: 'Allowed only while the member has paid nothing on this charge.', onSubmit: async (why) => { await billingPost(`/charges/${charge.id}/self-pay/undo`, { reason: why }); message.success('Charge returned to payer billing'); refresh(); } })}>Bill payer</Button>}
      </Space>
      {charge.self_pay && <Alert type="info" showIcon title="Billed to member" description={<>No claim is created for this charge. See <Link to={`/billing/member-accounts?tab=accounts&member=${charge.member_id}`}>Member accounts</Link>.</>} />}
      {!charge.self_pay && Number(charge.copay_due) > 0 && <Alert type="info" showIcon title={`Copay recorded: ${formatMoney(charge.copay_due)}`} />}
      <BillMemberModal charge={toMember ? charge : null} onClose={() => setToMember(false)} />
      <CopayModal charge={copay ? charge : null} onClose={() => setCopay(false)} />

      <Tabs
        activeKey={tab} onChange={(k) => setTab(k as DrawerTab)}
        items={[
          { key: 'details', label: 'Details', children: <ChargeFacts charge={charge} /> },
          { key: 'checks', label: <span>Scrub <VerdictTag verdict={charge.check_status} plain /></span>, children: (
            <div className="bl-stack">
              <ChargeFindings charge={charge} onAccept={canEdit && can('billing.submit') ? accept : undefined} />
              {charge.check_results?.checked_at && <Typography.Text type="secondary">Last scrubbed {formatDateTime(charge.check_results.checked_at)}</Typography.Text>}
              <AcceptedChecks charge={charge} />
            </div>
          ) },
          { key: 'related', label: 'Related', children: (
            <div className="bl-stack">
              <RecordsCard object="remittance_line" title="Payments and adjustments" addText="" empty="No payments" readOnly filters={[{ field: 'service_line_id', op: 'eq', value: charge.id }]} columns={['remittance_id', 'paid', 'allowed', 'patient_responsibility', 'adjustment_summary', 'posted']} />
              <RecordsCard object="work_item" title="Denials and follow-up" addText="" empty="No follow-up items" readOnly filters={[{ field: 'service_line_id', op: 'eq', value: charge.id }]} columns={['number', 'type', 'status', 'amount', 'payer_reason_codes', 'follow_up_on']} />
              <RecordsCard object="billing_transaction" title="Ledger" addText="" empty="No ledger entries" readOnly filters={[{ field: 'service_line_id', op: 'eq', value: charge.id }]} columns={['number', 'posted_on', 'type', 'amount', 'reference', 'reason_text']} />
            </div>
          ) },
          { key: 'history', label: 'History', children: <ActivityTimeline object="service_line" id={charge.id} canAdd={canEdit} /> },
        ]}
      />
      <ReasonModal request={reason} onClose={() => setReason(null)} />
      <CorrectChargeModal charge={correcting ? charge : null} onClose={() => setCorrecting(false)} />
    </div>
  );
}

function AcceptedChecks({ charge }: { charge: Charge }) {
  const list = (charge as RecordRow).overrides as Array<{ code: string; by_name?: string; at?: string; reason?: string }> | null;
  if (!list?.length) return null;
  return (
    <div className="bl-stack-tight">
      <Typography.Text strong>Overrides</Typography.Text>
      {list.map((o) => <span key={`${o.code}-${o.at}`} className="bl-hint">{o.reason ?? o.code}{o.by_name ? ` · ${o.by_name}` : ''}{o.at ? ` · ${formatDateTime(o.at)}` : ''}</span>)}
    </div>
  );
}

function ChargeFacts({ charge }: { charge: Charge }) {
  const { can } = useMeta();
  const pickLabel = usePickLabel();
  const link = (object: string, field: keyof Charge, fallback = '—') => {
    const id = charge[field] as string | null;
    return id ? <Link to={paths.record(object, id)}>{label(charge, String(field), 'Open')}</Link> : <span className="ss-empty">{fallback}</span>;
  };
  const dx = diagnosesOf(charge);
  return (
    <div className="bl-stack">
      <Descriptions size="small" column={{ xs: 1, sm: 2 }} bordered title="Service and coding">
        <Descriptions.Item label="Date of service">{formatDate(charge.service_date)}</Descriptions.Item>
        <Descriptions.Item label="Procedure code and modifiers"><span className="bl-code">{codeText(charge) || '—'}</span></Descriptions.Item>
        <Descriptions.Item label="Units">{charge.units}{charge.unit_rule_used ? <span className="bl-hint"> ({charge.unit_rule_used})</span> : null}</Descriptions.Item>
        <Descriptions.Item label="Minutes">{charge.minutes ?? '—'}</Descriptions.Item>
        {charge.ndc && <Descriptions.Item label="Drug (NDC)"><span className="bl-code">{charge.ndc}</span> · {charge.ndc_quantity} {pickLabel('drug_unit', charge.ndc_unit)?.toLowerCase()}</Descriptions.Item>}
        <Descriptions.Item label="Diagnoses">{dx.length ? dx.map((d, i) => <Tag key={d} className="bl-code">{String.fromCharCode(65 + i)}. {d}</Tag>) : <Typography.Text type="warning">None</Typography.Text>}</Descriptions.Item>
        <Descriptions.Item label="Place of service"><PickTag list="place_of_service" value={charge.place_of_service} /></Descriptions.Item>
        <Descriptions.Item label="Service type">{[charge.telehealth ? 'Telehealth' : 'In person', charge.is_outreach ? 'Outreach attempt' : null, charge.encounter_only ? 'Reported only (case rate)' : null].filter(Boolean).join(' · ')}</Descriptions.Item>
        {charge.supervising_user_id && <Descriptions.Item label="Supervising provider">{label(charge, 'supervising_user_id')}</Descriptions.Item>}
        <Descriptions.Item label="Rendering provider">{label(charge, 'rendering_user_id')}{charge.staff_classification ? <span className="bl-hint"> · <PickTag list="staff_classification" value={charge.staff_classification} /></span> : null}</Descriptions.Item>
      </Descriptions>
      <Descriptions size="small" column={{ xs: 1, sm: 2 }} bordered title="Payer, authorization and source">
        <Descriptions.Item label="Member">{link('member', 'member_id')}</Descriptions.Item>
        <Descriptions.Item label="Episode">{link('episode', 'episode_id' as keyof Charge)}</Descriptions.Item>
        <Descriptions.Item label="Note">{link('note', 'note_id', 'Manual entry')}</Descriptions.Item>
        <Descriptions.Item label="Program">{link('program', 'program_id')}</Descriptions.Item>
        <Descriptions.Item label="Payer">{link('payer', 'payer_id')}</Descriptions.Item>
        <Descriptions.Item label="Paid for by"><ChargeFunding charge={charge} canEdit={can('service_line.edit')} /></Descriptions.Item>
        <Descriptions.Item label="Coverage">{link('coverage', 'coverage_id')}</Descriptions.Item>
        <Descriptions.Item label="Contract">{charge.contract_id ? <Link to={`${paths.setup}?tab=contracts&contract=${charge.contract_id}`}>{label(charge, 'contract_id', 'Open')}</Link> : <span className="ss-empty">—</span>}</Descriptions.Item>
        <Descriptions.Item label="Authorization">{link('authorization', 'authorization_id', 'None')}</Descriptions.Item>
        <Descriptions.Item label="Claim">{charge.claim_id ? <Link to={paths.claim(charge.claim_id)}>{label(charge, 'claim_id', 'Open')}</Link> : <span className="ss-empty">None</span>}</Descriptions.Item>
        <Descriptions.Item label="Filing deadline"><DeadlineTag date={charge.filing_deadline} /></Descriptions.Item>
      </Descriptions>
      <Descriptions size="small" column={{ xs: 1, sm: 3 }} bordered title="Amounts">
        <Descriptions.Item label="Charge"><span className="bl-stack-tight"><Money value={charge.charge} strong />{charge.charge_source ? <span className="bl-hint">From {pickLabel('charge_source', charge.charge_source)}</span> : null}</span></Descriptions.Item>
        <Descriptions.Item label="Expected"><span className="bl-stack-tight"><Money value={charge.expected} /><span className="bl-hint">Contract rate</span></span></Descriptions.Item>
        <Descriptions.Item label="Allowed"><Money value={charge.allowed} /></Descriptions.Item>
        <Descriptions.Item label="Paid"><Money value={charge.paid} /></Descriptions.Item>
        <Descriptions.Item label="Adjusted"><Money value={charge.adjusted} /></Descriptions.Item>
        <Descriptions.Item label="Member responsibility"><Money value={charge.patient_responsibility} /></Descriptions.Item>
        <Descriptions.Item label="Written off"><Money value={charge.written_off} /></Descriptions.Item>
        <Descriptions.Item label="Balance"><Money value={charge.balance} strong /></Descriptions.Item>
        <Descriptions.Item label="Result">{charge.result ?? '—'}</Descriptions.Item>
      </Descriptions>
    </div>
  );
}

// ----- Not billable (one or many) -----
export function nonBillableRequest(ids: string[], onDone: () => Promise<void> | void): ReasonRequest {
  return {
    title: ids.length === 1 ? 'Mark charge not billable' : `Mark ${ids.length} charges not billable`, okText: 'Mark not billable', danger: true, optionLabel: 'Reason',
    about: 'The service stays in the member’s record. The reason and your name are saved.',
    options: NON_BILLABLE.map((value) => ({ value, label: value })), label: 'Comments',
    onSubmit: async (note, option) => {
      const text = `${option ?? 'Other'}: ${note}`;
      const failures: string[] = [];
      for (const id of ids) { try { await billingPost(`/charges/${id}/non-billable`, { reason: text }); } catch (e) { failures.push(errorText(e)); } }
      await onDone();
      if (failures.length) throw new Error(`${count(ids.length - failures.length, 'charge')} updated · ${count(failures.length, 'charge')} failed: ${failures[0]}`);
    },
  };
}
/** Reasons offered when a charge is dropped. The agency's own list (Setup > Dropdown lists) replaces these when it has one. */
const NON_BILLABLE = ['Mass communication (not outreach)', 'Entered in error', 'Duplicate of another charge', 'Paid by a grant or county contract', 'Service not covered by the payer', 'Documentation does not support billing', 'Member not eligible on the date', 'Past timely filing limit', 'Other'];

// ----- Correct a charge -----
interface CorrectValues {
  service_date: string; service_code?: string | null; revenue_code?: string | null; non_covered?: number | null; modifier_1?: string | null; modifier_2?: string | null; modifier_3?: string | null; modifier_4?: string | null; units: number; minutes?: number | null; charge?: number | null;
  place_of_service?: string | null; diagnosis_1?: string | null; diagnosis_2?: string | null; diagnosis_3?: string | null; diagnosis_4?: string | null; supervising_user_id?: string | null; authorization_id?: string | null; reason: string;
}
/** A procedure code, unless the charge has a revenue code alone (institutional billing). */
const codeRule = (revenue: () => unknown) => ({ validator: async (_: unknown, v?: string | null) => { if (v ? !/^[A-Za-z0-9]\d{3}[A-Za-z0-9]$/.test(v) : !revenue()) throw new Error('Enter a 5-character code.'); } });
const revenueRule = { pattern: /^\d{4}$/, message: 'Enter 4 digits.' };
const MOD = /^[A-Za-z0-9]{2}$/;
const DX = /^[A-TV-Za-tv-z][0-9][0-9A-Za-z](\.?[0-9A-Za-z]{1,4})?$/;

/** Changes the coding of an unbilled charge or one on a draft claim. The old values and the reason are kept in the history. */
export function CorrectChargeModal({ charge, onClose }: { charge: Charge | null; onClose: () => void }) {
  const [form] = Form.useForm<CorrectValues>();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!charge) return;
    form.setFieldsValue({
      service_date: charge.service_date?.slice(0, 10), service_code: charge.service_code, revenue_code: charge.revenue_code ?? null, non_covered: charge.non_covered ?? null, modifier_1: charge.modifier_1, modifier_2: charge.modifier_2, modifier_3: charge.modifier_3, modifier_4: charge.modifier_4,
      units: Number(charge.units ?? 0), minutes: charge.minutes, charge: charge.charge, place_of_service: charge.place_of_service, diagnosis_1: charge.diagnosis_1, diagnosis_2: charge.diagnosis_2, diagnosis_3: charge.diagnosis_3, diagnosis_4: charge.diagnosis_4,
      authorization_id: charge.authorization_id, supervising_user_id: charge.supervising_user_id ?? null, reason: '',
    });
    setError(null);
  }, [charge, form]);
  const submit = async () => {
    if (!charge) return;
    const values = await form.validateFields();
    const patch: Record<string, unknown> = { reason: values.reason.trim() };
    const before = charge as unknown as Record<string, unknown>;
    for (const [key, value] of Object.entries(values)) {
      if (key === 'reason') continue;
      // Codes are upper-cased; a person's or record's id is sent exactly as it is.
      const next = typeof value === 'string' ? (value.trim() ? (key.endsWith('_id') ? value.trim() : value.trim().toUpperCase()) : null) : value ?? null;
      const was = before[key] ?? null;
      if (String(next ?? '') !== String(key === 'service_date' && was ? String(was).slice(0, 10) : was ?? '')) patch[key] = key === 'service_date' && typeof next === 'string' ? next.slice(0, 10) : next;
    }
    if (Object.keys(patch).length === 1) { setError('No changes to save.'); return; }
    setBusy(true); setError(null);
    try { await billingPatch(`/charges/${charge.id}/correct`, patch); message.success('Charge corrected'); refresh(); onClose(); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const modRule = { pattern: MOD, message: 'Enter 2 letters or numbers.' };
  const dxRule = { pattern: DX, message: 'Enter a valid ICD-10-CM code.' };
  return (
    <Modal open={Boolean(charge)} title={charge ? `Correct charge ${charge.number}` : ''} okText="Save correction" onOk={() => void submit()} okButtonProps={{ loading: busy }} onCancel={onClose} width={760} destroyOnHidden>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark="optional">
        <Row gutter={12}>
          <Col xs={24} sm={8}><Form.Item name="service_date" label="Date of service" rules={[{ required: true, message: 'Date of service is required.' }]}><DateInput /></Form.Item></Col>
          <Col xs={24} sm={8}><Form.Item name="service_code" label="Procedure code" dependencies={['revenue_code']} rules={[codeRule(() => form.getFieldValue('revenue_code'))]}><Input maxLength={5} className="bl-mono" /></Form.Item></Col>
          <Col xs={12} sm={4}><Form.Item name="units" label="Units" rules={[{ required: true, message: 'Units is required.' }]}><InputNumber min={0} max={999} className="ss-full" /></Form.Item></Col>
          <Col xs={12} sm={4}><Form.Item name="minutes" label="Minutes"><InputNumber min={0} max={1440} className="ss-full" /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          {(['modifier_1', 'modifier_2', 'modifier_3', 'modifier_4'] as const).map((key, i) => <Col xs={6} key={key}><Form.Item name={key} label={`Modifier ${i + 1}`} rules={[modRule]}><Input maxLength={2} className="bl-mono" /></Form.Item></Col>)}
        </Row>
        <Row gutter={12}>
          {(['diagnosis_1', 'diagnosis_2', 'diagnosis_3', 'diagnosis_4'] as const).map((key, i) => <Col xs={12} sm={6} key={key}><Form.Item name={key} label={`Diagnosis ${String.fromCharCode(65 + i)}`} rules={[dxRule]}><Input maxLength={8} className="bl-mono" placeholder={i === 0 ? 'Z59.01' : undefined} /></Form.Item></Col>)}
        </Row>
        <Row gutter={12}>
          <Col xs={24} sm={8}><Form.Item name="place_of_service" label="Place of service"><PicklistInput picklist="place_of_service" /></Form.Item></Col>
          <Col xs={24} sm={8}><Form.Item name="supervising_user_id" label="Supervising provider"><UserInput /></Form.Item></Col>
          <Col xs={24} sm={8}><Form.Item name="charge" label="Charge amount"><InputNumber min={0} step={0.01} prefix="$" className="ss-full" /></Form.Item></Col>
          <Col xs={12} sm={6}><Form.Item name="revenue_code" label="Revenue code" rules={[revenueRule]}><Input maxLength={4} className="bl-mono" /></Form.Item></Col>
          <Col xs={12} sm={6}><Form.Item name="non_covered" label="Non-covered"><InputNumber min={0} step={0.01} prefix="$" className="ss-full" /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item name="authorization_id" label="Authorization"><LookupInput object="authorization" initialLabel={charge ? label(charge, 'authorization_id', undefined) : undefined} filters={charge ? [{ field: 'member_id', op: 'eq', value: charge.member_id }] : undefined} placeholder="Search authorizations" /></Form.Item></Col>
        </Row>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 3, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={500} showCount /></Form.Item>
      </Form>
    </Modal>
  );
}

// ----- Enter a charge by hand -----
interface NewValues {
  member_id: string; service_date: string; service_code?: string | null; revenue_code?: string | null; modifiers: string[]; units?: number | null; minutes?: number | null; start_time?: string | null; end_time?: string | null;
  payer_id?: string | null; program_id?: string | null; episode_id?: string | null; place_of_service?: string | null; diagnoses: string[]; rendering_user_id?: string | null; charge?: number | null;
  telehealth?: boolean; is_outreach?: boolean; another?: boolean;
}
interface CodeRow extends RecordRow { code?: string; modifiers?: string | null; description?: string | null; service_code?: string; modifier_1?: string | null; modifier_2?: string | null }

/** Manual charge entry for services with no note (for example imported or late paper work). The checks run as soon as it is saved. */
export function NewChargeDrawer({ open, onClose, memberId, visit, onCreated }: { open: boolean; onClose: () => void; memberId?: string | null; /** The appointment the charge is for, with what it already says. */ visit?: { event_id: string; values: Record<string, unknown> }; onCreated?: (charge: Charge) => void }) {
  const [form] = Form.useForm<NewValues>();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const phone = usePhone();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [duplicates, setDuplicates] = useState<Charge[]>([]);
  const [template, setTemplate] = useState<ChargeTemplate | null>(null); const favorites = useFavorites(open); const many = template && template.lines.length > 1 ? template : null;
  const pickTemplate = (t: ChargeTemplate | null) => { setTemplate(t); const l = t?.lines[0]; if (t?.program_id) form.setFieldsValue({ program_id: t.program_id }); if (t && l && t.lines.length === 1) form.setFieldsValue({ service_code: l.service_code, modifiers: l.modifiers, units: l.units, ...(l.place_of_service ? { place_of_service: l.place_of_service } : {}), telehealth: l.telehealth }); };
  const [codeSearch, setCodeSearch] = useState('');
  const [codes, setCodes] = useState<CodeRow[]>([]);
  const memberValue = Form.useWatch('member_id', form);
  const dateValue = Form.useWatch('service_date', form);
  const codeValue = Form.useWatch('service_code', form);

  useEffect(() => { if (open) { form.resetFields(); form.setFieldsValue({ member_id: memberId ?? undefined, service_date: agencyToday(), modifiers: [], diagnoses: [], ...visit?.values } as Partial<NewValues>); setError(null); setDuplicates([]); setTemplate(null); }   // eslint-disable-next-line react-hooks/exhaustive-deps -- filled in once, when it opens
  }, [open, memberId, form]);

  // Code library search by code or description.
  useEffect(() => {
    if (!open) return;
    let live = true;
    const timer = setTimeout(() => {
      listRecords('service_code', { q: codeSearch || undefined, pageSize: 30, sort: [{ field: 'code', dir: 'asc' }] })
        .then((r) => { if (live) setCodes(r.records as CodeRow[]); }).catch(() => { if (live) setCodes([]); });
    }, 200);
    return () => { live = false; clearTimeout(timer); };
  }, [codeSearch, open]);

  // Warns when the same member already has this code on this date.
  useEffect(() => {
    if (!memberValue || !dateValue || !codeValue || codeValue.length !== 5) { setDuplicates([]); return; }
    let live = true;
    listRecords('service_line', { filters: [{ field: 'member_id', op: 'eq', value: memberValue }, { field: 'service_date', op: 'eq', value: dateValue }, { field: 'service_code', op: 'eq', value: codeValue.toUpperCase() }, { field: 'status', op: 'ne', value: 'non_billable' }], pageSize: 5 })
      .then((r) => { if (live) setDuplicates(r.records as Charge[]); }).catch(() => undefined);
    return () => { live = false; };
  }, [memberValue, dateValue, codeValue]);

  const codeOptions = useMemo(() => {
    const seen = new Set<string>();
    const starred = (favorites.data?.codes ?? []).filter((f) => f.kind === 'service'); const isOn = (code: string, mods: string) => starred.some((f) => f.code === code && f.modifiers === mods); const q = codeSearch.trim().toLowerCase();
    const first = starred.filter((f) => !q || `${f.code} ${f.modifiers} ${f.label ?? ''}`.toLowerCase().includes(q)).filter((f, i, all) => all.findIndex((x) => x.code === f.code && x.modifiers === f.modifiers) === i).map((f) => { const value = `${f.code}|${f.modifiers}`; seen.add(value); return { value, label: <span className="bl-code-option"><span><span className="bl-code">{[f.code, f.modifiers].filter(Boolean).join(' ')}</span> <span className="bl-hint">{f.label}</span></span><FavoriteStar kind="service" code={f.code} modifiers={f.modifiers} on /></span>, search: f.code }; });
    return [...first, ...codes.map((c) => {
      const code = String(c.code ?? c.service_code ?? '');
      const mods = String(c.modifiers ?? [c.modifier_1, c.modifier_2].filter(Boolean).join(' ')).trim();
      const value = `${code}|${mods}`;
      if (!code || seen.has(value)) return null;
      seen.add(value);
      return { value, label: <span className="bl-code-option"><span><span className="bl-code">{[code, mods].filter(Boolean).join(' ')}</span> <span className="bl-hint">{c.description ?? ''}</span></span><FavoriteStar kind="service" code={code} modifiers={mods} label={String(c.name ?? c.description ?? '')} on={isOn(code, mods)} /></span>, search: `${code} ${mods} ${c.description ?? ''}` };
    }).filter(Boolean) as Array<{ value: string; label: React.ReactNode; search: string }>];
  }, [codes, favorites.data, codeSearch]);

  const dxFavorites = (favorites.data?.codes ?? []).filter((f) => f.kind === 'diagnosis').map((f) => ({ value: f.code, label: [f.code, f.label].filter(Boolean).join(' ') }));
  const submit = async () => {
    const values = await form.validateFields();
    setBusy(true); setError(null);
    try {
      if (many) {
        const r = await act<{ charges: Array<{ number: string; status: string }> }>('add_template_charges', { template_id: many.id, member_id: values.member_id, service_date: values.service_date, diagnoses: values.diagnoses ?? [], rendering_user_id: values.rendering_user_id ?? null, minutes: values.minutes ?? null, payer_id: values.payer_id ?? null, program_id: values.program_id ?? null, episode_id: values.episode_id ?? null, place_of_service: values.place_of_service ?? null });
        const held = r.charges.filter((c) => c.status === 'held').length; message.success(`${r.charges.length} charges saved${held ? `, ${held} on hold` : ''}`); refresh(); if (values.another) setTemplate(null); else onClose(); return;
      }
      const body = {
        member_id: values.member_id, service_date: values.service_date, service_code: values.service_code?.toUpperCase() || null, revenue_code: values.revenue_code || null, modifiers: (values.modifiers ?? []).map((m) => m.toUpperCase()).filter(Boolean).slice(0, 4),
        ...(values.units !== null && values.units !== undefined ? { units: values.units } : {}), minutes: values.minutes ?? null, payer_id: values.payer_id ?? null, program_id: values.program_id ?? null, episode_id: values.episode_id ?? null,
        place_of_service: values.place_of_service ?? null, diagnoses: (values.diagnoses ?? []).map((d) => d.toUpperCase()).slice(0, 4), rendering_user_id: values.rendering_user_id ?? null,
        ...(values.charge !== null && values.charge !== undefined ? { charge: values.charge } : {}), telehealth: Boolean(values.telehealth), is_outreach: Boolean(values.is_outreach), start_time: values.start_time ?? null, end_time: values.end_time ?? null, ...(visit ? { calendar_event_id: visit.event_id } : {}),
      };
      const { charge } = await billingPost<{ charge: Charge }>('/charges', body);
      message.success(`Charge ${charge.number} saved · ${charge.status === 'held' ? 'On hold' : 'Ready to bill'}`);
      refresh();
      onCreated?.(charge);
      if (values.another) form.setFieldsValue({ service_code: undefined, revenue_code: undefined, modifiers: [], units: null, minutes: null, charge: null, start_time: null, end_time: null } as Partial<NewValues>);
      else onClose();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <Drawer
      open={open} onClose={onClose} size={phone ? "default" : 720} rootClassName="bl-phone-drawer" title="Add charge" destroyOnHidden
      footer={<div className="bl-row-spread"><Form form={form} component={false}><Form.Item name="another" valuePropName="checked" noStyle><Checkbox>Add another</Checkbox></Form.Item></Form><Space><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void submit()}>{many ? 'Save charges' : 'Save charge'}</Button></Space></div>}
    >
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      {duplicates.length > 0 && (
        <Alert type="warning" showIcon className="ss-gap-bottom" title="Possible duplicate charge"
          description={<span>{duplicates.map((d) => <Link key={d.id} to={`${paths.charges}?charge=${d.id}`} className="bl-gap-right">{d.number} ({codeText(d)})</Link>)} Saving another charge holds it as a possible duplicate.</span>} />
      )}
      <Form form={form} layout="vertical" requiredMark="optional">
        <Row gutter={12}>
          <Col xs={24} sm={16}><Form.Item name="member_id" label="Member" rules={[{ required: true, message: 'Member is required.' }]}><LookupInput object="member" placeholder="Member name or ID" /></Form.Item></Col>
          <Col xs={24} sm={8}><Form.Item name="service_date" label="Date of service" rules={[{ required: true, message: 'Date of service is required.' }]}><DateInput /></Form.Item></Col>
        </Row>
        <TemplatePicker value={template?.id ?? null} onPick={pickTemplate} />
        {many && <DataTable size="small" className="ss-gap-bottom" rowKey={(l) => lineWords(l)} dataSource={many.lines} opens={null} pagination={false} columns={[{ title: 'Code', render: (_, l) => <span className="bl-code">{lineWords(l)}</span> }, { title: 'Units', render: (_, l) => l.units ?? 'From minutes' }, { title: 'Place of service', dataIndex: 'place_of_service' }]} />}
        {!many && <Form.Item label="Procedure code and modifiers">
          <Select
            showSearch={{ filterOption: false, onSearch: setCodeSearch }} placeholder="Code or description" aria-label="Procedure code" options={codeOptions} notFoundContent="No matching codes. Add codes in Billing setup, under Service codes."
            onChange={(value: string) => { const [code, mods] = value.split('|'); form.setFieldsValue({ service_code: code, modifiers: (mods ?? '').split(/\s+/).filter(Boolean) }); }}
          />
        </Form.Item>}
        <Row gutter={12}>
          {!many && <Col xs={12} sm={6}><Form.Item name="service_code" label="Code" dependencies={['revenue_code']} rules={[codeRule(() => form.getFieldValue('revenue_code'))]}><Input maxLength={5} className="bl-mono" /></Form.Item></Col>}
          {!many && <Col xs={12} sm={10}><Form.Item name="modifiers" label="Modifiers" rules={[{ validator: async (_, v: string[] = []) => { if (v.length > 4) throw new Error('Enter up to 4 modifiers.'); if (v.some((m) => !MOD.test(m))) throw new Error('Enter 2 letters or numbers per modifier.'); } }]}><Select mode="tags" tokenSeparators={[' ', ',']} open={false} className="bl-mono" placeholder="U1 GQ" /></Form.Item></Col>}
          {!many && <Col xs={12} sm={4}><Form.Item name="units" label="Units"><InputNumber min={0} max={999} className="ss-full" /></Form.Item></Col>}
          <Col xs={12} sm={many ? 8 : 4}><Form.Item name="minutes" label="Minutes"><InputNumber min={0} max={1440} className="ss-full" /></Form.Item></Col>
        </Row>
        <Row gutter={12}>
          <Col xs={12} sm={6}><Form.Item name="start_time" label="Start time"><TimeInput /></Form.Item></Col>
          <Col xs={12} sm={6}><Form.Item name="end_time" label="End time"><TimeInput /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item name="diagnoses" label="Diagnoses" rules={[{ validator: async (_, v: string[] = []) => { if (v.length > 4) throw new Error('Enter up to 4 diagnoses.'); if (v.some((d) => !DX.test(d))) throw new Error('Enter valid ICD-10-CM codes.'); } }]}><Select mode="tags" tokenSeparators={[' ', ',']} {...(dxFavorites.length ? {} : { open: false })} className="bl-mono" placeholder="Z59.01 Z60.2" options={dxFavorites} /></Form.Item></Col>
        </Row>
        <Divider titlePlacement="start" plain>Provider and payer</Divider>
        <Row gutter={12}>
          <Col xs={24} sm={12}><Form.Item name="rendering_user_id" label="Rendering provider"><UserInput /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item name="place_of_service" label="Place of service"><PicklistInput picklist="place_of_service" /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item name="payer_id" label="Payer"><LookupInput object="payer" /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item name="program_id" label="Program"><LookupInput object="program" /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item name="episode_id" label="Episode"><LookupInput object="episode" filters={memberValue ? [{ field: 'member_id', op: 'eq', value: memberValue }] : undefined} placeholder="Search episodes" /></Form.Item></Col>
          {!many && <Col xs={12} sm={12}><Form.Item name="revenue_code" label="Revenue code" rules={[revenueRule]}><Input maxLength={4} className="bl-mono" /></Form.Item></Col>}
          {!many && <Col xs={12} sm={12}><Form.Item name="charge" label="Charge amount"><InputNumber min={0} step={0.01} prefix="$" className="ss-full" /></Form.Item></Col>}
        </Row>
        <Space wrap>
          <Form.Item name="telehealth" valuePropName="checked" noStyle><Checkbox>Telehealth</Checkbox></Form.Item>
          <Form.Item name="is_outreach" valuePropName="checked" noStyle><Checkbox>Outreach attempt</Checkbox></Form.Item>
        </Space>
      </Form>
    </Drawer>
  );
}

// ----- Billing the member (only where member billing is on, and never for Medi-Cal) -----
function BillMemberModal({ charge, onClose }: { charge: Charge | null; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const kind = Form.useWatch('financial_class', form) as string | undefined;
  const submit = async () => {
    if (!charge) return;
    const v = await form.validateFields().catch(() => null);
    if (!v) return;
    setBusy(true); setError(null);
    try { await billingPost(`/charges/${charge.id}/self-pay`, { financial_class: v.financial_class, amount: v.amount ?? null, reason: v.reason }); message.success('Billed to member'); refresh(); onClose(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(charge)} onCancel={onClose} destroyOnHidden title="Bill member" okText="Bill member" okButtonProps={{ loading: busy }} onOk={() => void submit()} afterOpenChange={(o) => { if (o && charge) { setError(null); form.setFieldsValue({ financial_class: 'self_pay', amount: charge.charge ?? undefined, reason: '' }); } }}>
      <Typography.Paragraph type="secondary">Medi-Cal members can’t be billed.</Typography.Paragraph>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark={false}>
        <Form.Item name="financial_class" label="Financial class" rules={[{ required: true }]}><Select options={[{ value: 'self_pay', label: 'Self-pay' }, { value: 'sliding_fee', label: 'Sliding fee' }]} /></Form.Item>
        <Form.Item name="amount" label={kind === 'sliding_fee' ? 'Sliding-fee amount' : 'Amount'} rules={[{ required: true, message: 'Amount is required.' }]}><InputNumber className="ss-full" prefix="$" min={0.01} precision={2} /></Form.Item>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, min: 3, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={300} placeholder="No coverage on date of service" /></Form.Item>
      </Form>
    </Modal>
  );
}

function CopayModal({ charge, onClose }: { charge: Charge | null; onClose: () => void }) {
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [amount, setAmount] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!charge) return;
    setBusy(true); setError(null);
    try { await billingPost(`/charges/${charge.id}/copay`, { amount: amount ?? 0 }); message.success(amount ? 'Copay recorded' : 'Copay removed'); refresh(); onClose(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(charge)} onCancel={onClose} destroyOnHidden title="Copay" okText="Save" okButtonProps={{ loading: busy }} onOk={() => void submit()} afterOpenChange={(o) => { if (o && charge) { setError(null); setAmount(charge.copay_due ? Number(charge.copay_due) : null); } }}>
      <Typography.Paragraph type="secondary">Enter 0 to remove the copay. Medi-Cal members can’t be charged a copay.</Typography.Paragraph>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <label htmlFor="bl-copay">Copay</label>
      <InputNumber id="bl-copay" className="ss-full" prefix="$" min={0} precision={2} value={amount} onChange={(v) => setAmount(v === null ? null : Number(v))} />
    </Modal>
  );
}
