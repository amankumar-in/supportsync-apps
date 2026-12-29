// The people around a member, each written once: household, family and helpers with what they may do, supports from
// outside, and members this person is a helper for (MEMB-049, 050, 066, 025). Their other addresses follow when there are any.
// Precedents: Epic family and support view; looked at on Mobbin on 2026-12-28: Gusto (a person's emergency contacts), Deel (dependents as rows).
import { CallCareTeam, type TeamContact } from '../clinical/CareTeamContact';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, Modal, Radio, Skeleton, type CheckboxChangeEvent } from 'antd';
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
import { DateInput, FieldInput, LookupInput, PicklistInput } from '../../platform/FieldInput';
import { PlaceActions, useParts } from '../../platform/Places';
import { RecordForm } from '../../platform/RecordForm';
import { Ways } from '../../ui/Actions';
import { Rows, type RowItem } from '../../ui/Cards';
import { Face } from '../../ui/Face';
import { Icon } from '../../ui/Icon';
import { MoreActions, Nothing, Panel, Status } from '../../ui/Page';
import { useSize } from '../../ui/size';
import '../../styles/member-papers.css';
import '../../styles/person-member.css';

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

type Contact = RecordRow;
const yesHear = (p: Person) => p.told?.basis === 'consent' || p.told?.basis === 'authority';

/** What this person may do, only from what is on file: a line with a tick or a cross, and nothing where nobody said. */
function mayDo(p: Person, c: Contact | undefined, called: string): Array<[boolean, string, string?]> {
  const signs = Boolean(c?.may_sign && c.authority_verified_on && !c.revoked_on);
  return [
    ...(p.told ? [[yesHear(p), `Hear about ${called}’s health and medicines`] as [boolean, string]] : []),
    ...(c ? [[c.may_schedule === true, 'Book and move visits'] as [boolean, string]] : []),
    [p.access === 'on', `Use the member website for ${called}`, p.access === 'waiting' ? 'Invited, not signed in yet' : undefined],
    ...(c ? [[signs, `Sign for ${called}`, c.may_sign && !signs ? 'The authority is not checked' : undefined] as [boolean, string, string?]] : []),
  ];
}

function PersonBlock({ p, c, called, onOpen }: { p: Person; c: Contact | undefined; called: string; onOpen: () => void }) {
  // Who is called first and second says more than "emergency contact".
  const order = c?.emergency_order === 'first' ? 'called first in an emergency' : c?.emergency_order === 'second' ? 'called second in an emergency' : null;
  const who = [p.relationship, ...p.tags.map((t) => (t === 'Emergency contact' && order ? order : t.charAt(0).toLowerCase() + t.slice(1))), p.household && 'lives with them'].filter(Boolean).join(', '); const may = mayDo(p, c, called); const some = may.some(([yes]) => yes);
  return (
    <li className="dp-person">
      <div className="dp-who">
        <button type="button" className="dp-open" onClick={onOpen} aria-label={`${p.name}${who ? `, ${who}` : ''}`}><Face name={p.name} size="head" /><span><b>{p.name}</b>{who && <small>{who.charAt(0).toUpperCase() + who.slice(1)}</small>}</span></button>
        {p.phone && <Button href={`tel:${p.phone}`} icon={<Icon name="phone" />} aria-label={`Call ${p.name}, ${formatPhone(p.phone)}`}>Call</Button>}
      </div>
      {p.told && !some && <p className="dp-note is-stop">{`May not hear about care${/May make appointments/.test(p.told.words) ? ', may make appointments' : ''}`}</p>}
      {p.outsideHold && <p className="dp-note">Not covered by the safety hold{typeof p.outsideHold === 'string' ? `: ${p.outsideHold}` : ''}</p>}
      {some && <><h3>{p.name.split(' ')[0]} may</h3><ul className="dp-may">{may.map(([yes, words, why]) => <li key={words} className={yes ? 'is-yes' : 'is-no'}><span className="dp-tick"><Icon name={yes ? 'check' : 'close'} size={12} label={yes ? 'Yes' : 'No'} /></span><span>{words}{why && <small>{why}</small>}</span></li>)}</ul></>}
    </li>
  );
}

