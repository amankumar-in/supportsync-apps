// When owners of deliverables are reminded: a section of Funding sources and cost codes.
import { App, Button, Form, Select } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { Facts, Notice, Section } from '../../../ui/Page';
import { fundingPut, useFunding, useFundingRefresh, type FundingSettings } from './data';
import { FormDialog, Loaded } from './shared';


/** The reminder days stand as a section on Funding sources and cost codes, for whoever sees grants. */
export function Reminders() {
  const { can } = useMeta(); const query = useFunding<{ settings: FundingSettings; can_edit: boolean }>(['settings'], '/settings', can('grant.view'));
  if (!can('grant.view')) return null;
  // A fault is told in the section, with a way to try again: a section that vanished would read as "no reminders".
  if (!query.data) return <Section title="Deliverable reminders"><Loaded query={query} rows={2} title="Could not load the reminder days">{() => null}</Loaded></Section>;
  return <Days s={query.data.settings} canEdit={query.data.can_edit} />;
}

function Days({ s, canEdit }: { s: FundingSettings; canEdit: boolean }) {
  const { message } = App.useApp(); const refresh = useFundingRefresh(); const [open, setOpen] = useState(false); const words = s.reminderDays.length ? `${s.reminderDays.join(', ')} days before it is due` : 'Off';
  const save = async (v: { reminderDays?: string[] }) => { await fundingPut('/settings', { budgetAlertPercent: s.budgetAlertPercent ?? null, budgetAlertConfirmed: Boolean(s.budgetAlertConfirmed), reminderDays: (v.reminderDays ?? []).map(Number), reminderDaysConfirmed: true }); message.success('Reminders saved'); refresh(); };
  return <>
    <Notice of={[canEdit && !s.reminderDaysConfirmed && { tone: 'warn', title: 'The reminder days are not confirmed yet', why: 'They are a starting value until your agency saves its own.', action: <Button size="small" onClick={() => setOpen(true)}>Set reminder days</Button> }]} />
    <Section title="Deliverable reminders" extra={canEdit && s.reminderDaysConfirmed && <Button onClick={() => setOpen(true)}>Change</Button>}><Facts items={[['Owner of a deliverable is reminded', words]]} /></Section>
    {open && <FormDialog<{ reminderDays?: string[] }> title="Set reminder days" ok="Save reminders" initial={{ reminderDays: s.reminderDays.map(String) }} onClose={() => setOpen(false)} onSave={save}>
      <Form.Item name="reminderDays" label="Days before it is due" extra="Press Enter after each number. Leave empty to turn reminders off." rules={[{ validator: async (_, v: string[] = []) => { if (v.some((x) => !/^\d{1,3}$/.test(x))) throw new Error('Enter whole days, such as 14.'); } }]}><Select mode="tags" tokenSeparators={[',', ' ']} open={false} /></Form.Item></FormDialog>}
  </>;
}
