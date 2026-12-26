// The people around a member, each written once: household, family and helpers with what staff may tell them, supports from
// outside, and members this person is a helper for (MEMB-049, 050, 066, 025). Precedent: Epic family and support view,
// drawn here as a tree so that it reads the same on a phone.
import { CallCareTeam, type TeamContact } from '../clinical/CareTeamContact';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Alert, Button, Checkbox, Dropdown, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { act } from '../../lib/act';
import { api } from '../../lib/api';
import { formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput, PicklistInput } from '../../platform/FieldInput';
import { RecordForm } from '../../platform/RecordForm';
import { Icon } from '../../ui/Icon';
import { Nothing, Section, Status } from '../../ui/Page';

interface Person {
  id: string; name: string; relationship: string | null; phone: string | null; memberId: string | null; household: boolean; tags: string[]; outsideHold: string | boolean;
  told: { words: string; basis: 'consent' | 'authority' | 'emergency' | 'none' } | null; access: 'on' | 'waiting' | null;
}
interface Around {
  people: Person[]; hold: boolean;
  outside: Array<{ id: string; name: string; role: string | null; organization: string | null; organization_id: string | null; phone: string | null }>;
  helperFor: Array<{ id: string; memberId: string; name: string; relationship: string | null }>;
}

const useRelationships = (memberId: string) => useQuery({ queryKey: ['relationships', memberId], queryFn: () => api<Around>('/api/actions/list_member_relationships', { json: { member_id: memberId } }) });

/** The tag is the website access; the line under it is whether staff may talk with them. The two are separate. */
function PersonNode({ p }: { p: Person }) {
  return (
    <li>
      <span className="rm-head">
        <Link to={`/o/member_contact/${p.id}`}>{p.name}</Link>
        {p.relationship && <span className="rm-rel">{p.relationship}</span>}
        {p.access === 'on' && <Status tone="good">Website access</Status>}
        {p.access === 'waiting' && <Status tone="warn">Website access waiting</Status>}
      </span>
      {(p.phone || p.tags.length > 0 || p.memberId) && (
        <span className="rm-line">
          {p.phone && <a href={`tel:${p.phone}`}>{formatPhone(p.phone)}</a>}
          {p.tags.map((t) => <span key={t}>{t}</span>)}
          {p.memberId && <Link to={`/o/member/${p.memberId}`}>Their member record</Link>}
        </span>
      )}
      {p.told && <span className={p.told.basis === 'none' ? 'rm-line rm-stop' : 'rm-line'}>{p.told.words}</span>}
    </li>
  );
}

const Branch = ({ title, children }: { title: string; children: React.ReactNode }) => <div className="rm-branch"><h3>{title}</h3><ul>{children}</ul></div>;

/** A member who answers for their own bills: their name, numbers and address, filled in to be checked and saved (MEMB-047). */
const ownDetails = (m: RecordRow) => ({ member_id: m.id, is_guarantor: true, is_primary_guarantor: true,
  ...Object.fromEntries(['first_name', 'last_name', 'phone', 'email', 'street', 'unit', 'city', 'state', 'zip'].filter((k) => m[k]).map((k) => [k, m[k]])) });

