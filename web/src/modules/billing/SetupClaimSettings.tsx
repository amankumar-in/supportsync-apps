// Claim rules: who must approve, how charges are checked, how claims are built and how payer answers are posted.
import { App, Alert, Button, Card, InputNumber, Segmented, Select, Space, Switch, Tag, Typography } from 'antd';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useMeta } from '../../lib/meta';
import { formatDateTime } from '../../lib/format';
import { billingPost, saveSettings, useBillingRefresh, useReference, useSettings } from './data';
import { errorText, Loaded, ReasonModal, type ReasonRequest } from './shared';
import type { BillingSettings, SinglePersonException } from './types';

type Flat = Omit<BillingSettings, 'edi'>;

function Row({ label, help, children, id }: { label: string; help: ReactNode; children: ReactNode; id: string }) {
  return (
    <div className="bl-set-row">
      <div className="bl-set-row-text"><label htmlFor={id} className="bl-set-row-label">{label}</label><div className="bl-hint">{help}</div></div>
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
      {e.status === 'off' && <><Tag variant="filled">Off: two people always</Tag>{canEdit && <Button size="small" onClick={() => setAsking({ title: 'Ask to let one person do both', about: 'A second person with setup rights must approve this before it takes effect. Say why the agency needs it, for example that it has only one biller.', okText: 'Ask for approval', label: 'Why the agency needs it', onSubmit: async (why) => { await billingPost('/single-person-exception/request', { reason: why }); refresh(); } })}>Ask to turn on</Button>}</>}
      {e.status === 'requested' && (
        <>
          <Tag color="gold" variant="filled">Waiting for a second person</Tag>
          <span className="bl-hint">Asked by {e.requestedByName ?? 'someone'} {formatDateTime(e.requestedAt)}: {e.reason}</span>
          {canEdit && (e.requestedBy === meta.user.id
            ? <Button size="small" loading={busy} onClick={() => void run('/single-person-exception/off', 'Request withdrawn')}>Withdraw</Button>
            : <Space size={4}><Button size="small" type="primary" loading={busy} onClick={() => void run('/single-person-exception/approve', 'Exception turned on')}>Approve</Button><Button size="small" danger loading={busy} onClick={() => void run('/single-person-exception/off', 'Request turned down')}>Turn down</Button></Space>)}
        </>
      )}
      {e.status === 'on' && (
        <>
          <Tag color="orange" variant="filled">On: one person may do both</Tag>
          <span className="bl-hint">Asked by {e.requestedByName ?? 'someone'}, approved by {e.approvedByName ?? 'someone'} {formatDateTime(e.approvedAt)}. Reason: {e.reason}</span>
          {canEdit && <Button size="small" loading={busy} onClick={() => void run('/single-person-exception/off', 'Two people are needed again')}>Turn off</Button>}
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
        id={id} mode="multiple" className="ss-full" disabled={disabled} value={value} placeholder="Type a reason code or a word" onChange={(next) => onChange(next)}
        showSearch={{ filterOption: false, onSearch: setSearch }} loading={found.isFetching} notFoundContent={found.isFetching ? 'Searching…' : 'No reason code matches'}
        options={(found.data?.codes ?? []).slice(0, 50).map((c) => ({ value: c.code, label: `${c.code}  ${c.description}` }))} optionLabelProp="value"
      />
      {value.length === 0 ? <span className="bl-hint">{empty}</span> : (
        <ul className="bl-set-codes">{value.map((code) => <li key={code}><span className="bl-code">{code}</span> {meaning.get(code) ?? (all.isLoading ? 'Looking up…' : 'Not in the national list of reason codes')}</li>)}</ul>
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
      {codes.length === 0 ? <span className="bl-hint">No code mapped by the agency: every denial uses the standard grouping.</span> : (
        <ul className="bl-set-codes">
          {codes.map((code) => (
            <li key={code} className="bl-row">
              <span className="bl-code">{code}</span>
              <span className="bl-grow bl-hint">{meaning.get(code) ?? (all.isLoading ? 'Looking up…' : 'Not in the national list')}</span>
              <Select size="small" className="bl-filter" disabled={disabled} value={value[code]} options={categories} aria-label={`Category for ${code}`} onChange={(v) => onChange({ ...value, [code]: v })} />
              {!disabled && <Button size="small" type="text" aria-label={`Remove ${code}`} onClick={() => { const { [code]: _gone, ...rest } = value; onChange(rest); }}>Remove</Button>}
            </li>
          ))}
        </ul>
      )}
      {!disabled && (
        <Select
          id={id} className="ss-full" value={null} placeholder="Add a reason code" onChange={(code: string) => onChange({ ...value, [code]: 'other' })}
          showSearch={{ filterOption: false, onSearch: setSearch }} loading={found.isFetching} notFoundContent={found.isFetching ? 'Searching…' : 'No reason code matches'}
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
      title: 'Let one person prepare and approve a claim?',
      content: `${exposes} The change, who made it and when are kept in the audit trail. It takes effect when you save.`,
      okText: 'Turn off', okButtonProps: { danger: true }, cancelText: 'Keep two people', onOk: () => set(key, false),
    });
  };
  const save = async () => {
    setBusy(true);
    try {
      await saveSettings(Object.fromEntries(changed.map((key) => [key, values[key]])));
      message.success('Claim rules saved');
      refresh();
    } catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  const methods = (picklist('outreach_method')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  const noteTypes = (picklist('note_type')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));

  return (
    <div className="bl-stack">
      {!can('setup.agency') && <Alert type="info" showIcon title="You can read these rules but not change them" description="Changing them needs the agency setup permission." />}
      <Card size="small" title="Who must approve">
        <Row id="s-sod" label="Two people for every claim" help="The person who prepared a claim cannot approve it. Keep this on unless the agency has only one biller and has recorded that exception.">
          <Switch id="s-sod" disabled={!canEdit} checked={values.separationOfDuty} checkedChildren="On" unCheckedChildren="Off" onChange={guard('separationOfDuty', 'One person could then build, approve and send a claim with nobody else looking at it.')} />
        </Row>
        <Row id="s-doc" label="The person who wrote the note cannot approve its claim" help="Stops staff from approving claims for their own services.">
          <Switch id="s-doc" disabled={!canEdit} checked={values.documenterCannotApprove} checkedChildren="On" unCheckedChildren="Off" onChange={(v) => set('documenterCannotApprove', v)} />
        </Row>
        <Row id="s-single" label="Single-person exception" help="Write-offs, refunds, returning an overpayment, billing setup changes and reopening a closed month always need two different people. A very small agency can turn on this exception so one person may do both; turning it on needs a second person’s approval, and anyone can turn it off.">
          <SinglePersonControl exception={saved.singlePersonException} canEdit={canEdit} />
        </Row>
      </Card>

      <Card size="small" title="Checking charges">
        <Row id="s-elig" label="Coverage must be verified" help="A charge is held as “Coverage not verified” unless an eligibility check covers the service: any day in the same month, or the very day of service.">
          <Segmented id="s-elig" disabled={!canEdit} value={values.eligibilityWindow} onChange={(v) => set('eligibilityWindow', v as Flat['eligibilityWindow'])} options={[{ value: 'same_month', label: 'In the same month' }, { value: 'same_day', label: 'On the same day' }]} />
        </Row>
        <Row id="s-tele" label="Contact methods billed as phone or video" help="A note with one of these contact methods gets the telehealth modifier (GQ) where the code library lists one.">
          <Select id="s-tele" mode="multiple" className="ss-full" disabled={!canEdit} value={values.telehealthMethods} onChange={(v) => set('telehealthMethods', v)} options={methods} showSearch={{ optionFilterProp: 'label' }} />
        </Row>
        <Row id="s-out" label="Note types billed as outreach" help="A note of one of these types is coded as an outreach attempt (U8).">
          <Select id="s-out" mode="multiple" className="ss-full" disabled={!canEdit} value={values.outreachNoteTypes} onChange={(v) => set('outreachNoteTypes', v)} options={noteTypes} showSearch={{ optionFilterProp: 'label' }} />
        </Row>
        <Row id="s-unreached" label="Bill attempts that did not reach the member" help="When on, an attempted contact that did not reach the member still makes a charge. Confirm with the payer before turning this on.">
          <Switch id="s-unreached" disabled={!canEdit} checked={values.billUnreachedAttempts} checkedChildren="On" unCheckedChildren="Off" onChange={(v) => set('billUnreachedAttempts', v)} />
        </Row>
        <Row id="s-pos" label="Place of service by contact method" help="Used when a note or outreach attempt has no place of service and was not at a site. Which code each plan expects for phone work or street outreach is not confirmed: check with the plan. A contact with no mapping is held.">
          <div className="bl-stack-tight">
            {([['phone', 'Phone call'], ['video', 'Video'], ['text', 'Text message'], ['email', 'Email'], ['street', 'Street outreach'], ['home', 'At the member’s home']] as const).map(([key, label]) => (
              <span key={key} className="bl-row"><span className="bl-set-row-label">{label}</span>
                <Select aria-label={`Place of service for ${label}`} disabled={!canEdit} className="bl-filter" allowClear value={values.posByContactMethod?.[key]} onChange={(v: string | undefined) => { const next = { ...(values.posByContactMethod ?? {}) }; if (v) next[key] = v; else delete next[key]; set('posByContactMethod', next); }}
                  options={(picklist('place_of_service')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} showSearch={{ optionFilterProp: 'label' }} placeholder="Not mapped: hold" />
              </span>
            ))}
          </div>
        </Row>
        <Row id="s-warn" label="Warn before the filing deadline" help="Charges and claims this many days or fewer from their filing deadline are marked as at risk.">
          <InputNumber id="s-warn" disabled={!canEdit} min={0} max={365} precision={0} suffix="days" value={values.filingWarnDays} onChange={number('filingWarnDays', 30)} />
        </Row>
      </Card>

      <Card size="small" title="Building and sending claims">
        <Row id="s-lines" label="Most lines on one claim" help="The national claim format allows 50 service lines. A contract can set a lower number of its own.">
          <InputNumber id="s-lines" disabled={!canEdit} min={1} max={50} precision={0} suffix="lines" value={values.maxLinesPerClaim} onChange={number('maxLinesPerClaim', 50)} />
        </Row>
        <Row id="s-batch" label="Most claims in one batch" help="A larger set of approved claims is split into several files.">
          <InputNumber id="s-batch" disabled={!canEdit} min={1} max={500} precision={0} suffix="claims" value={values.claimsPerBatch} onChange={number('claimsPerBatch', 100)} />
        </Row>
        <Row id="s-noresp" label="No answer after" help="A sent claim with no decision from the payer after this many days goes on the “no response” list.">
          <InputNumber id="s-noresp" disabled={!canEdit} min={1} max={365} precision={0} suffix="days" value={values.noResponseDays} onChange={number('noResponseDays', 30)} />
        </Row>
        <Row id="s-secondary" label="Prepare the claim to the next payer" help="After the first payer’s decision is posted and a balance belongs to the next payer, a draft claim to that payer is made. A person still approves it.">
          <Switch id="s-secondary" disabled={!canEdit} checked={values.autoSecondary} checkedChildren="On" unCheckedChildren="Off" onChange={(v) => set('autoSecondary', v)} />
        </Row>
      </Card>

      <Card size="small" title="Charges">
        <Row id="s-policy" label="Charge on claim lines" help="What each claim line bills: the charge on the payer contract (its billed charge, or the rate when none is set), or the agency’s own fee schedule under Billing setup. What the payer is expected to pay always comes from the payer contract.">
          <Segmented id="s-policy" disabled={!canEdit} value={values.chargePolicy ?? 'contract'} onChange={(v) => set('chargePolicy', v as Flat['chargePolicy'])} options={[{ value: 'contract', label: 'Payer contract' }, { value: 'fee_schedule', label: 'Agency fee schedule' }]} />
        </Row>
      </Card>

      <Card size="small" title="Posting payments">
        <Row id="s-autopost" label="Post matched lines when a remittance file is imported" help="When off, matched lines are only proposed and nothing is posted until a person confirms. Lines that cannot be matched with certainty always wait for a person.">
          <Switch id="s-autopost" disabled={!canEdit} checked={values.autoPost} checkedChildren="On" unCheckedChildren="Off" onChange={(v) => set('autoPost', v)} />
        </Row>
        <Row id="s-tolerance" label="Underpayment tolerance" help="A payment short of the contract rate by this amount or less does not open a follow-up item.">
          <InputNumber id="s-tolerance" disabled={!canEdit} min={0} max={100} precision={2} prefix="$" value={values.underpaymentTolerance} onChange={number('underpaymentTolerance', 0)} />
        </Row>
        <Row id="s-carcs" label="Reason codes that mean “paid as agreed”" help="An adjustment with one of these codes is the normal difference between the billed charge and the contract rate. It is posted as a contractual adjustment, not a denial.">
          <CodeList id="s-carcs" disabled={!canEdit} value={values.contractualCarcs} onChange={(v) => set('contractualCarcs', v)} empty="No code listed: every adjustment is posted as “other adjustment”." />
        </Row>
        <Row id="s-case" label="Reason codes that mean “paid under the case rate”" help="A line paid nothing with one of these codes is posted as a zero-pay encounter, not a denial. Add a code only after the payer confirms it uses that code this way.">
          <CodeList id="s-case" disabled={!canEdit} value={values.caseRateCarcs} onChange={(v) => set('caseRateCarcs', v)} empty="No code listed: every line paid nothing goes to the denial list for a person to decide." />
        </Row>
        <Row id="s-cats" label="Denial categories for reason codes" help="Each denial is filed under a category (eligibility, authorization, coding and so on) from its reason code. List a code here to file it under the agency’s own category instead of the standard one, for example when a plan uses a code differently.">
          <CategoryMap id="s-cats" disabled={!canEdit} value={values.denialCategoryMap ?? {}} onChange={(v) => set('denialCategoryMap', v)} />
        </Row>
        <Row id="s-return" label="Return an overpayment within" help="An overpayment case gets a return-by date this many days after it was identified. It starts at 60 days. Set it shorter if a contract says so.">
          <InputNumber id="s-return" disabled={!canEdit} min={1} max={365} precision={0} suffix="days" value={values.overpaymentReturnDays} onChange={number('overpaymentReturnDays', 60)} />
        </Row>
      </Card>

      {canEdit && (
        <div className="bl-set-savebar">
          <span className="bl-grow">{changed.length ? `${changed.length} unsaved ${changed.length === 1 ? 'change' : 'changes'}` : 'No unsaved changes'}</span>
          <Button disabled={!changed.length || busy} onClick={() => { const { edi: _e, ...rest } = saved; setValues(rest); }}>Undo changes</Button>
          <Button type="primary" disabled={!changed.length} loading={busy} onClick={() => void save()}>Save claim rules</Button>
        </div>
      )}
      <Typography.Text type="secondary" className="bl-hint">These rules belong to your agency only. Every change is kept in the audit trail with the person and the time.</Typography.Text>
    </div>
  );
}

export function SetupClaimSettings({ readOnly }: { readOnly: boolean }) {
  const query = useSettings();
  return <Loaded query={query} rows={10} title="Could not load the claim rules">{(data) => <SettingsForm saved={data.settings} readOnly={readOnly} />}</Loaded>;
}
