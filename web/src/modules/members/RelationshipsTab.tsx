// The people around a member, each written once: household, family and helpers with what staff may tell them, supports from
// outside, and members this person is a helper for (MEMB-049, 050, 066, 025). Over them how to reach the member, under them their other addresses.
// Precedents: Epic family and support view; looked at on Mobbin on 2026-12-28: Gusto (a person's emergency contacts), Deel (dependents as rows).
import { CallCareTeam, type TeamContact } from '../clinical/CareTeamContact';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { act } from '../../lib/act';
import { api } from '../../lib/api';
import { useAsked } from '../../lib/asked';
import { agencyToday, formatDate, formatPhone } from '../../lib/format';
import { memberAddress } from '../../lib/member-places';
import { useMeta } from '../../lib/meta';
import { useRecords } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput, PicklistInput } from '../../platform/FieldInput';
import { PlaceActions } from '../../platform/Places';
import { RecordForm } from '../../platform/RecordForm';
import { Rows, type RowItem } from '../../ui/Cards';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Panel, Status } from '../../ui/Page';
import { Term } from '../help/PlaceHelp';
import { Reach } from './Reach';
import '../../styles/member-papers.css';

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

/** Whether staff may talk with them is the line that counts: in words, red when they may not. The state at the end is the website access. The two are separate. */
const personRow = (p: Person, release: string | null): RowItem => ({
  key: p.id, face: p.name, to: `/o/member_contact/${p.id}`, title: <>{p.name}{p.relationship && <span className="mpp-kin">{p.relationship}</span>}</>,
  note: <>{p.told && <span className={p.told.basis === 'none' ? 'mpp-line is-stop' : 'mpp-line'}>{p.told.words}</span>}{p.tags.length > 0 && <span className="mpp-line">{p.tags.join(', ')}</span>}{p.outsideHold && <span className="mpp-line">Not covered by the safety hold{typeof p.outsideHold === 'string' ? `: ${p.outsideHold}` : ''}</span>}</>,
  end: p.access === 'on' ? <Status tone="good">Website access</Status> : p.access === 'waiting' ? <Status tone="warn">Website access waiting</Status> : undefined,
  actions: (p.phone || p.memberId || (release && p.told?.basis === 'none')) ? <>{p.phone && <Button size="small" href={`tel:${p.phone}`} icon={<Icon name="phone" />}>{formatPhone(p.phone)}</Button>}{(p.memberId || (release && p.told?.basis === 'none')) && <MoreActions label={`More about ${p.name}`} items={[...(release && p.told?.basis === 'none' ? [{ key: 'release', label: <Link to={release}>Ask the member for a release</Link> }] : []), ...(p.memberId ? [{ key: 'member', label: <Link to={`/o/member/${p.memberId}`}>Their member record</Link> }] : [])]} />}</> : undefined,
});

/** A member who answers for their own bills: their name, numbers and address, filled in to be checked and saved (MEMB-047). */
const ownDetails = (m: RecordRow) => ({ member_id: m.id, is_guarantor: true, is_primary_guarantor: true,
  ...Object.fromEntries(['first_name', 'last_name', 'phone', 'email', 'street', 'unit', 'city', 'state', 'zip'].filter((k) => m[k]).map((k) => [k, m[k]])) });