const PERSON_FIELDS: Array<Array<[string, string]>> = [[['first_name', 'First name'], ['last_name', 'Last name']], [['relationship', 'Relationship']], [['phone', 'Phone'], ['language', 'Language']]];
const PERSON_MAY = (called: string): Array<[string, string, string?]> => [['may_discuss', `Hear about ${called}’s health and medicines`, 'Needs a signed permission on file'], ['may_schedule', 'Book and move visits'], ['may_sign', `Sign for ${called}`, 'Needs a power of attorney on file']];

/** One person, changed in place; everything else about them is on their own page. */
function PersonPanel({ person, c, holders, called, release, onClose }: { person: Person; c: Contact; /** Who holds each place in an emergency now. */ holders: Partial<Record<string, string>>; called: string; release: string | null; onClose: () => void }) {
  const { field } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm<Record<string, unknown>>(); const phone = useSize() === 'phone'; const [busy, setBusy] = useState(false);
  const rows = PERSON_FIELDS.map((r) => r.filter(([k]) => field('member_contact', k) && !c._masked?.includes(k))).filter((r) => r.length); const boxes = PERSON_MAY(called).filter(([k]) => field('member_contact', k));
  const keys = [...rows.flat().map(([k]) => k), ...boxes.map(([k]) => k), 'notes'].filter((k) => field('member_contact', k));
  // One choice on screen for two fields: whether to call them, and in which place.
  const emergency = c.is_emergency === false ? 'no' : (c.emergency_order as string | null | undefined) ?? (c.is_emergency === true && !field('member_contact', 'emergency_order') ? 'yes' : null);
  const start: Record<string, unknown> = { ...Object.fromEntries(keys.map((k) => [k, c[k] ?? null])), emergency };
  const picked = Form.useWatch('emergency', form) ?? emergency; const taken = picked && picked !== emergency ? holders[String(picked)] : undefined;
  const save = async () => {
    if (!(await form.validateFields().then(() => true, () => false))) return;
    const now = form.getFieldsValue(true) as Record<string, unknown>; const changed: Record<string, unknown> = Object.fromEntries(Object.entries(now).filter(([k, v]) => k !== 'emergency' && String(v || '') !== String(start[k] || '')).map(([k, v]) => [k, v ?? null]));
    if (now.emergency && now.emergency !== start.emergency) Object.assign(changed, { is_emergency: now.emergency !== 'no' }, field('member_contact', 'emergency_order') ? { emergency_order: now.emergency === 'no' ? null : now.emergency } : {});
    if (!Object.keys(changed).length) { onClose(); return; }
    setBusy(true);
    try { await api(`/api/o/member_contact/${person.id}`, { method: 'PATCH', json: changed }); void message.success('Saved'); await client.invalidateQueries(); onClose(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setBusy(false); }
  };
  return (
    <Drawer open rootClassName="sec-panel dp-panel" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} title={person.name} onClose={onClose}
      footer={<div className="sec-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save</Button></div>}>
      <Form form={form} layout="vertical" component="div" initialValues={start} requiredMark={false}>
        {rows.map((r) => <div key={r[0]![0]} className={`dp-fields is-${r.length}`}>{r.map(([k, words]) => { const f = field('member_contact', k)!; return <Form.Item key={k} name={k} label={words} rules={f.required ? [{ required: true, message: `${words} is required.` }] : []}><FieldInput field={f} /></Form.Item>; })}</div>)}
        {boxes.length > 0 && <div className="dp-boxes"><h3>{person.name.split(' ')[0]} may</h3>{boxes.map(([k, words, help]) => (k === 'may_discuss' && person.told
          // Whether staff may talk with this person rests on what is on file, not on the mark: the panel says what the page says.
          ? <DpBox key={k} words={words} help={person.told.basis === 'consent' ? 'Signed permission on file' : person.told.basis === 'authority' ? 'Legal authority on file' : help} checked={yesHear(person)} disabled />
          : <Form.Item key={k} name={k} valuePropName="checked" noStyle><DpBox words={words} help={k === 'may_sign' && c.may_sign && !(c.authority_verified_on && !c.revoked_on) ? 'The authority is not checked' : help} /></Form.Item>))}</div>}
        {field('member_contact', 'is_emergency') && <Form.Item name="emergency" label="In an emergency" extra={taken ? `${taken} is called ${picked === 'first' ? 'first' : 'second'} now and ${emergency === 'first' || emergency === 'second' ? `moves to ${emergency}` : 'loses that place'}.` : undefined}><Radio.Group className="sec-pick" optionType="button" options={[...(field('member_contact', 'emergency_order') ? [{ value: 'first', label: 'Call first' }, { value: 'second', label: 'Call second' }] : [{ value: 'yes', label: 'Call' }]), { value: 'no', label: 'Do not call' }]} /></Form.Item>}
        {field('member_contact', 'notes') && <Form.Item name="notes" label="Good to know"><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} /></Form.Item>}
      </Form>
      <Ways label="More about this person" items={[
        { key: 'all', label: 'All details', to: `/o/member_contact/${person.id}` },
        ...(release && person.told?.basis === 'none' ? [{ key: 'release', label: 'Ask the member for a release', to: release }] : []),
        ...(person.memberId ? [{ key: 'member', label: 'Their member record', to: `/o/member/${person.memberId}` }] : []),
      ]} />
    </Drawer>
  );
}
const DpBox = ({ words, help, checked, onChange, id, disabled }: { words: string; help?: string; checked?: boolean; onChange?: (e: CheckboxChangeEvent) => void; id?: string; disabled?: boolean }) => (
  <Checkbox id={id} checked={Boolean(checked)} disabled={disabled} onChange={onChange}>{words}{help && <small>{help}</small>}</Checkbox>
);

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
  const [form] = Form.useForm(); const [shown, setShown] = useState<string | null>(null); const parts = useParts(); const details = parts.find((p) => p.key === 'details'); const website = parts.find((p) => p.key === 'member-app');
  const records = useRecords('member_contact', { filters: [{ field: 'member_id', op: 'eq', value: member.id }], pageSize: 100 }, can('member_contact.view'));
  const contacts = new Map((records.data?.records ?? []).map((r) => [String(r.id), r]));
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
  const d = q.data; const called = String(member.preferred_name || member.first_name || 'the member');
  // Somebody staff may not talk with: a signed release changes that, and it is asked for on Documents.
  const release = can('consent.create') ? `${memberAddress(String(member.id), 'documents')}&add=consent` : null;
  const part = (title: string, items: RowItem[]) => items.length > 0 && <div className="mpp-part"><h3>{title}</h3><Rows label={title} items={items} /></div>;
  const relationship = (label: string) => <Form.Item name="relationship" label={label} rules={[{ required: true, message: `${label} is required.` }]}><PicklistInput picklist="relationship" /></Form.Item>;
  const open = (p: Person) => { const c = contacts.get(p.id); if (c && can('member_contact.edit')) setShown(p.id); else navigate(`/o/member_contact/${p.id}`); };
  const shownPerson = d?.people.find((p) => p.id === shown);
  // Who is called first stands first, then who is called second.
  const place = (p: Person) => ({ first: 0, second: 1 })[String(contacts.get(p.id)?.emergency_order) as 'first' | 'second'] ?? 2; const people = [...(d?.people ?? [])].sort((a, b) => place(a) - place(b));
  const holders = Object.fromEntries((d?.people ?? []).filter((p) => p.id !== shown && contacts.get(p.id)?.emergency_order).map((p) => [String(contacts.get(p.id)!.emergency_order), p.name]));
  const page = [
    ...(details ? [{ key: 'details', label: <Link to={details.to}>All details</Link> }] : []),
    ...(website ? [{ key: 'website', label: <Link to={website.to}>Member website</Link> }] : []),
    ...more,
  ];
  return (
    <>
      <PlaceActions>{page.length > 0 && <MoreActions items={page} label="More actions for details and family" />}</PlaceActions>
      <Panel title="Family and friends" extra={mayAdd && <Button type="link" icon={<Icon name="plus" />} onClick={askPerson}>Person</Button>}>
        {q.isPending ? <Skeleton active paragraph={{ rows: 3 }} /> : q.error || !d ? <Nothing title="Family and friends could not be loaded." action={<Button onClick={() => void q.refetch()}>Try again</Button>} /> : (
          <>
            {d.people.length > 0 && <ul className="dp-people">{people.map((p) => <PersonBlock key={p.id} p={p} c={contacts.get(p.id)} called={called} onOpen={() => open(p)} />)}</ul>}
            {!d.people.some((p) => p.tags.includes('Emergency contact')) && <div className="dp-missing"><span>Emergency contact: not asked yet</span></div>}
            {part('Helps from outside', d.outside.map((o) => ({ key: o.id, face: o.name, to: `/o/care_team_member/${o.id}`, title: o.name, note: [o.role, o.organization, o.phone && formatPhone(o.phone)].filter(Boolean).join(', '), actions: <Button onClick={() => setCalling(o)}>Log a call</Button> })))}
            {part(`${called.charAt(0).toUpperCase() + called.slice(1)} is a helper for`, d.helperFor.map((h) => ({ key: h.id, face: h.name, to: `/o/member/${h.memberId}`, title: h.name, note: h.relationship ? `${called} is their ${h.relationship.toLowerCase()}` : undefined })))}
          </>
        )}
      </Panel>
      {shownPerson && contacts.get(shownPerson.id) && <PersonPanel person={shownPerson} c={contacts.get(shownPerson.id)!} holders={holders} called={called} release={release} onClose={() => setShown(null)} />}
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
    </>
  );
}

