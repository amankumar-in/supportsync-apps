// Which eligibility checks run by themselves, when payers may be asked, how long an answer counts, and what is asked of whom.
import { App, Button, Checkbox, Drawer, Form, InputNumber, Select, type FormInstance, Input } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { UserInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { Notice, Section } from '../../ui/Page';
import { act } from '../cards/data';
import { newKey, useEligibilityOptions } from './data';
import { errorText } from './shared';

/** Loss of coverage, a change of plan and payers that disagree always need a decision. */
const QUIET = ['coverage_end_date', 'regained_coverage', 'new_other_coverage', 'medicare_started', 'medicare_ended', 'share_of_cost', 'details', 'not_verified', 'plan_file_ended', 'plan_file_new'];
const clock = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`; const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: h, label: clock(h) }));
const EVERY = [{ value: 'none', label: 'No separate schedule' }, { value: 'daily', label: 'Every day' }, { value: 'weekly', label: 'Every week' }, { value: 'monthly', label: 'Every month' }, { value: 'before_visit', label: 'Before a visit' }];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((label, value) => ({ value, label }));
interface RuleForm { id?: string; payer_id?: string; program_id?: string | null; every?: string; day?: number | null; days_before?: number | null; hour?: number; interval_days?: number | null; on?: boolean }
const need = (label: string) => [{ required: true, message: `${label} is required.` }];

function Rule({ at, form, payers, programs, onRemove }: { at: number; form: FormInstance; payers: Array<{ id: string; name: string }>; programs: Array<{ id: string; name: string }>; onRemove: () => void }) {
  const every = Form.useWatch(['rules', at, 'every'], form) as string | undefined;
  return (
    <div className="elig-rule">
      <div className="elig-two">
        <Form.Item name={[at, 'payer_id']} label="Payer" rules={need('Payer')}><Select showSearch={{ optionFilterProp: 'label' }} options={payers.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
        <Form.Item name={[at, 'program_id']} label="Program"><Select allowClear placeholder="Every program" options={programs.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
        <Form.Item name={[at, 'every']} label="How often" rules={need('How often')}><Select options={EVERY} /></Form.Item>
        {every === 'weekly' && <Form.Item name={[at, 'day']} label="Day of the week" rules={need('Day of the week')}><Select options={WEEKDAYS} /></Form.Item>}
        {every === 'monthly' && <Form.Item name={[at, 'day']} label="Day of the month" rules={need('Day of the month')}><InputNumber min={1} max={28} precision={0} className="ss-full" /></Form.Item>}
        {every === 'before_visit' && <Form.Item name={[at, 'days_before']} label="Business days before the visit" rules={need('Business days')}><InputNumber min={1} max={14} precision={0} className="ss-full" /></Form.Item>}
        {every && every !== 'none' && <Form.Item name={[at, 'hour']} label="Start at" rules={need('Start at')}><Select options={HOURS} /></Form.Item>}
        <Form.Item name={[at, 'interval_days']} label="A check is good for"><InputNumber min={1} max={365} precision={0} suffix="days" placeholder="Default" className="ss-full" /></Form.Item>
      </div>
      <div className="l-mid l-flex l-between"><Form.Item name={[at, 'on']} valuePropName="checked" noStyle><Checkbox>Rule is on</Checkbox></Form.Item><Button type="text" danger onClick={onRemove}>Remove rule</Button></div>
    </div>
  );
}

export function EligibilitySettings({ onClose }: { onClose: () => void }) {
  const { message } = App.useApp(); const { refresh, picklist, meta } = useMeta(); const client = useQueryClient(); const options = useEligibilityOptions(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const before = Form.useWatch('before', form) as boolean | undefined; const monthly = Form.useWatch('monthly', form) as boolean | undefined; const limited = Form.useWatch('limited', form) as boolean | undefined; const s = options.data?.settings; if (!s) return null;
  const save = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try {
      await act('save_eligibility_settings', { recheck_days: v.recheck_days, medicare_number_lookup: v.medicare_number === true, monthly_recheck: v.monthly === true, ...(v.monthly ? { monthly_day: v.monthly_day } : {}), appointment_days: v.before ? v.days : null, run_hour: v.run_hour, not_eligible_report: String(v.not_eligible_report ?? '').trim() || null, fresh_days: v.fresh_days, per_minute: v.per_minute, ask_from: v.limited ? v.ask_from : null, ask_to: v.limited ? (v.ask_to as number) || 24 : null, duplicate_minutes: v.duplicate_minutes, timeout_seconds: v.timeout_seconds, answer_hours: v.answer_hours, service_types: v.service_types, fallback_assignee_id: v.assignee ?? null, quiet_kinds: v.quiet ?? [], aging_days: v.aging, notify_ids: v.also ?? [], recheck_rules: ((v.rules ?? []) as RuleForm[]).map((r) => ({ id: r.id ?? newKey(), payer_id: r.payer_id, program_id: r.program_id ?? null, every: r.every, day: r.every === 'weekly' || r.every === 'monthly' ? r.day ?? null : null, days_before: r.every === 'before_visit' ? r.days_before ?? null : null, hour: r.hour ?? s.runHour, interval_days: r.interval_days ?? null, on: r.on !== false })) });
      void message.success('Settings saved'); void client.invalidateQueries({ queryKey: ['eligibility'] }); void options.refetch(); void refresh(); onClose();
    } catch (e) { setProblem(errorText(e, 'The settings were not saved.')); } finally { setBusy(false); }
  };
  const days = <InputNumber min={1} max={365} precision={0} suffix="days" className="ss-full" />;
  return (
    <Drawer open title="Eligibility settings" onClose={onClose} size={640} destroyOnHidden footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save settings</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)} initialValues={{ recheck_days: s.recheckDays, medicare_number: s.medicareNumberLookup === true, not_eligible_report: s.notEligibleReport ?? '', monthly: s.monthlyRecheck, monthly_day: s.monthlyDay, before: s.appointmentDays !== null, days: s.appointmentDays ?? 2, run_hour: s.runHour, fresh_days: s.freshDays, per_minute: s.perMinute, limited: s.askFrom !== null || s.askTo !== null, ask_from: s.askFrom ?? 6, ask_to: (s.askTo ?? 20) % 24, duplicate_minutes: s.duplicateMinutes, timeout_seconds: s.timeoutSeconds, answer_hours: s.answerHours, service_types: s.defaultServiceTypes, assignee: s.fallbackAssigneeId ?? undefined, quiet: s.quietKinds, aging: s.agingDays, also: s.notifyIds, rules: (options.data?.rules ?? []).map((r) => ({ id: r.id, payer_id: r.payerId, program_id: r.programId ?? undefined, every: r.every, day: r.day, days_before: r.daysBefore, hour: r.hour, interval_days: r.intervalDays, on: r.on })) }}>
        <Section title="Automatic checks">
          <Form.Item name="monthly" valuePropName="checked"><Checkbox>Every active member, once a month</Checkbox></Form.Item>{monthly && <Form.Item name="monthly_day" label="Day of the month" rules={need('Day of the month')}><InputNumber min={1} max={28} precision={0} className="ss-full" /></Form.Item>}
          <Form.Item name="before" valuePropName="checked"><Checkbox>Members with an upcoming appointment, every day</Checkbox></Form.Item>{before && <Form.Item name="days" label="Business days before the appointment" rules={need('Business days')}><InputNumber min={1} max={14} precision={0} className="ss-full" /></Form.Item>}
          <div className="elig-two"><Form.Item name="run_hour" label="Start at" rules={need('Start at')}><Select options={HOURS} /></Form.Item><Form.Item name="fresh_days" label="Skip members checked in the last" rules={need('Days')}><InputNumber min={1} max={31} precision={0} suffix="days" className="ss-full" /></Form.Item></div>
        </Section>
        <Section title="Payer and program rules">
          <Form.List name="rules">{(fields, { add, remove }) => (<>
            {fields.map((field) => <Rule key={field.key} at={field.name} form={form} payers={options.data?.payers ?? []} programs={options.data?.programs ?? []} onRemove={() => remove(field.name)} />)}
            <Button onClick={() => add({ every: 'monthly', day: 1, hour: s.runHour, on: true })}>Add rule</Button>
          </>)}</Form.List>
        </Section>
        <Section title="Payer request limits">
          <Form.Item name="service_types" label="Service types" rules={need('Service types')}><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={(options.data?.serviceTypes ?? []).map((x) => ({ value: x.value, label: `${x.value} ${x.label}` }))} /></Form.Item>
          <div className="elig-two">
            <Form.Item name="recheck_days" label="A check is good for" rules={need('Days')}>{days}</Form.Item><Form.Item name="duplicate_minutes" label="Reuse a result for" rules={need('Minutes')}><InputNumber min={0} max={240} precision={0} suffix="minutes" className="ss-full" /></Form.Item>
            <Form.Item name="timeout_seconds" label="Wait for an answer" rules={need('Seconds')}><InputNumber min={5} max={60} precision={0} suffix="seconds" className="ss-full" /></Form.Item><Form.Item name="per_minute" label="Maximum checks per payer per minute" rules={need('Checks per minute')}><InputNumber min={1} max={600} precision={0} className="ss-full" /></Form.Item>
            <Form.Item name="answer_hours" label="Tell billing about a batch file with no answer after" rules={need('Hours')}><InputNumber min={1} max={240} precision={0} suffix="hours" className="ss-full" /></Form.Item>
          </div>
          <Form.Item name="limited" valuePropName="checked"><Checkbox>Run batches only during certain hours</Checkbox></Form.Item>{limited && <div className="elig-two"><Form.Item name="ask_from" label="From" rules={need('From')}><Select options={HOURS} /></Form.Item><Form.Item name="ask_to" label="Until" rules={need('Until')}><Select options={HOURS} /></Form.Item></div>}
        </Section>
        <Section title="Medicare numbers">
          <Form.Item name="medicare_number" valuePropName="checked" extra="Uses the member’s name, date of birth and Social Security number, which isn’t saved. Works only if your clearinghouse offers it."><Checkbox>Let permitted staff look up Medicare numbers</Checkbox></Form.Item>
        </Section>
        <Section title="Referrals that are not eligible">
          <Form.Item name="not_eligible_report" label="What to report to the plan"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} placeholder="Not confirmed" /></Form.Item>
        </Section>
        <Section title="Coverage changes">
          <Form.Item name="quiet" label="Changes that need no decision"><Select mode="multiple" allowClear showSearch={searchBox(QUIET.length)} options={(picklist('coverage_change_kind')?.options ?? []).filter((o) => QUIET.includes(o.value)).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item name="also" label="Also notify about lost coverage and new plans"><Select mode="multiple" allowClear showSearch={{ optionFilterProp: 'label' }} options={meta.people.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
          <Form.Item name="assignee" label="Follow-up tasks without a care manager go to"><UserInput /></Form.Item><Form.Item name="aging" label="Escalate an open change after" rules={need('Days')}><InputNumber min={1} max={30} precision={0} suffix="days" className="ss-full" /></Form.Item>
        </Section>
      </Form>
    </Drawer>
  );
}