export function RelationshipsTab({ member }: { member: RecordRow }) {
  const { can } = useMeta();
  const client = useQueryClient();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const q = useRelationships(member.id);
  const [asked, stopAsking, askPerson] = useAsked('person'); const [askedAddress, stopAddress, askAddress] = useAsked('address'); const [own, setAdding] = useState<null | 'member' | 'household' | 'self'>(null); const adding = own ?? (asked && can('member_contact.create') ? 'person' as const : null);
  const [busy, setBusy] = useState(false); const [calling, setCalling] = useState<TeamContact | null>(null);
  const [form] = Form.useForm();
  const close = () => { setAdding(null); if (asked) stopAsking(); form.resetFields(); };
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
  const mayAdd = can('member_contact.create');
  const more = [
    ...(mayAdd ? [{ key: 'member', label: 'Add another member as family', onClick: () => setAdding('member') }] : []),
    ...(can('member.create') && mayAdd ? [{ key: 'household', label: 'Add somebody of the household as a new member', onClick: () => setAdding('household') }] : []),
    ...(mayAdd ? [{ key: 'self', label: 'Add the member as guarantor', onClick: () => setAdding('self') }] : []),
    ...(can('member_address.create') ? [{ key: 'address', label: 'Add another address', onClick: askAddress }] : []),
  ];
  const d = q.data; const household = d?.people.filter((p) => p.household) ?? []; const others = d?.people.filter((p) => !p.household) ?? []; const called = String(member.preferred_name || member.first_name || 'This member');
  // Somebody staff may not talk with: a signed release changes that, and it is asked for on Documents.
  const release = can('consent.create') ? `${memberAddress(String(member.id), 'documents')}&add=consent` : null;
  const part = (title: string, items: RowItem[], alone?: boolean) => items.length > 0 && <div className="mpp-part">{!alone && <h3>{title}</h3>}<Rows label={title} items={items} /></div>; const nobody = d && d.people.length + d.outside.length + d.helperFor.length === 0;
  const relationship = (label: string) => <Form.Item name="relationship" label={label} rules={[{ required: true, message: `${label} is required.` }]}><PicklistInput picklist="relationship" /></Form.Item>;
  return (
    <div className="plc-stack">
      <PlaceActions>{mayAdd && <Button type="primary" icon={<Icon name="plus" />} onClick={askPerson}>Add person</Button>}<MoreActions items={more} label="More ways to add" /></PlaceActions>
      <Reach member={member} />
      <Panel className="mpp-rows" title="Family and helpers" count={d ? d.people.length || undefined : undefined} extra={d && d.people.length > 0 && <Term of="maytell">Who may we talk with?</Term>}>
        {q.isPending ? <Skeleton active paragraph={{ rows: 3 }} /> : q.error || !d ? <Nothing title="Family and helpers could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : nobody ? <Nothing title={`Nobody is on file who helps ${called}, or who to call in an emergency.`} action={mayAdd ? <Button onClick={askPerson}>Add person</Button> : undefined} /> : (
          <>
            {part('Lives with them', household.map((p) => personRow(p, release)))}
            {part(household.length ? 'Other family and helpers' : 'Family and helpers', others.map((p) => personRow(p, release)), !household.length && !d.outside.length && !d.helperFor.length)}
            {!d.people.some((p) => p.tags.includes('Emergency contact')) && mayAdd && <Rows items={[{ key: 'emergency', icon: 'phone', tone: 'warn', title: 'No emergency contact yet', note: 'Mark somebody on the list, or add a person.', actions: <Button size="small" onClick={askPerson}>Add person</Button> }]} />}
            {part('Helps from outside', d.outside.map((o) => ({ key: o.id, face: o.name, to: `/o/care_team_member/${o.id}`, title: <>{o.name}{o.role && <span className="mpp-kin">{o.role}</span>}</>, note: [o.organization, o.phone && formatPhone(o.phone)].filter(Boolean).join(', '), actions: <Button size="small" onClick={() => setCalling(o)}>Log a call</Button> })))}
            {part(`${called} is a helper for`, d.helperFor.map((h) => ({ key: h.id, face: h.name, to: `/o/member/${h.memberId}`, title: h.name, note: h.relationship ? `${called} is their ${h.relationship.toLowerCase()}` : undefined })))}
          </>
        )}
      </Panel>
      <OtherAddresses member={member} asked={askedAddress} onAsk={askAddress} onDone={stopAddress} />
      {calling && <CallCareTeam person={calling} memberId={member.id} onClose={() => setCalling(null)} />}
      {(adding === 'person' || adding === 'self') && <RecordForm object="member_contact" open defaults={adding === 'self' ? ownDetails(member) : { member_id: member.id }} title={adding === 'self' ? 'Add the member as guarantor' : 'Add family or helper'} onClose={close} onSaved={() => { close(); void client.invalidateQueries({ queryKey: ['relationships', member.id] }); void client.invalidateQueries({ queryKey: ['member-app', String(member.id)] }); }} />}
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
    </div>
  );
}

