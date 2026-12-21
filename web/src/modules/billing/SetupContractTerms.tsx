// The terms of one payer contract: how units are counted, when claims are due, how claims are built, and whether the terms were checked against the signed contract.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, Input, InputNumber, Tag, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { FieldDef } from '../../lib/types';
import { DateInput, FieldInput } from '../../platform/FieldInput';
import { billingPost, useBillingRefresh } from './data';
import { errorText, NotConfirmedTag } from './shared';
import { filingSentence, patchRecord, pendingOf, type Contract, type Tier, type UnitPreview } from './setupData';

const KEYS = ['name', 'payer_id', 'program_id', 'billing_provider_id', 'billing_owner_id', 'billing_backup_id', 'contract_reference', 'effective_from', 'effective_to', 'status', 'claim_form', 'unit_rule', 'filing_rule', 'filing_months', 'timely_filing_days', 'reduction_tiers',
  'correction_days', 'dispute_days', 'expected_payment_days', 'claim_grouping', 'max_lines_per_claim', 'auth_required', 'auth_exempt_outreach', 'claim_filing_indicator', 'default_diagnosis', 'terms_confirmed', 'confirmation_reference', 'notes'] as const;
// Terms that decide what is billed or paid: a change to these goes for a second person's approval with its source (the server keeps the same list).
const CONTROLLED: readonly string[] = ['unit_rule', 'filing_rule', 'filing_months', 'timely_filing_days', 'reduction_tiers', 'terms_confirmed', 'auth_required', 'auth_exempt_outreach', 'claim_grouping', 'max_lines_per_claim', 'claim_form', 'default_diagnosis', 'effective_from', 'effective_to', 'billing_provider_id', 'claim_filing_indicator', 'correction_days', 'dispute_days'];
const SAMPLES = [5, 8, 15, 16, 23, 38, 60];

