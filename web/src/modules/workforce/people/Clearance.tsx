// Cleared to work with members: the answer on the staff page, the override, and the agency's rules (WORK-035 to 043, 080).
// Precedent: the compliance hold on an HHAeXchange or Rippling worker profile: one answer, then each item with what is wrong.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Form, Input, Select, Switch, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../../lib/act';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { DateInput } from '../../../platform/FieldInput';
import { Notice, Status } from '../../../ui/Page';
import { Ask } from '../../programs/Ask';

type Mode = 'block' | 'warn' | 'off';
interface Item { key: string; label: string; mode: Mode; ok: boolean; why: string | null; until: string | null; override: { reason: string; until: string; by: string } | null }
interface Answer { needed: boolean; cleared: boolean; enforced: boolean; mayOverride: boolean; items: Item[] }

/** Where each item is recorded, so that "Not on file" leads to the place that fixes it. */
const WHERE: Record<string, string> = { hipaa: '?tab=training', oig: '/workforce/credentials?tab=screening', sam: '/workforce/credentials?tab=screening', medi_cal: '/workforce/credentials?tab=screening' };

export function ClearanceCard({ userId }: { userId: string }) {
  const q = useQuery({ queryKey: ['staff-clearance', userId], queryFn: () => act<Answer>('get_staff_clearance', { user_id: userId }), retry: false });
  const [allow, setAllow] = useState<Item | null>(null);
  const d = q.data; if (!d?.needed) return null;
  return (
    <Card size="small" title="Cleared to work with members" extra={<Status tone={d.cleared ? 'good' : d.enforced ? 'bad' : 'warn'}>{d.cleared ? 'Yes' : 'No'}</Status>}>
      {!d.enforced && !d.cleared && <Typography.Paragraph type="secondary">Your agency shows this but does not yet enforce it.</Typography.Paragraph>}
      <ul className="wf-clear">
        {d.items.map((i) => (
          <li key={i.key}>
            <span>{i.label}</span>
            <span className="wf-clear-state">
              {i.ok ? <Status tone="good">{i.until ? `Until ${formatDate(i.until)}` : 'On file'}</Status> : i.override ? <Status tone="warn">{`Allowed until ${formatDate(i.override.until)}`}</Status>
                : <Status tone={i.mode === 'block' ? 'bad' : 'warn'}>{i.why}</Status>}
              {i.override && <Typography.Text type="secondary">{i.override.by}: {i.override.reason}</Typography.Text>}
              {!i.ok && !i.override && d.mayOverride && <Link to={WHERE[i.key] ?? '?tab=credentials'} aria-label={`Record: ${i.label}`}>Record</Link>}
              {!i.ok && !i.override && d.mayOverride && <Button type="link" size="small" onClick={() => setAllow(i)}>Allow for a time</Button>}
            </span>
          </li>
        ))}
      </ul>
      {allow && (
        <Ask title={`Allow without: ${allow.label}`} ok="Allow" done="Override recorded" onClose={() => setAllow(null)}
          run={(v) => api('/api/o/clearance_override', { json: { user_id: userId, item: allow.key, reason: v.reason, ends_on: v.ends_on } })}>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
          <Form.Item name="ends_on" label="Ends on" rules={[{ required: true, message: 'End date is required.' }]}><DateInput /></Form.Item>
        </Ask>
      )}
    </Card>
  );
}

/** For the staff list: who is cleared, among the people the reader may see. */
export function useClearanceList() {
  return useQuery({ queryKey: ['staff-clearance', 'list'], queryFn: () => act<{ enforced: boolean; blocked: string[] | null; people: Array<{ user_id: string; cleared: boolean; missing: number }> }>('list_staff_clearance', {}), retry: false });
}

/** Until an administrator enforces clearance, the staff list says who it would stop, and turns it on. */
export function EnforceNotice() {
  const list = useClearanceList(); const { message, modal } = App.useApp(); const client = useQueryClient();
  const blocked = list.data?.blocked; if (!blocked) return null;
  const who = blocked.length === 1 ? '1 person' : `${blocked.length} people`;
  const turnOn = async () => {
    try { const r = await act<Rules>('get_clearance_rules', {}); await act('set_clearance_rules', { on: true, roles: r.roles, modes: r.modes }); await client.invalidateQueries(); void message.success('Clearance is enforced'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  return <Notice of={[{ tone: blocked.length ? 'warn' : 'info', title: blocked.length ? `Staff clearance is not enforced. It would stop ${who} from seeing members.` : 'Staff clearance is not enforced. Everyone who needs it is cleared.', why: blocked.length ? blocked.join(', ') : undefined,
    action: <Button onClick={() => modal.confirm({ title: 'Enforce clearance?', content: blocked.length ? `${who} will lose access to member records until what is missing is on file or an override is approved: ${blocked.join(', ')}.` : 'A new hire will not see members until cleared.', okText: 'Enforce', onOk: turnOn })}>Enforce clearance</Button> }]} />;
}

interface Rules { on: boolean; roles: string[]; modes: Record<string, Mode>; items: Array<{ key: string; label: string; roles: string[] | null }>; roleChoices: Array<{ key: string; name: string }> }

export function ClearanceRules() {
  const q = useQuery({ queryKey: ['clearance-rules'], queryFn: () => act<Rules>('get_clearance_rules', {}), retry: false });
  const { message, modal } = App.useApp(); const client = useQueryClient(); const [draft, setDraft] = useState<Partial<Rules>>({}); const [busy, setBusy] = useState(false);
  if (!q.data) return null;
  const v = { ...q.data, ...draft };
  const save = async () => {
    setBusy(true);
    try { await act('set_clearance_rules', { on: v.on, roles: v.roles, modes: v.modes }); await client.invalidateQueries(); setDraft({}); void message.success('Saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  return (
    <Card size="small" title="Clearance to work with members">
      <label className="wf-clear-on"><Switch checked={v.on} onChange={(on) => setDraft({ ...draft, on })} aria-label="Enforce clearance" /><span>Enforce: a person who is not cleared cannot be assigned members or open their records</span></label>
      <Typography.Paragraph type="secondary">These requirements are a starting list. No health plan has confirmed them.</Typography.Paragraph>
      <Typography.Text strong>Roles that need clearance</Typography.Text>
      <Checkbox.Group className="wf-clear-roles" value={v.roles} onChange={(roles) => setDraft({ ...draft, roles: roles as string[] })} options={v.roleChoices.map((r) => ({ value: r.key, label: r.name }))} />
      <ul className="wf-clear">
        {v.items.map((i) => (
          <li key={i.key}>
            <span>{i.label}</span>
            <Select aria-label={`If ${i.label} is missing`} value={v.modes[i.key]} onChange={(m) => setDraft({ ...draft, modes: { ...v.modes, [i.key]: m } })} popupMatchSelectWidth={false}
              options={[{ value: 'block', label: 'Blocks' }, { value: 'warn', label: 'Warns' }, { value: 'off', label: 'Not asked' }]} />
          </li>
        ))}
      </ul>
      <Button type="primary" loading={busy} disabled={!Object.keys(draft).length}
        onClick={() => (v.on && !q.data.on ? modal.confirm({ title: 'Enforce clearance?', content: 'People in these roles who miss a blocking requirement lose access to member records until it is on file or an override is approved.', okText: 'Enforce', onOk: save }) : void save())}>Save rules</Button>
    </Card>
  );
}