/** Where the member also lives, or where their mail goes: a school, a shelter, a relative for some months. */
function OtherAddresses({ member, asked, onAsk, onDone }: { member: RecordRow; asked: boolean; onAsk: () => void; onDone: () => void }) {
  const { can, option } = useMeta(); const see = can('member_address.view'); const q = useRecords('member_address', { filters: [{ field: 'member_id', op: 'eq', value: member.id }], pageSize: 50 }, see); if (!see) return null;
  const may = can('member_address.create'); const rows = q.data?.records ?? []; const today = agencyToday(); const s = (v: unknown) => (v ? String(v) : '');
  return (
    <>
      <Panel title="Other addresses" count={rows.length || undefined} extra={may && rows.length > 0 && <Button type="link" onClick={onAsk}>Add address</Button>}>
        {q.isLoading ? <Skeleton active paragraph={{ rows: 1 }} /> : q.error ? <Nothing title="The other addresses could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : !rows.length ? <Nothing title="No other address. Add one for a stay with family, a school or a place for mail." action={may ? <Button onClick={onAsk}>Add address</Button> : undefined} /> : <Rows items={rows.map((r) => {
          const hidden = r.confidential === true && r._masked?.includes('street'); const over = Boolean(r.used_until && s(r.used_until).slice(0, 10) < today);
          return { key: r.id, icon: 'place' as const, tone: over ? 'none' as const : 'info' as const, to: `/o/member_address/${r.id}`, title: s(r._labels?.contact_id) || s(r.contact_name) || 'Another address', note: [hidden ? 'Confidential' : [[s(r.street), s(r.unit)].filter(Boolean).join(' '), s(r.city), [s(r.state), s(r.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', '), option('relationship', r.relationship)?.label, r.used_from || r.used_until ? `${r.used_from ? `from ${formatDate(s(r.used_from))}` : ''}${r.used_until ? ` until ${formatDate(s(r.used_until))}` : ''}`.trim() : null].filter(Boolean).join('. '), end: r.confidential === true ? <Status tone="bad">Confidential</Status> : over ? <Status tone="none">Ended</Status> : undefined };
        })} />}
      </Panel>
      {may && <RecordForm object="member_address" open={asked} defaults={{ member_id: member.id }} defaultLabels={{ member_id: s(member._name) }} title="Add another address" onClose={onDone} onSaved={() => { onDone(); void q.refetch(); }} />}
    </>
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
      {p?.told && <p className={p.told.basis === 'none' ? 'mpp-told is-stop' : 'mpp-told'}>{p.told.words}</p>}
      {q.data?.hold && p && can('member.edit') && (p.outsideHold
        ? <p className="mpp-told">Not covered by the safety hold{typeof p.outsideHold === 'string' ? `: ${p.outsideHold}` : ''}. <Button size="small" onClick={() => void setHold(false)}>Cover by the hold again</Button></p>
        : <p className="mpp-told"><Button size="small" onClick={() => setReason('')}>Not covered by the safety hold</Button></p>)}
      <Modal title="Not covered by the safety hold" open={reason !== null} okText="Record" onCancel={() => setReason(null)} onOk={() => (reason?.trim() ? void setHold(true, reason.trim()) : void message.error('Reason is required.'))}>
        <p>Staff may then talk with this person about the member if a release or checked authority allows it. The website stays closed to them.</p>
        <Input.TextArea aria-label="Reason" placeholder="Reason" rows={3} value={reason ?? ''} onChange={(e) => setReason(e.target.value)} />
      </Modal>
      {unchecked && can('member_contact.edit') && <p className="mpp-told"><Button size="small" onClick={check}>Check authority</Button></p>}
    </>
  );
}
