// When owners of deliverables are reminded, and the list of sources that time, expenses and services are coded to.
import { App, Button, Form, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { Facts, Head, Notice, Page, Section } from '../../../ui/Page';
import { fundingPaths, fundingPut, useFunding, useFundingRefresh, type FundingSettings } from './data';
import { FormDialog, Loaded, NoAccess } from './shared';


export function SettingsPage() {
  const { can } = useMeta(); const allowed = can('grant.view'); const query = useFunding<{ settings: FundingSettings; can_edit: boolean }>(['settings'], '/settings', allowed);
  if (!allowed) return <Page><NoAccess what="see funding settings" /></Page>;
  return <Page><Head title="Funding settings" back={{ to: fundingPaths.home, label: 'Grants' }} /><Loaded query={query} rows={5} title="Could not load funding settings">{(d) => <><Reminders s={d.settings} canEdit={d.can_edit} /><Link to="/funding/sources">Funding sources and cost codes</Link></>}</Loaded></Page>;
}

function Reminders({ s, canEdit }: { s: FundingSettings; canEdit: boolean }) {
  const { message } = App.useApp(); const refresh = useFundingRefresh(); const [open, setOpen] = useState(false); const words = s.reminderDays.length ? `${s.reminderDays.join(', ')} days before it is due` : 'Off';
  const save = async (v: { reminderDays?: string[] }) => { await fundingPut('/settings', { budgetAlertPercent: s.budgetAlertPercent ?? null, budgetAlertConfirmed: Boolean(s.budgetAlertConfirmed), reminderDays: (v.reminderDays ?? []).map(Number), reminderDaysConfirmed: true }); message.success('Reminders saved'); refresh(); };
  return <>
    <Notice of={[canEdit && !s.reminderDaysConfirmed && { tone: 'warn', title: 'The reminder days are not confirmed yet', why: 'They are a starting value until your agency saves its own.', action: <Button size="small" onClick={() => setOpen(true)}>Set reminder days</Button> }]} />
    <Section title="Reminders" extra={canEdit && s.reminderDaysConfirmed && <Button onClick={() => setOpen(true)}>Change</Button>}><Facts items={[['Owner of a deliverable is reminded', words]]} /></Section>
    {open && <FormDialog<{ reminderDays?: string[] }> title="Set reminder days" ok="Save reminders" initial={{ reminderDays: s.reminderDays.map(String) }} onClose={() => setOpen(false)} onSave={save}>
      <Form.Item name="reminderDays" label="Days before it is due" extra="Press Enter after each number. Leave empty to turn reminders off." rules={[{ validator: async (_, v: string[] = []) => { if (v.some((x) => !/^\d{1,3}$/.test(x))) throw new Error('Enter whole days, such as 14.'); } }]}><Select mode="tags" tokenSeparators={[',', ' ']} open={false} /></Form.Item></FormDialog>}
  </>;
}
