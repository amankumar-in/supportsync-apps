// Which eligibility checks run by themselves, when payers may be asked, how long an answer counts, and what is asked of whom.
import { App, Button, Checkbox, Drawer, Form, InputNumber, Select } from 'antd';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { UserInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { Notice, Section } from '../../ui/Page';
import { act } from '../cards/data';
import { useEligibilityOptions } from './data';
import { errorText } from './shared';

/** Loss of coverage, a change of plan and payers that disagree always need a decision. */
const QUIET = ['coverage_end_date', 'regained_coverage', 'new_other_coverage', 'medicare_started', 'medicare_ended', 'share_of_cost', 'details', 'not_verified', 'plan_file_ended'];
const clock = (h: number) => `${h % 12 || 12} ${h % 24 < 12 ? 'AM' : 'PM'}`; const HOURS = Array.from({ length: 24 }, (_, h) => ({ value: h, label: clock(h) }));
const need = (label: string) => [{ required: true, message: `${label} is required.` }];

export function EligibilitySettings({ onClose }: { onClose: () => void }) {
  const { message } = App.useApp(); const { refresh, picklist, meta } = useMeta(); const client = useQueryClient(); const options = useEligibilityOptions(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const before = Form.useWatch('before', form) as boolean | undefined; const monthly = Form.useWatch('monthly', form) as boolean | undefined; const limited = Form.useWatch('limited', form) as boolean | undefined; const s = options.data?.settings; if (!s) return null;
  const save = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try {
      await act('save_eligibility_settings', { recheck_days: v.recheck_days, monthly_recheck: v.monthly === true, ...(v.monthly ? { monthly_day: v.monthly_day } : {}), appointment_days: v.before ? v.days : null, run_hour: v.run_hour, fresh_days: v.fresh_days, per_minute: v.per_minute, ask_from: v.limited ? v.ask_from : null, ask_to: v.limited ? (v.ask_to as number) || 24 : null, duplicate_minutes: v.duplicate_minutes, timeout_seconds: v.timeout_seconds, service_types: v.service_types, fallback_assignee_id: v.assignee ?? null, quiet_kinds: v.quiet ?? [], aging_days: v.aging, notify_ids: v.also ?? [] });
      void message.success('Settings saved'); void client.invalidateQueries({ queryKey: ['eligibility'] }); void options.refetch(); void refresh(); onClose();
    } catch (e) { setProblem(errorText(e, 'The settings were not saved.')); } finally { setBusy(false); }
  };
  const days = <InputNumber min={1} max={365} precision={0} suffix="days" className="ss-full" />;
  return (
    <Drawer open title="Eligibility settings" onClose={onClose} size={640} destroyOnHidden footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save settings</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" requiredMark={false} onFinish={(v) => void save(v)} initialValues={{ recheck_days: s.recheckDays, monthly: s.monthlyRecheck, monthly_day: s.monthlyDay, before: s.appointmentDays !== null, days: s.appointmentDays ?? 2, run_hour: s.runHour, fresh_days: s.freshDays, per_minute: s.perMinute, limited: s.askFrom !== null || s.askTo !== null, ask_from: s.askFrom ?? 6, ask_to: (s.askTo ?? 20) % 24, duplicate_minutes: s.duplicateMinutes, timeout_seconds: s.timeoutSeconds, service_types: s.defaultServiceTypes, assignee: s.fallbackAssigneeId ?? undefined, quiet: s.quietKinds, aging: s.agingDays, also: s.notifyIds }}>
        <Section title="Automatic checks">
          <Form.Item name="monthly" valuePropName="checked"><Checkbox>Every active member, once a month</Checkbox></Form.Item>{monthly && <Form.Item name="monthly_day" label="Day of the month" rules={need('Day of the month')}><InputNumber min={1} max={28} precision={0} className="ss-full" /></Form.Item>}
          <Form.Item name="before" valuePropName="checked"><Checkbox>Members with an upcoming appointment, every day</Checkbox></Form.Item>{before && <Form.Item name="days" label="Business days before the appointment" rules={need('Business days')}><InputNumber min={1} max={14} precision={0} className="ss-full" /></Form.Item>}
          <div className="elig-two"><Form.Item name="run_hour" label="Start at" rules={need('Start at')}><Select options={HOURS} /></Form.Item><Form.Item name="fresh_days" label="Skip a member answered within" rules={need('Days')}><InputNumber min={1} max={31} precision={0} suffix="days" className="ss-full" /></Form.Item></div>
        </Section>
        <Section title="Asking payers">
          <Form.Item name="service_types" label="Service types" rules={need('Service types')}><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={(options.data?.serviceTypes ?? []).map((x) => ({ value: x.value, label: `${x.value} ${x.label}` }))} /></Form.Item>
          <div className="elig-two">
            <Form.Item name="recheck_days" label="A check counts for" rules={need('Days')}>{days}</Form.Item><Form.Item name="duplicate_minutes" label="Show the same answer again for" rules={need('Minutes')}><InputNumber min={0} max={240} precision={0} suffix="minutes" className="ss-full" /></Form.Item>
            <Form.Item name="timeout_seconds" label="Wait for an answer" rules={need('Seconds')}><InputNumber min={5} max={60} precision={0} suffix="seconds" className="ss-full" /></Form.Item><Form.Item name="per_minute" label="Most checks per payer and minute" rules={need('Checks per minute')}><InputNumber min={1} max={600} precision={0} className="ss-full" /></Form.Item>
          </div>
          <Form.Item name="limited" valuePropName="checked"><Checkbox>Runs ask payers only at certain hours</Checkbox></Form.Item>{limited && <div className="elig-two"><Form.Item name="ask_from" label="From" rules={need('From')}><Select options={HOURS} /></Form.Item><Form.Item name="ask_to" label="Until" rules={need('Until')}><Select options={HOURS} /></Form.Item></div>}
        </Section>
        <Section title="Coverage changes">
          <Form.Item name="quiet" label="Changes that need no decision"><Select mode="multiple" allowClear showSearch={searchBox(QUIET.length)} options={(picklist('coverage_change_kind')?.options ?? []).filter((o) => QUIET.includes(o.value)).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
          <Form.Item name="also" label="Also tell about lost coverage and a new plan"><Select mode="multiple" allowClear showSearch={{ optionFilterProp: 'label' }} options={meta.people.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
          <Form.Item name="assignee" label="Follow-up tasks without a care manager go to"><UserInput /></Form.Item><Form.Item name="aging" label="Escalate an open change after" rules={need('Days')}><InputNumber min={1} max={30} precision={0} suffix="days" className="ss-full" /></Form.Item>
        </Section>
      </Form>
    </Drawer>
  );
}