export function RelationshipsTab({ member }: { member: RecordRow }) {
  const { can } = useMeta();
  const client = useQueryClient();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const q = useRelationships(member.id);
  const [adding, setAdding] = useState<null | 'person' | 'member' | 'household' | 'self'>(null);
  const [busy, setBusy] = useState(false); const [calling, setCalling] = useState<TeamContact | null>(null);
  const [form] = Form.useForm();
  if (q.isPending) return <Skeleton active />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="Family and helpers could not be loaded." action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} />;
  const d = q.data;
  const household = d.people.filter((p) => p.household);
  const others = d.people.filter((p) => !p.household);
  const close = () => { setAdding(null); form.resetFields(); };
  const run = async (name: string) => {
    const values = await form.validateFields();
    setBusy(true);
    try {
      const out = await api<{ id: string; left?: string[] }>(`/api/actions/${name}`, { json: { ...values, member_id: member.id } });
      for (const line of out.left ?? []) void message.info(line);
      close(); void client.invalidateQueries({ queryKey: ['relationships', member.id] });
      if (name === 'add_household_member') navigate(`/o/member/${out.id}`);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  const more = [
    ...(can('member_contact.create') ? [{ key: 'member', label: 'Add a member as family' }, { key: 'self', label: 'Add the member as guarantor' }] : []),
    ...(can('member.create') && can('member_contact.create') ? [{ key: 'household', label: 'Add household member' }] : []),
  ];
  const relationship = (label: string) => <Form.Item name="relationship" label={label} rules={[{ required: true, message: `${label} is required.` }]}><PicklistInput picklist="relationship" /></Form.Item>;
  return (
    <Section
      title="Family and helpers"
      extra={(
        <span className="l-flex l-g8">
          {more.length > 0 && <Dropdown trigger={['click']} menu={{ items: more, onClick: ({ key }) => setAdding(key as 'member') }}><Button icon={<Icon name="more" />} aria-label="More ways to add" /></Dropdown>}
          {can('member_contact.create') && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding('person')}>Add person</Button>}
        </span>
      )}
    >
      {d.people.length + d.outside.length + d.helperFor.length === 0 ? <Nothing title="No family or helpers" /> : (
        <div className="rm-map">
          <span className="rm-center">{String(member.first_name ?? '')} {String(member.last_name ?? '')}</span>
          <div className="rm-branches">
            {household.length > 0 && <Branch title="Lives with">{household.map((p) => <PersonNode key={p.id} p={p} />)}</Branch>}
            {others.length > 0 && <Branch title={household.length ? 'Other family and helpers' : 'Family and helpers'}>{others.map((p) => <PersonNode key={p.id} p={p} />)}</Branch>}
            {d.outside.length > 0 && (
              <Branch title="Outside supports">
                {d.outside.map((o) => (
                  <li key={o.id}>
                    <span className="rm-head"><Link to={`/o/care_team_member/${o.id}`}>{o.name}</Link>{o.role && <span className="rm-rel">{o.role}</span>}</span>
                    {(o.organization || o.phone) && <span className="rm-line">{o.organization && <span>{o.organization}</span>}{o.phone && <a href={`tel:${o.phone}`}>{formatPhone(o.phone)}</a>}</span>}
                    <Button type="link" size="small" onClick={() => setCalling(o)}>Log call</Button>
                  </li>
                ))}
              </Branch>
            )}
            {d.helperFor.length > 0 && (
              <Branch title="Is a helper for">
                {d.helperFor.map((h) => (
                  <li key={h.id}><span className="rm-head"><Link to={`/o/member/${h.memberId}`}>{h.name}</Link>{h.relationship && <span className="rm-rel">{String(member.first_name ?? 'This member')} is their {h.relationship.toLowerCase()}</span>}</span></li>
                ))}
              </Branch>
            )}
          </div>
        </div>
      )}
      {calling && <CallCareTeam person={calling} memberId={member.id} onClose={() => setCalling(null)} />}
      {(adding === 'person' || adding === 'self') && <RecordForm object="member_contact" open defaults={adding === 'self' ? ownDetails(member) : { member_id: member.id }} title={adding === 'self' ? 'Add the member as guarantor' : 'Add family or helper'} onClose={close} onSaved={() => { close(); void client.invalidateQueries({ queryKey: ['relationships', member.id] }); }} />}
      <Modal open={adding === 'member'} title="Add a member as family" okText="Add" confirmLoading={busy} onCancel={close} onOk={() => void run('add_member_as_helper')} destroyOnHidden>
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="other_id" label="Their member record" rules={[{ required: true, message: 'Their member record is required.' }]}><LookupInput object="member" placeholder="Search members" /></Form.Item>
          {relationship('Relationship to this member')}
          <Form.Item name="lives_with" valuePropName="checked" initialValue={false}><Checkbox>Lives with this member</Checkbox></Form.Item>
        </Form>
      </Modal>
      <Modal open={adding === 'household'} title="Add household member" okText="Create member" confirmLoading={busy} onCancel={close} onOk={() => void run('add_household_member')} destroyOnHidden>
        <Form form={form} layout="vertical" preserve={false}>
          <Form.Item name="first_name" label="First name" rules={[{ required: true, message: 'First name is required.' }]}><Input /></Form.Item>
          <Form.Item name="last_name" label="Last name" initialValue={member.last_name} rules={[{ required: true, message: 'Last name is required.' }]}><Input /></Form.Item>
          <Form.Item name="date_of_birth" label="Date of birth" rules={[{ required: true, message: 'Date of birth is required.' }]}><DateInput /></Form.Item>
          {relationship(`${String(member.first_name ?? 'this member')}’s relationship to them`)}
          <Form.Item name="copy" label="Copy from this member" initialValue={['address', 'phone']} extra="Notes, consents, authorizations and health information are never copied.">
            <Checkbox.Group options={[{ value: 'address', label: 'Address' }, { value: 'phone', label: 'Phone' }, { value: 'family', label: 'Family contacts' }, { value: 'subscriber', label: 'Insurance subscriber' }]} />
          </Form.Item>
        </Form>
      </Modal>
    </Section>
  );
}