/** How a few sample contacts would be counted under the chosen rule, before it is saved. */
function UnitRulePreview({ rule }: { rule: string | null | undefined }) {
  const [minutes, setMinutes] = useState<number | null>(20);
  const one = useQuery({ queryKey: ['billing', 'units-preview', rule, minutes], queryFn: () => billingPost<UnitPreview>('/units/preview', { rule, minutes }), enabled: Boolean(rule) && minutes !== null, staleTime: 5 * 60_000 });
  const table = useQuery({ queryKey: ['billing', 'units-preview-table', rule], queryFn: () => Promise.all(SAMPLES.map((m) => billingPost<UnitPreview>('/units/preview', { rule, minutes: m }))), enabled: Boolean(rule), staleTime: 5 * 60_000 });
  if (!rule) return <Alert type="warning" showIcon title="No unit rule is chosen" description="Charges under this contract are held until a rule is chosen, unless the code library or the rate gives one." />;
  return (
    <div className="bl-set-preview" aria-live="polite">
      <Typography.Text strong>Try it with a fictional contact</Typography.Text>
      <div className="bl-row">
        <label htmlFor="unit-preview-minutes">Minutes recorded</label>
        <InputNumber id="unit-preview-minutes" min={0} max={1440} precision={0} value={minutes} onChange={setMinutes} />
        {one.data && (one.data.notReportable ? <Tag color="red" variant="filled">Not billable</Tag> : <Tag color="blue" variant="filled">{one.data.units} {one.data.units === 1 ? 'unit' : 'units'}</Tag>)}
      </div>
      <Typography.Text type={one.error ? 'danger' : 'secondary'}>{one.error ? errorText(one.error) : one.data?.explanation ?? (minutes === null ? 'Enter a number of minutes.' : 'Working it out…')}</Typography.Text>
      {table.data && (
        <div className="bl-set-samples" role="table" aria-label="Units for sample lengths">
          {table.data.map((p, i) => (
            <div key={SAMPLES[i]} className="bl-set-sample" role="row"><span role="cell" className="bl-hint">{SAMPLES[i]} min</span><span role="cell" className="bl-strong">{p.notReportable ? 'none' : p.units}</span></div>
          ))}
        </div>
      )}
      <span className="bl-hint">A rate paid per encounter or per day counts one unit whatever this rule says. Minutes are always kept, so a different rule can be applied later.</span>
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
  const waitingCount = waiting.data?.records.length ?? 0;

  const rule = Form.useWatch('unit_rule', form) as string | undefined;
  const filingRule = Form.useWatch('filing_rule', form) as string | undefined;
  const months = Form.useWatch('filing_months', form) as number | undefined;
  const days = Form.useWatch('timely_filing_days', form) as number | undefined;
  const tiers = Form.useWatch('reduction_tiers', form) as Tier[] | undefined;
  const confirmed = Boolean(Form.useWatch('terms_confirmed', form));
  const authRequired = Boolean(Form.useWatch('auth_required', form));
  const byMonths = filingRule === 'months_after_service_month';
  const unit = byMonths ? 'month' : 'day';

  const item = (key: string, extra?: { rules?: object[]; help?: ReactNode; label?: string }) => {
    const field = fields.get(key) as FieldDef | undefined;
    if (!field) return null;
    return (
      <Form.Item key={key} name={key} label={extra?.label ?? field.label} extra={extra?.help ?? field.help} rules={[...(field.required ? [{ required: true, message: `Enter ${field.label.toLowerCase()}.` }] : []), ...(extra?.rules ?? [])]}>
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
      if (first?.name[0] === 'reduction_tiers') message.error('Finish or remove the reduction step that is missing a number.');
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
    if (!Object.keys(patch).length) { message.info('Nothing was changed.'); setDirty(false); return; }
    const controlled = Object.keys(patch).some((key) => CONTROLLED.includes(key));
    const source = String(values._source ?? '').trim() || (patch.terms_confirmed === true ? String(values.confirmation_reference ?? '').trim() : '');
    if (controlled && !source) {
      form.setFields([{ name: '_source', errors: ['Name the document and page these terms come from. A second person checks the change against it.'] }]);
      form.scrollToField('_source', { behavior: 'smooth', block: 'center' });
      return;
    }
    setBusy(true);
    try {
      const saved = await patchRecord('payer_contract', contract.id, { ...patch, _version: contract.updated_at, ...(controlled ? { _source: source, _effective_date: values._effective_date ?? null } : {}) });
      const pending = pendingOf(saved);
      if (pending) { message.info(pending, 8); showSaved(); }
      else { message.success(patch.terms_confirmed === true ? 'Saved. The terms are marked as confirmed.' : 'Contract terms saved'); form.setFieldsValue({ _source: undefined, _effective_date: undefined }); setDirty(false); }
      refresh();
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };

  return (
    <Form form={form} layout="vertical" requiredMark="optional" disabled={!canEdit} onValuesChange={() => setDirty(true)} className="bl-stack">
      {waitingCount > 0 && <Alert type="info" showIcon title={`${waitingCount === 1 ? 'A change to these terms is' : `${waitingCount} changes to these terms are`} waiting for approval`} description={<>The values below are the ones in use now. <Link to="/billing/setup?tab=changes">See the changes waiting for approval</Link>.</>} />}
      {!confirmedSaved && (
        <Alert type="warning" showIcon title="These terms are not confirmed against the signed contract" description="Every charge and claim under this contract carries a warning, and the values below show “Not confirmed” wherever they are used. Check each value against the signed contract, then switch on the confirmation at the bottom of this page." />
      )}
      <Card size="small" title="The contract">
        <div className="bl-set-form-grid">
          {item('name')}{item('payer_id')}{item('program_id', { help: 'Leave empty if the contract covers every program with this payer.' })}{item('billing_provider_id', { help: 'Leave empty to bill under the default billing provider.' })}{item('billing_owner_id')}{item('billing_backup_id', { help: 'A different person from the owner. Both get the alerts for this payer and program.' })}
          {item('contract_reference', { help: 'The contract number or the name of the stored document.' })}{item('claim_form')}{item('effective_from')}{item('effective_to')}{item('status')}
        </div>
      </Card>

      <Card size="small" title={<span className="bl-row">How minutes become units {unsure}</span>}>
        <div className="bl-set-two">
          <div>{item('unit_rule')}</div>
          <UnitRulePreview rule={rule} />
        </div>
      </Card>

      <Card size="small" title={<span className="bl-row">Filing deadline {unsure}</span>}>
        <div className="bl-set-form-grid">
          {item('filing_rule')}
          {byMonths
            ? item('filing_months', { rules: [{ required: true, message: 'Enter the number of months.' }], help: 'For example 6: claims are due by the last day of the sixth month after the month of service. Months are never turned into days.' })
            : item('timely_filing_days', { label: 'Days to file', help: 'Counted from the date of service. Leave empty if the contract gives no deadline: charges then show “Deadline not entered”.' })}
        </div>
        <Typography.Text strong>Reduced payment for late claims</Typography.Text>
        <div className="bl-hint ss-tight">Add a step only if the signed contract has one. After the last step the payer is expected to deny the claim.</div>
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
                  {canEdit && <Tooltip title="Remove this step"><Button type="text" icon={<DeleteOutlined />} aria-label="Remove this step" onClick={() => remove(row.name)} /></Tooltip>}
                </div>
              ))}
              {canEdit && <div><Button icon={<PlusOutlined />} onClick={() => add({ through: undefined, reduce_percent: undefined })}>Add a reduction step</Button></div>}
            </div>
          )}
        </Form.List>
        <Alert type="info" className="ss-gap-top" title="In plain words" description={filingSentence({ filing_rule: filingRule, filing_months: months ?? null, timely_filing_days: days ?? null, reduction_tiers: tiers ?? [] })} />
      </Card>

      <Card size="small" title={<span className="bl-row">After the payer answers {unsure}</span>}>
        <div className="bl-set-form-grid">
          {item('correction_days', { help: 'Days allowed to send a corrected claim. Sets the deadline on denials. Leave empty if the contract does not say.' })}
          {item('dispute_days', { help: 'Days allowed to dispute a payment. Leave empty if the contract does not say.' })}
          {item('expected_payment_days', { help: 'From the contract text. Used only to flag claims that are taking longer than agreed.' })}
        </div>
      </Card>

      <Card size="small" title={<span className="bl-row">Building claims {unsure}</span>}>
        <div className="bl-set-form-grid">
          {item('claim_grouping')}{item('max_lines_per_claim', { help: 'Leave empty to use the agency’s limit (50 at most).' })}{item('auth_required')}
          {authRequired && item('auth_exempt_outreach')}
          {item('claim_filing_indicator')}{item('default_diagnosis', { help: 'Used only when a note has no diagnosis and the contract allows a default.' })}
        </div>
      </Card>

      <Card size="small" title="Confirmation">
        <div className="bl-set-form-grid">
          {item('terms_confirmed', { help: 'Switch on only after every value above and every rate has been checked against the signed contract.' })}
          {item('confirmation_reference', { rules: confirmed ? [{ required: true, whitespace: true, message: 'Say who checked it, when, and against which document.' }] : [], help: 'Who checked it, when, and the document and page. Needed to switch the confirmation on.' })}
        </div>
        {item('notes')}
      </Card>

      {canEdit && (
        <Card size="small" title="Source of this change">
          <Typography.Paragraph type="secondary" className="ss-tight">Changes to the terms above wait for a second person’s approval under Changes before they are used. Name where they come from so the approver can check them. Changes to the name, reference, status and notes are saved at once.</Typography.Paragraph>
          <div className="bl-set-form-grid">
            <Form.Item name="_source" label="Document and page"><Input maxLength={300} placeholder="For example: Amendment 3, section 4.2, page 6" /></Form.Item>
            <Form.Item name="_effective_date" label="Takes effect for services from" help="Leave empty to take effect from today."><DateInput /></Form.Item>
          </div>
        </Card>
      )}
      {canEdit && (
        <div className="bl-set-savebar">
          <span className="bl-grow">{dirty ? 'You have unsaved changes' : 'No unsaved changes'}</span>
          <Button type="primary" htmlType="button" disabled={!dirty} loading={busy} onClick={() => void save()}>Save contract terms</Button>
        </div>
      )}
    </Form>
  );
}
