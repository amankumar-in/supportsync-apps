// The terms of one payer contract: how units are counted, when claims are due, how claims are built, and whether the terms were checked against the signed contract.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, InputNumber, Tag, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { useRecord, useRecords } from '../../lib/records';
import type { FieldDef } from '../../lib/types';
import { DateInput, FieldInput } from '../../platform/FieldInput';
import { billingPost, useBillingRefresh } from './data';
import { errorText, NotConfirmedTag } from './shared';
import { CountyInvoice } from './CountyInvoice';
import { FacilityDefaults } from './facilityShared';
import { filingSentence, patchRecord, pendingOf, type Contract, type Tier, type UnitPreview } from './setupData';

const KEYS = ['name', 'payer_id', 'program_id', 'billing_provider_id', 'billing_owner_id', 'billing_backup_id', 'contract_reference', 'effective_from', 'effective_to', 'status', 'claim_form', 'unit_rule', 'filing_rule', 'filing_months', 'timely_filing_days', 'reduction_tiers',
  'correction_days', 'dispute_days', 'appeal_days', 'expected_payment_days', 'claim_grouping', 'max_lines_per_claim', 'facility_defaults', 'auth_required', 'auth_exempt_outreach', 'claim_filing_indicator', 'default_diagnosis', 'terms_confirmed', 'confirmation_reference', 'notes'] as const;
// Terms that decide what is billed or paid: a change to these goes for a second person's approval with its source (the server keeps the same list).
const CONTROLLED: readonly string[] = ['unit_rule', 'filing_rule', 'filing_months', 'timely_filing_days', 'reduction_tiers', 'terms_confirmed', 'auth_required', 'auth_exempt_outreach', 'claim_grouping', 'max_lines_per_claim', 'claim_form', 'facility_defaults', 'default_diagnosis', 'effective_from', 'effective_to', 'billing_provider_id', 'claim_filing_indicator', 'correction_days', 'dispute_days'];
const SAMPLES = [5, 8, 15, 16, 23, 38, 60];

/** How a few sample contacts would be counted under the chosen rule, before it is saved. */
function UnitRulePreview({ rule }: { rule: string | null | undefined }) {
  const [minutes, setMinutes] = useState<number | null>(20);
  const one = useQuery({ queryKey: ['billing', 'units-preview', rule, minutes], queryFn: () => billingPost<UnitPreview>('/units/preview', { rule, minutes }), enabled: Boolean(rule) && minutes !== null, staleTime: 5 * 60_000 });
  const table = useQuery({ queryKey: ['billing', 'units-preview-table', rule], queryFn: () => Promise.all(SAMPLES.map((m) => billingPost<UnitPreview>('/units/preview', { rule, minutes: m }))), enabled: Boolean(rule), staleTime: 5 * 60_000 });
  if (!rule) return <Alert type="warning" showIcon title="No unit rule" description="Charges are held until a unit rule is chosen, unless the service code or rate sets one." />;
  return (
    <div className="bl-set-preview" aria-live="polite">
      <Typography.Text strong>Preview</Typography.Text>
      <div className="bl-row">
        <label htmlFor="unit-preview-minutes">Duration (minutes)</label>
        <InputNumber id="unit-preview-minutes" min={0} max={1440} precision={0} value={minutes} onChange={setMinutes} />
        {one.data && (one.data.notReportable ? <Tag color="red" variant="filled">Not billable</Tag> : <Tag color="blue" variant="filled">{one.data.units} {one.data.units === 1 ? 'unit' : 'units'}</Tag>)}
      </div>
      <Typography.Text type={one.error ? 'danger' : 'secondary'}>{one.error ? errorText(one.error) : one.data?.explanation ?? (minutes === null ? 'Enter minutes.' : 'Calculating…')}</Typography.Text>
      {table.data && (
        <div className="bl-set-samples" role="table" aria-label="Units for sample lengths">
          {table.data.map((p, i) => (
            <div key={SAMPLES[i]} className="bl-set-sample" role="row"><span role="cell" className="bl-hint">{SAMPLES[i]} min</span><span role="cell" className="bl-strong">{p.notReportable ? 'None' : p.units}</span></div>
          ))}
        </div>
      )}
    </div>
  );
}

