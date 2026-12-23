// Claim rules: who must approve, how charges are checked, how claims are built and how payer answers are posted.
import { App, Alert, Button, Card, InputNumber, Segmented, Select, Space, Switch, Tag } from 'antd';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useMeta } from '../../lib/meta';
import { formatDateTime } from '../../lib/format';
import { billingPost, saveSettings, useBillingRefresh, useReference, useSettings } from './data';
import { Link } from 'react-router';
import { errorText, Loaded, paths, ReasonModal, type ReasonRequest } from './shared';
import { FacilityDefaults } from './facilityShared';
import type { BillingSettings, SinglePersonException } from './types';

type Flat = Omit<BillingSettings, 'edi'>;

function Row({ label, help, children, id }: { label: string; help?: ReactNode; children: ReactNode; id: string }) {
  return (
    <div className="bl-set-row">
      <div className="bl-set-row-text"><label htmlFor={id} className="bl-set-row-label">{label}</label>{help && <div className="bl-hint">{help}</div>}</div>
      <div className="bl-set-row-input">{children}</div>
    </div>
  );
}

/** The single-person exception: asked for with a reason, approved by someone else, turned off by anyone (BILL-275). */
function SinglePersonControl({ exception, canEdit }: { exception: SinglePersonException; canEdit: boolean }) {
  const { meta } = useMeta();
  const { message } = App.useApp();
  const refresh = useBillingRefresh();
  const [asking, setAsking] = useState<ReasonRequest | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (path: string, done: string) => {
    setBusy(true);
    try { await billingPost(path, {}); message.success(done); refresh(); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const e = exception ?? { status: 'off' };
  return (
    <div className="bl-stack-tight">
      {e.status === 'off' && <><Tag variant="filled">Off</Tag>{canEdit && <Button size="small" onClick={() => setAsking({ title: 'Request single-approver exception', about: 'A second person with setup rights must approve this before it takes effect.', okText: 'Request approval', label: 'Reason', onSubmit: async (why) => { await billingPost('/single-person-exception/request', { reason: why }); refresh(); } })}>Request</Button>}</>}
      {e.status === 'requested' && (
        <>
          <Tag color="gold" variant="filled">Pending approval</Tag>
          <span className="bl-hint">Requested by {e.requestedByName ?? 'someone'} · {formatDateTime(e.requestedAt)} · {e.reason}</span>
          {canEdit && (e.requestedBy === meta.user.id
            ? <Button size="small" loading={busy} onClick={() => void run('/single-person-exception/off', 'Request withdrawn')}>Withdraw</Button>
            : <Space size={4}><Button size="small" loading={busy} onClick={() => void run('/single-person-exception/approve', 'Exception turned on')}>Approve</Button><Button size="small" danger loading={busy} onClick={() => void run('/single-person-exception/off', 'Request denied')}>Deny</Button></Space>)}
        </>
      )}
      {e.status === 'on' && (
        <>
          <Tag color="orange" variant="filled">On</Tag>
          <span className="bl-hint">Requested by {e.requestedByName ?? 'someone'} · Approved by {e.approvedByName ?? 'someone'} · {formatDateTime(e.approvedAt)} · Reason: {e.reason}</span>
          {canEdit && <Button size="small" loading={busy} onClick={() => void run('/single-person-exception/off', 'Exception turned off')}>Turn off</Button>}
        </>
      )}
      <ReasonModal request={asking} onClose={() => setAsking(null)} />
    </div>
  );
}

/** A list of payer reason codes, each shown with its official meaning. */
function CodeList({ id, value, onChange, disabled, empty }: { id: string; value: string[]; onChange: (next: string[]) => void; disabled: boolean; empty: string }) {
  const [search, setSearch] = useState('');
  const found = useReference('carc', search, !disabled);
  const all = useReference('carc', '', value.length > 0);
  const meaning = useMemo(() => new Map((all.data?.codes ?? []).map((c) => [c.code, c.description])), [all.data]);
  return (
    <div className="bl-stack-tight">
      <Select
        id={id} mode="multiple" className="ss-full" disabled={disabled} value={value} placeholder="Reason code or description" onChange={(next) => onChange(next)}
        showSearch={{ filterOption: false, onSearch: setSearch }} loading={found.isFetching} notFoundContent={found.isFetching ? 'Searching…' : 'No matching reason codes'}
        options={(found.data?.codes ?? []).slice(0, 50).map((c) => ({ value: c.code, label: `${c.code}  ${c.description}` }))} optionLabelProp="value"
      />
      {value.length === 0 ? <span className="bl-hint">{empty}</span> : (
        <ul className="bl-set-codes">{value.map((code) => <li key={code}><span className="bl-code">{code}</span> {meaning.get(code) ?? (all.isLoading ? 'Looking up…' : 'Not in CARC list')}</li>)}</ul>
      )}
    </div>
  );
}

/** The agency's own denial category for chosen reason codes, used before the standard grouping (BILL-200). */
function CategoryMap({ id, value, onChange, disabled }: { id: string; value: Record<string, string>; onChange: (next: Record<string, string>) => void; disabled: boolean }) {
  const { picklist } = useMeta();
  const [search, setSearch] = useState('');
  const found = useReference('carc', search, !disabled);
  const all = useReference('carc', '', Object.keys(value).length > 0);
  const meaning = useMemo(() => new Map((all.data?.codes ?? []).map((c) => [c.code, c.description])), [all.data]);
  const categories = (picklist('denial_root_cause')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const codes = Object.keys(value).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return (
    <div className="bl-stack-tight">
      {codes.length === 0 ? <span className="bl-hint">No custom mappings</span> : (
        <ul className="bl-set-codes">
          {codes.map((code) => (
            <li key={code} className="bl-row">
              <span className="bl-code">{code}</span>
              <span className="bl-grow bl-hint">{meaning.get(code) ?? (all.isLoading ? 'Looking up…' : 'Not in the national list')}</span>
              <Select size="small" className="bl-filter" disabled={disabled} value={value[code]} options={categories} aria-label={`Root cause for ${code}`} onChange={(v) => onChange({ ...value, [code]: v })} />
              {!disabled && <Button size="small" type="text" aria-label={`Remove ${code}`} onClick={() => { const { [code]: _gone, ...rest } = value; onChange(rest); }}>Remove</Button>}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <Select
          id={id} className="ss-full" value={null} placeholder="Add reason code" onChange={(code: string) => onChange({ ...value, [code]: 'other' })}
          showSearch={{ filterOption: false, onSearch: setSearch }} loading={found.isFetching} notFoundContent={found.isFetching ? 'Searching…' : 'No matching reason codes'}
          options={(found.data?.codes ?? []).filter((c) => !(c.code in value)).slice(0, 50).map((c) => ({ value: c.code, label: `${c.code}  ${c.description}` }))}
        />
      )}
    </div>
  );
}

function SettingsForm({ saved, readOnly }: { saved: BillingSettings; readOnly: boolean }) {
  const { can, picklist } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useBillingRefresh();
  const canEdit = can('setup.agency') && !readOnly;
  const { edi: _edi, ...initial } = saved;
  const [values, setValues] = useState<Flat>(initial);
  const [busy, setBusy] = useState(false);
  useEffect(() => { const { edi: _e, ...rest } = saved; setValues(rest); }, [saved]);
  const changed = (Object.keys(values) as Array<keyof Flat>).filter((key) => JSON.stringify(values[key]) !== JSON.stringify(saved[key]));
  const set = <K extends keyof Flat>(key: K, value: Flat[K]) => setValues((current) => ({ ...current, [key]: value }));
  const number = (key: keyof Flat, fallback: number) => (v: number | null) => set(key, (v ?? fallback) as never);

  /** Turning off a two-person rule is a decision an auditor will ask about, so it is confirmed in words. */
  const guard = (key: 'separationOfDuty', exposes: string) => (on: boolean) => {
    if (on) { set(key, true); return; }
    modal.confirm({
      title: 'Allow one person to prepare and approve claims?',
      content: `${exposes} The change is saved in the audit trail when you save.`,
      okText: 'Turn off', okButtonProps: { danger: true }, cancelText: 'Cancel', onOk: () => set(key, false),
    });
  };
  const save = async () => {
    setBusy(true);
    try {
      await saveSettings(Object.fromEntries(changed.map((key) => [key, values[key]])));
      message.success('Claim settings saved');
      refresh();
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  const methods = (picklist('outreach_method')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const noteTypes = (picklist('note_type')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));

  return (
    <div className="bl-stack">
      {!can('setup.agency') && <Alert type="info" showIcon title="Read-only" description="Changing claim settings needs the agency setup permission." />}
      <Card size="small" title="Approvals">
        <Row id="s-sod" label="Separate preparer and approver" help="The person who prepared a claim can’t approve it.">
          <Switch id="s-sod" disabled={!canEdit} checked={values.separationOfDuty} checkedChildren="On" unCheckedChildren="Off" onChange={guard('separationOfDuty', 'One person could prepare, approve, and submit a claim without a second review.')} />
        </Row>
        <Row id="s-doc" label="Note author can’t approve claim">
          <Switch id="s-doc" disabled={!canEdit} checked={values.documenterCannotApprove} checkedChildren="On" unCheckedChildren="Off" onChange={(v) => set('documenterCannotApprove', v)} />
        </Row>
        <Row id="s-single" label="Single-person exception" help="Write-offs, refunds, overpayment returns, billing setup changes, and reopening a closed month need two people unless this exception is on.">
          <SinglePersonControl exception={saved.singlePersonException} canEdit={canEdit} />
        </Row>
      </Card>

      <Card size="small" title="Charge scrub">
        <Row id="s-elig" label="An eligibility answer counts for" help="Date of service: the answer was asked for that date, or the payer’s dates in it include that date.">
          <Segmented id="s-elig" disabled={!canEdit} value={values.eligibilityWindow} onChange={(v) => set('eligibilityWindow', v as Flat['eligibilityWindow'])} options={[{ value: 'service_date', label: 'Date of service' }, { value: 'same_day', label: 'Same day only' }, { value: 'same_month', label: 'Whole month' }]} />
        </Row>
        <Row id="s-tele" label="Telehealth contact methods" help="Notes with these contact methods get modifier GQ.">
          <Select id="s-tele" mode="multiple" className="ss-full" disabled={!canEdit} value={values.telehealthMethods} onChange={(v) => set('telehealthMethods', v)} options={methods} showSearch={{ optionFilterProp: 'label' }} />
        </Row>
        <Row id="s-out" label="Outreach note types" help="Coded as outreach attempt (U8).">
          <Select id="s-out" mode="multiple" className="ss-full" disabled={!canEdit} value={values.outreachNoteTypes} onChange={(v) => set('outreachNoteTypes', v)} options={noteTypes} showSearch={{ optionFilterProp: 'label' }} />
        </Row>
        <Row id="s-unreached" label="Bill unreached attempts" help="Confirm with the payer before turning this on.">
          <Switch id="s-unreached" disabled={!canEdit} checked={values.billUnreachedAttempts} checkedChildren="On" unCheckedChildren="Off" onChange={(v) => set('billUnreachedAttempts', v)} />
        </Row>
        <Row id="s-pos" label="Place of service by contact method" help="A contact with no mapping is held.">
          <div className="bl-stack-tight">
            {([['phone', 'Phone call'], ['video', 'Video'], ['text', 'Text message'], ['email', 'Email'], ['street', 'Street outreach'], ['home', 'At the member’s home']] as const).map(([key, label]) => (
              <span key={key} className="bl-row"><span className="bl-set-row-label">{label}</span>
                <Select aria-label={`Place of service for ${label}`} disabled={!canEdit} className="bl-filter" allowClear value={values.posByContactMethod?.[key]} onChange={(v: string | undefined) => { const next = { ...(values.posByContactMethod ?? {}) }; if (v) next[key] = v; else delete next[key]; set('posByContactMethod', next); }}
                  options={(picklist('place_of_service')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} showSearch={{ optionFilterProp: 'label' }} placeholder="Not mapped (hold)" />
              </span>
            ))}
          </div>
        </Row>
        <Row id="s-warn" label="Timely filing warning">
          <InputNumber id="s-warn" disabled={!canEdit} min={0} max={365} precision={0} suffix="days" value={values.filingWarnDays} onChange={number('filingWarnDays', 30)} />
        </Row>
        <Row id="s-escalate" label="Tell supervisors about a hold after" help="0 turns this off.">
          <InputNumber id="s-escalate" disabled={!canEdit} min={0} max={90} precision={0} suffix="days" value={values.holdEscalationDays} onChange={number('holdEscalationDays', 7)} />
        </Row>
        <Row id="s-target" label="A ready charge should be on a claim within" help="Later ones show under Missing on the Charges page.">
          <InputNumber id="s-target" disabled={!canEdit} min={0} max={90} precision={0} suffix="days" value={values.claimTargetDays} onChange={number('claimTargetDays', 7)} />
        </Row>
        <Row id="s-approve" label="A person approves each charge" help="A charge goes on a claim only after someone who may submit claims approves it.">
          <Switch id="s-approve" disabled={!canEdit} checked={values.chargeApproval} onChange={(v) => set('chargeApproval', v)} />
        </Row>
        <Row id="s-units" label="Billing confirms the units of each note" help="A charge waits until someone confirms its units under Notes, To code.">
          <Switch id="s-units" disabled={!canEdit} checked={values.confirmNoteUnits} onChange={(v) => set('confirmNoteUnits', v)} />
        </Row>
      </Card>

      <Card size="small" title="Claim submission">
        <Row id="s-lines" label="Maximum lines per claim" help="The 837P limit is 50. A contract can set its own limit.">
          <InputNumber id="s-lines" disabled={!canEdit} min={1} max={50} precision={0} suffix="lines" value={values.maxLinesPerClaim} onChange={number('maxLinesPerClaim', 50)} />
        </Row>
        <Row id="s-batch" label="Maximum claims per batch">
          <InputNumber id="s-batch" disabled={!canEdit} min={1} max={500} precision={0} suffix="claims" value={values.claimsPerBatch} onChange={number('claimsPerBatch', 100)} />
        </Row>
        <Row id="s-noresp" label="No-response threshold">
          <InputNumber id="s-noresp" disabled={!canEdit} min={1} max={365} precision={0} suffix="days" value={values.noResponseDays} onChange={number('noResponseDays', 30)} />
        </Row>
        <Row id="s-status" label="Ask the payer for the claim status by itself" help="Counted from the day the claim was sent, and again every 7 days. Empty means never.">
          <InputNumber id="s-status" disabled={!canEdit} min={1} max={365} precision={0} suffix="days" value={values.statusCheckAfterDays} onChange={(v) => set('statusCheckAfterDays', v === null ? null : Number(v))} />
        </Row>
        <Row id="s-secondary" label="Create secondary claims">
          <Switch id="s-secondary" disabled={!canEdit} checked={values.autoSecondary} checkedChildren="On" unCheckedChildren="Off" onChange={(v) => set('autoSecondary', v)} />
        </Row>
      </Card>

      <Card size="small" title="Institutional claim defaults">
        <FacilityDefaults disabled={!canEdit} value={values.facility ?? {}} onChange={(v) => set('facility', v ?? {})} />
      </Card>

      <Card size="small" title="Charge amounts">
        <Row id="s-policy" label="Claim line charge source">
          <Segmented id="s-policy" disabled={!canEdit} value={values.chargePolicy ?? 'contract'} onChange={(v) => set('chargePolicy', v as Flat['chargePolicy'])} options={[{ value: 'contract', label: 'Payer contract' }, { value: 'fee_schedule', label: 'Agency fee schedule' }]} />
        </Row>
      </Card>

      <Card size="small" title="Payment posting">
        <Row id="s-autopost" label="Automatic posting and reason codes">
          <Link id="s-autopost" to={paths.postingRules}>Posting rules</Link>
        </Row>
        <Row id="s-tolerance" label="Underpayment tolerance">
          <InputNumber id="s-tolerance" disabled={!canEdit} min={0} max={100} precision={2} prefix="$" value={values.underpaymentTolerance} onChange={number('underpaymentTolerance', 0)} />
        </Row>
        <Row id="s-carcs" label="Contractual adjustment reason codes">
          <CodeList id="s-carcs" disabled={!canEdit} value={values.contractualCarcs} onChange={(v) => set('contractualCarcs', v)} empty="No codes listed" />
        </Row>
        {saved.caseRateCarcs.length > 0 && <Row id="s-case" label="Case-rate reason codes" help="From before posting rules. A code can be taken off here. A new one is a posting rule.">
          <CodeList id="s-case" disabled={!canEdit} value={values.caseRateCarcs} onChange={(v) => set('caseRateCarcs', v)} empty="No codes listed" />
        </Row>}
        <Row id="s-cats" label="Denial root cause mapping">
          <CategoryMap id="s-cats" disabled={!canEdit} value={values.denialCategoryMap ?? {}} onChange={(v) => set('denialCategoryMap', v)} />
        </Row>
        <Row id="s-return" label="Overpayment return window">
          <InputNumber id="s-return" disabled={!canEdit} min={1} max={365} precision={0} suffix="days" value={values.overpaymentReturnDays} onChange={number('overpaymentReturnDays', 60)} />
        </Row>
      </Card>

      {canEdit && (
        <div className="bl-set-savebar">
          <span className="bl-grow">{changed.length ? `${changed.length} unsaved ${changed.length === 1 ? 'change' : 'changes'}` : 'No unsaved changes'}</span>
          <Button disabled={!changed.length || busy} onClick={() => { const { edi: _e, ...rest } = saved; setValues(rest); }}>Discard changes</Button>
          <Button type="primary" disabled={!changed.length} loading={busy} onClick={() => void save()}>Save changes</Button>
        </div>
      )}
    </div>
  );
}

export function SetupClaimSettings({ readOnly }: { readOnly: boolean }) {
  const query = useSettings();
  return <Loaded query={query} rows={10} title="Could not load claim settings">{(data) => <SettingsForm saved={data.settings} readOnly={readOnly} />}</Loaded>;
}