/** On a helper's own record: what staff may tell them (MEMB-049), as one line under the name and not a second box. */
export function MayTell({ helper }: { helper: RecordRow }) {
  const q = useRelationships(String(helper.member_id ?? ''));
  const p = q.data?.people.find((x) => x.id === helper.id);
  const { can } = useMeta(); const { message, modal } = App.useApp(); const client = useQueryClient();
  const [reason, setReason] = useState<string | null>(null);
  const setHold = async (outside: boolean, why?: string) => {
    try { await act('set_outside_safety_hold', { contact_id: helper.id, outside, reason: why }); setReason(null); await client.invalidateQueries(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'The change could not be saved.'); }
  };
  const unchecked = Boolean((helper.is_guardian || helper.may_sign) && !helper.authority_verified_on && !helper.revoked_on);
  const check = () => modal.confirm({
    title: 'Check authority', okText: 'I’ve reviewed the document', content: `${String(helper.authority_basis ?? '') || 'No authority basis entered yet.'} Your name and today’s date are recorded. A later change of the basis, its document or its dates cancels the check.`,
    onOk: async () => { try { await act('check_authority', { contact_id: helper.id }); void message.success('Authority checked.'); await client.invalidateQueries(); } catch (e) { void message.error(e instanceof Error ? e.message : 'The check could not be recorded.'); } },
  });
  return (
    <>
      {p?.told && <p className={p.told.basis === 'none' ? 'rm-line rm-stop' : 'rm-line'}>{p.told.words}</p>}
      {q.data?.hold && p && can('member.edit') && (p.outsideHold
        ? <p className="rm-line">Not covered by the safety hold{typeof p.outsideHold === 'string' ? `: ${p.outsideHold}` : ''}. <Button size="small" onClick={() => void setHold(false)}>Cover by the hold again</Button></p>
        : <p className="rm-line"><Button size="small" onClick={() => setReason('')}>Not covered by the safety hold</Button></p>)}
      <Modal title="Not covered by the safety hold" open={reason !== null} okText="Record" onCancel={() => setReason(null)} onOk={() => (reason?.trim() ? void setHold(true, reason.trim()) : void message.error('Reason is required.'))}>
        <p>Staff may then talk with this person about the member if a release or checked authority allows it. The website stays closed to them.</p>
        <Input.TextArea aria-label="Reason" placeholder="Reason" rows={3} value={reason ?? ''} onChange={(e) => setReason(e.target.value)} />
      </Modal>
      {unchecked && can('member_contact.edit') && <p className="rm-line"><Button size="small" onClick={check}>Check authority</Button></p>}
    </>
  );
}
