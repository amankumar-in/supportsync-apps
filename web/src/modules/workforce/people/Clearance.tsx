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
import { Notice, Status, Section } from '../../../ui/Page';
import { Ask } from '../../programs/Ask';
import { Why } from '../../../platform/Why';

type Mode = 'block' | 'warn' | 'off';
interface Item { key: string; label: string; mode: Mode; ok: boolean; why: string | null; until: string | null; late?: boolean; override: { reason: string; until: string; by: string } | null }
interface Answer { needed: boolean; cleared: boolean; enforced: boolean; mayOverride: boolean; recordedBy: string | null; canTake: boolean; items: Item[] }

const LISTS = ['oig', 'sam', 'medi_cal'];
/** What a met item says, and what the way to record a missing one is called. */
const met = (key: string, until: string | null) => (until ? `${LISTS.includes(key) ? 'Current through' : 'Expires'} ${formatDate(until)}` : key === 'hipaa' ? 'Completed' : 'On file');
const record = (key: string) => (LISTS.includes(key) ? 'Record check' : key === 'hipaa' ? 'Record completion' : 'Add');
/** Where each item is recorded, so that "Not on file" leads to the place that fixes it. */
const CREDENTIAL: Record<string, string> = { background: 'background_check', fingerprint: 'fingerprint_clearance', tb: 'tb_test', license: 'professional_license', confidentiality: 'confidentiality_agreement', encryption: 'device_encryption' };
const LIST: Record<string, string> = { oig: 'oig_leie', sam: 'sam', medi_cal: 'medi_cal_suspended' };
/** The form opens for this person with the item chosen: nobody looks for the person or the type again. */
const where = (key: string, userId: string) => (key === 'hipaa' ? '?tab=training' : LIST[key] ? `/workforce/credentials?tab=screening&person=${encodeURIComponent(userId)}&list=${LIST[key]}` : CREDENTIAL[key] ? `?tab=credentials&add=${CREDENTIAL[key]}` : '?tab=credentials');

export function ClearanceCard({ userId }: { userId: string }) {
  const q = useQuery({ queryKey: ['staff-clearance', userId], queryFn: () => act<Answer>('get_staff_clearance', { user_id: userId }), retry: false });
  const [allow, setAllow] = useState<Item | null>(null); const [all, setAll] = useState(false);
  const d = q.data; if (!d?.needed) return null;
  return (
    <Card size="small" title="Clearance to work with members" extra={<Status tone={d.cleared ? 'good' : d.enforced ? 'bad' : 'warn'}>{d.cleared ? 'Cleared' : 'Not cleared'}</Status>}>
      {!d.enforced && !d.cleared && <Typography.Paragraph type="secondary">Your agency shows this but does not yet enforce it.</Typography.Paragraph>}
      {d.enforced && !d.cleared && <Typography.Paragraph>Cannot be assigned members or open member records until cleared.</Typography.Paragraph>}
      <ul className="wf-clear">
        {d.items.map((i) => (
          <li key={i.key}>
            <span>{i.label}</span>
            <span className="l-mid l-flex l-wrap l-g8">
              {i.ok && i.late && i.until ? <Status tone="warn">{`Recheck overdue since ${formatDate(i.until)}`}</Status> : i.ok ? <Status tone="good">{met(i.key, i.until)}</Status> : i.override ? <Status tone="warn">{`Override until ${formatDate(i.override.until)}`}</Status>
                : <Status tone={i.mode === 'block' ? 'bad' : 'warn'}>{i.why}</Status>}
              {i.override && <Typography.Text type="secondary">{i.override.by}: {i.override.reason}</Typography.Text>}
              {!i.ok && !i.override && !d.mayOverride && (i.key === 'hipaa' && d.canTake ? <Link to="/workforce/training">Take the training</Link>
                : <Typography.Text type="secondary">{`Ask ${d.recordedBy ?? 'your administrator'} to ${i.key === 'hipaa' ? 'assign the course or record it' : 'record it'}`}</Typography.Text>)}
              {!i.ok && !i.override && <Why rule={`clearance.${i.key}`} />}{!i.ok && !i.override && d.mayOverride && <Link to={where(i.key, userId)} aria-label={`${record(i.key)}: ${i.label}`}>{record(i.key)}</Link>}
              {!i.ok && !i.override && d.mayOverride && <Button type="link" size="small" onClick={() => setAllow(i)}>Temporary override</Button>}
            </span>
          </li>
        ))}
      </ul>
      {d.mayOverride && d.items.filter((i) => i.mode === 'block' && !i.ok && !i.override).length > 1 && <Button onClick={() => setAll(true)}>Override everything missing</Button>}
      {all && (
        <Ask title="Temporary override: everything missing" ok="Save override" done="Override recorded" onClose={() => setAll(false)}
          run={(v) => act('override_staff_clearance', { user_id: userId, reason: v.reason, ends_on: v.ends_on })}>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
          <Form.Item name="ends_on" label="Ends on" rules={[{ required: true, message: 'End date is required.' }]}><DateInput /></Form.Item>
        </Ask>
      )}
      {allow && (
        <Ask title={`Temporary override: ${allow.label}`} ok="Save override" done="Override recorded" onClose={() => setAllow(null)}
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
    <Section title="Clearance to work with members" extra={<Status tone="warn">Not confirmed</Status>}>
      <label className="l-mid l-flex l-g8 l-mb8"><Switch checked={v.on} onChange={(on) => setDraft({ ...draft, on })} aria-label="Enforce clearance" /><span>Enforce clearance</span></label>
      <Typography.Paragraph type="secondary">Staff who are not cleared cannot be assigned members or open member records. The roles and requirements here are a starting list: check them against your contracts.</Typography.Paragraph>
      <Typography.Text strong>Roles that need clearance</Typography.Text>
      <Checkbox.Group className="wf-clear-roles" value={v.roles} onChange={(roles) => setDraft({ ...draft, roles: roles as string[] })} options={v.roleChoices.map((r) => ({ value: r.key, label: r.name }))} />
      <ul className="wf-clear">
        <li><Typography.Text type="secondary">Requirement</Typography.Text><Typography.Text type="secondary">If missing</Typography.Text></li>
        {v.items.map((i) => (
          <li key={i.key}>
            <span>{i.label}{i.roles && <Typography.Text type="secondary"> (clinicians only)</Typography.Text>}{i.key === 'encryption' && <Typography.Text type="secondary"> (only staff who use their own)</Typography.Text>}</span>
            <Select aria-label={`If ${i.label} is missing`} value={v.modes[i.key]} onChange={(m) => setDraft({ ...draft, modes: { ...v.modes, [i.key]: m } })} popupMatchSelectWidth={false}
              options={[{ value: 'block', label: 'Blocks' }, { value: 'warn', label: 'Warns' }, { value: 'off', label: 'Not required' }]} />
          </li>
        ))}
      </ul>
      <Button type="primary" loading={busy} disabled={!Object.keys(draft).length}
        onClick={() => (v.on && !q.data.on ? modal.confirm({ title: 'Enforce clearance?', content: 'People in these roles who miss a blocking requirement lose access to member records until it is on file or an override is approved.', okText: 'Enforce', onOk: save }) : void save())}>Save rules</Button>
    </Section>
  );
}