/** Where the member also lives, or where their mail goes: a school, a shelter, a relative for some months. */
function OtherAddresses({ member, asked, onAsk, onDone }: { member: RecordRow; asked: boolean; onAsk: () => void; onDone: () => void }) {
  const { can, option } = useMeta(); const see = can('member_address.view'); const q = useRecords('member_address', { filters: [{ field: 'member_id', op: 'eq', value: member.id }], pageSize: 50 }, see); if (!see) return null;
  const may = can('member_address.create'); const rows = q.data?.records ?? []; const today = agencyToday(); const s = (v: unknown) => (v ? String(v) : '');
  // Most people have none: the way to add one is under the dots of the page.
  return (
    <>
      {rows.length > 0 && <Panel title="Other addresses" extra={may && rows.length > 0 && <Button type="link" onClick={onAsk}>Add address</Button>}>
        <Rows items={rows.map((r) => {
          const hidden = r.confidential === true && r._masked?.includes('street'); const over = Boolean(r.used_until && s(r.used_until).slice(0, 10) < today);
          return { key: r.id, icon: 'place' as const, tone: over ? 'none' as const : 'info' as const, to: `/o/member_address/${r.id}`, title: s(r._labels?.contact_id) || s(r.contact_name) || 'Another address', note: [hidden ? 'Confidential' : [[s(r.street), s(r.unit)].filter(Boolean).join(' '), s(r.city), [s(r.state), s(r.zip)].filter(Boolean).join(' ')].filter(Boolean).join(', '), option('relationship', r.relationship)?.label, r.used_from || r.used_until ? `${r.used_from ? `from ${formatDate(s(r.used_from))}` : ''}${r.used_until ? ` until ${formatDate(s(r.used_until))}` : ''}`.trim() : null].filter(Boolean).join('. '), end: r.confidential === true ? <Status tone="bad">Confidential</Status> : over ? <Status tone="none">Ended</Status> : undefined };
        })} />
      </Panel>}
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