export function SetupContractTerms({ contract, canEdit }: { contract: Contract; canEdit: boolean }) {
  const { object } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [form] = Form.useForm<Record<string, unknown>>();
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const def = object('payer_contract')!;
  const fields = useMemo(() => new Map(def.fields.map((f) => [f.key, f])), [def]);
  const confirmedSaved = Boolean(contract.terms_confirmed);

  const showSaved = useCallback(() => {
    form.resetFields();
    form.setFieldsValue(Object.fromEntries(KEYS.map((key) => [key, key === 'reduction_tiers' ? (Array.isArray(contract.reduction_tiers) ? contract.reduction_tiers : []) : contract[key] ?? undefined])));
    setDirty(false);
  }, [contract, form]);
  useEffect(showSaved, [showSaved]);
  const waiting = useRecords('billing_change', { filters: [{ field: 'record_id', op: 'eq', value: contract.id }, { field: 'status', op: 'eq', value: 'pending' }], pageSize: 20 });
  const payer = useRecord('payer', contract.payer_id); const waitingCount = waiting.data?.records.length ?? 0;

  const rule = Form.useWatch('unit_rule', form) as string | undefined;
  const filingRule = Form.useWatch('filing_rule', form) as string | undefined;
  const months = Form.useWatch('filing_months', form) as number | undefined;
  const days = Form.useWatch('timely_filing_days', form) as number | undefined;
  const tiers = Form.useWatch('reduction_tiers', form) as Tier[] | undefined;
  const confirmed = Boolean(Form.useWatch('terms_confirmed', form));
  const authRequired = Boolean(Form.useWatch('auth_required', form));
  const claimForm = Form.useWatch('claim_form', form) as string | undefined;
  const byMonths = filingRule === 'months_after_service_month';
  const unit = byMonths ? 'month' : 'day';

  const item = (key: string, extra?: { rules?: object[]; help?: ReactNode; label?: string }) => {
    const field = fields.get(key) as FieldDef | undefined;
    if (!field) return null;
    return (
      <Form.Item key={key} name={key} label={extra?.label ?? field.label} extra={extra?.help ?? field.help} rules={[...(field.required ? [{ required: true, message: `${field.label} is required.` }] : []), ...(extra?.rules ?? [])]}>
        <FieldInput field={field} initialLabel={contract._labels?.[key]} />
      </Form.Item>
    );
  };
  const unsure = confirmedSaved ? null : <NotConfirmedTag />;

  const save = async () => {
    let values: Record<string, unknown>;
    try { values = await form.validateFields(); }
    catch (error) {
      const first = (error as { errorFields?: Array<{ name: Array<string | number> }> }).errorFields?.[0];
      if (first?.name[0] === 'reduction_tiers') message.error('Complete or remove incomplete reduction steps.');
      else if (first) form.scrollToField(first.name, { behavior: 'smooth', block: 'center' });
      return;
    }
    const patch: Record<string, unknown> = {};
    for (const key of KEYS) {
      let next = values[key] === undefined || values[key] === '' ? null : values[key];
      if (key === 'reduction_tiers') next = ((next as Tier[] | null) ?? []).filter((t) => t && Number(t.through) > 0 && Number(t.reduce_percent) > 0).map((t) => ({ through: Number(t.through), reduce_percent: Number(t.reduce_percent) })).sort((a, b) => a.through - b.through);
      const before = key === 'reduction_tiers' ? (Array.isArray(contract.reduction_tiers) ? contract.reduction_tiers : []) : contract[key] ?? null;
      if (JSON.stringify(before) !== JSON.stringify(next)) patch[key] = next;
    }
    if (!Object.keys(patch).length) { message.info('No changes to save.'); setDirty(false); return; }
    const controlled = Object.keys(patch).some((key) => CONTROLLED.includes(key));
    const source = String(values._source ?? '').trim() || (patch.terms_confirmed === true ? String(values.confirmation_reference ?? '').trim() : '');
    if (controlled && !source) {
      form.setFields([{ name: '_source', errors: ['Source document is required.'] }]);
      form.scrollToField('_source', { behavior: 'smooth', block: 'center' });
      return;
    }
    setBusy(true);
    try {
      const saved = await patchRecord('payer_contract', contract.id, { ...patch, _version: contract.updated_at, ...(controlled ? { _source: source, _effective_date: values._effective_date ?? null } : {}) });
      const pending = pendingOf(saved);
      if (pending) { message.info(pending, 8); showSaved(); }
      else { message.success(patch.terms_confirmed === true ? 'Contract terms saved and confirmed' : 'Contract terms saved'); form.setFieldsValue({ _source: undefined, _effective_date: undefined }); setDirty(false); }
      refresh();
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <Form form={form} layout="vertical" requiredMark="optional" disabled={!canEdit} onValuesChange={() => setDirty(true)} className="bl-stack">
      {waitingCount > 0 && <Alert type="info" showIcon title={`${waitingCount === 1 ? '1 pending change' : `${waitingCount} pending changes`} to these terms`} description={<>The values below are the current terms. <Link to="/billing/setup?tab=changes">View pending changes</Link></>} />}
      {!confirmedSaved && (
        <Alert type="warning" showIcon title="Terms not confirmed against the signed contract" description="Charges and claims under this contract carry a warning until you turn on Terms confirmed." />
      )}
      <Card size="small" title="Contract">
        <div className="bl-set-form-grid">
          {item('name')}{item('payer_id')}{item('program_id')}{item('billing_provider_id')}{item('billing_owner_id')}{item('billing_backup_id')}
          {item('contract_reference')}{item('claim_form')}{item('effective_from')}{item('effective_to')}{item('status')}
        </div>
      </Card>

      <Card size="small" title={<span className="bl-row">Unit rule {unsure}</span>}>
        <div className="bl-set-two">
          <div>{item('unit_rule')}</div>
          <UnitRulePreview rule={rule} />
        </div>
      </Card>

      <Card size="small" title={<span className="bl-row">Timely filing {unsure}</span>}>
        <div className="bl-set-form-grid">
          {item('filing_rule')}
          {byMonths
            ? item('filing_months', { rules: [{ required: true, message: 'Months is required.' }], help: 'Claims are due by the last day of this month after the month of service.' })
            : item('timely_filing_days', { label: 'Timely filing limit (days)', help: 'Counted from the date of service.' })}
        </div>
        <Typography.Text strong>Late filing reduction</Typography.Text>
        <div className="bl-hint ss-tight">Add a step only if the signed contract has one.</div>
        <Form.List name="reduction_tiers">
          {(rows, { add, remove }) => (
            <div className="bl-stack-tight">
              {rows.map((row) => (
                <div key={row.key} className="bl-set-tier">
                  <span>Received through {unit}</span>
                  <Form.Item name={[row.name, 'through']} noStyle rules={[{ required: true, message: 'Enter a number.' }]}><InputNumber min={1} max={byMonths ? 60 : 1825} precision={0} aria-label={`Through ${unit}`} /></Form.Item>
                  <span>after {byMonths ? 'the month of service' : 'the date of service'}: paid</span>
                  <Form.Item name={[row.name, 'reduce_percent']} noStyle rules={[{ required: true, message: 'Enter a percent.' }]}><InputNumber min={1} max={100} suffix="%" aria-label="Percent less" /></Form.Item>
                  <span>less</span>
                  {canEdit && <Tooltip title="Remove step"><Button type="text" icon={<DeleteOutlined />} aria-label="Remove step" onClick={() => remove(row.name)} /></Tooltip>}
                </div>
              ))}
              {canEdit && <div><Button icon={<PlusOutlined />} onClick={() => add({ through: undefined, reduce_percent: undefined })}>Add reduction step</Button></div>}
            </div>
          )}
        </Form.List>
        <Alert type="info" className="ss-gap-top" title="Summary" description={filingSentence({ filing_rule: filingRule, filing_months: months ?? null, timely_filing_days: days ?? null, reduction_tiers: tiers ?? [] })} />
      </Card>

      <Card size="small" title={<span className="bl-row">Appeals and corrections {unsure}</span>}>
        <div className="bl-set-form-grid">
          {item('correction_days', { help: 'Sets the denial deadline.' })}
          {item('dispute_days')}{item('appeal_days')}
          {item('expected_payment_days')}
        </div>
      </Card>

      <Card size="small" title={<span className="bl-row">Claim building {unsure}</span>}>
        <div className="bl-set-form-grid">
          {item('claim_grouping')}{item('max_lines_per_claim', { help: 'Empty uses the agency limit.' })}{item('auth_required')}
          {authRequired && item('auth_exempt_outreach')}
          {item('claim_filing_indicator')}{item('default_diagnosis')}
        </div>
      </Card>

      {(payer.data?.type === 'county' || Boolean(contract.invoice_format)) && <CountyInvoice contract={contract} canEdit={canEdit} onSaved={refresh} />}

      {claimForm === '837i' && (
        <Card size="small" title={<span className="bl-row">Institutional claim defaults {unsure}</span>}>
          <Form.Item name="facility_defaults" noStyle><FacilityDefaults disabled={!canEdit} /></Form.Item>
        </Card>
      )}

      <Card size="small" title="Confirmation">
        <div className="bl-set-form-grid">
          {item('terms_confirmed', { help: 'Turn on only after checking every value and rate against the signed contract.' })}
          {item('confirmation_reference', { rules: confirmed ? [{ required: true, whitespace: true, message: 'Confirmation reference is required.' }] : [], help: 'Who checked, when, and the document and page.' })}
        </div>
        {item('notes')}
      </Card>

      {canEdit && (
        <Card size="small" title="Change source">
          <Typography.Paragraph type="secondary" className="ss-tight">A second person must approve changes to controlled terms.</Typography.Paragraph>
          <div className="bl-set-form-grid">
            <Form.Item name="_source" label="Source document and page"><Input maxLength={300} placeholder="Amendment 3, section 4.2, page 6" /></Form.Item>
            <Form.Item name="_effective_date" label="Effective from"><DateInput /></Form.Item>
          </div>
        </Card>
      )}
      {canEdit && (
        <div className="bl-set-savebar">
          <span className="bl-grow">{dirty ? 'Unsaved changes' : 'No unsaved changes'}</span>
          <Button type="primary" htmlType="button" disabled={!dirty} loading={busy} onClick={() => void save()}>Save terms</Button>
        </div>
      )}
    </Form>
  );
}
