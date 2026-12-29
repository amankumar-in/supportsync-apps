// Who does the work: the responsibilities that steps name, each with the order in which the software looks for the person, and the lanes of the chart.
import { App, Button, Checkbox, Drawer, Dropdown, Form, Input, Modal, Select } from 'antd';
import { useMemo, useState } from 'react';
import { count } from '../../../lib/format';
import { UserInput } from '../../../platform/FieldInput';
import { DataTable } from '../../../platform/DataTable';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Nothing, Section, Status } from '../../../ui/Page';
import { useFieldChoices } from '../shared/ConditionEditor';
import { GONE } from '../shared/words';
import type { Lane, Resolver, Responsibility } from '../types';
import { Lines } from './fields';
import { LANE_TYPE_WORDS, makeKey, useEditor } from './model';

type Pick = 'least_loaded' | 'round_robin' | 'first';
const PICKS: Array<{ value: Pick; label: string }> = [{ value: 'least_loaded', label: 'Fewest open tasks' }, { value: 'round_robin', label: 'Next in turn' }, { value: 'first', label: 'Always the first' }];
const WAYS = [
  { value: 'field', label: 'A person named on the record' }, { value: 'agency_role', label: 'Someone with a role' }, { value: 'team', label: 'Someone in a team' }, { value: 'users', label: 'One of these people' },
  { value: 'supervisor_of', label: 'The supervisor of' }, { value: 'team_lead_of', label: 'The team lead of' }, { value: 'responsibility', label: 'The same person as' },
];
const text = (v: unknown) => (typeof v === 'string' ? v : '');
const isPool = (type?: string) => type === 'agency_role' || type === 'team' || type === 'users';
const isOther = (type?: string) => type === 'supervisor_of' || type === 'team_lead_of' || type === 'responsibility';

function wayProblem(r: Resolver): string | null {
  switch (r.type) {
    case 'field': return text(r.path) ? null : 'Field is required.';
    case 'agency_role': return text(r.roleKey) ? null : 'Role is required.';
    case 'team': return text(r.teamId) ? null : 'Team is required.';
    case 'users': return (r.userIds as string[] | undefined)?.length ? null : 'Person is required.';
    default: return isOther(r.type) && !text(r.role) ? 'Responsibility is required.' : null;
  }
}

/** "Care manager", "the supervisor of Care manager", "somebody with the role Nurse (fewest open tasks)". */
export function useWayWords() {
  const { body, options, words, subject } = useEditor();
  return (r: Resolver): string => {
    const how = isPool(r.type) ? ` (${PICKS.find((p) => p.value === (r.pick ?? 'least_loaded'))?.label.toLowerCase() ?? 'fewest open tasks'})` : ''; const other = body.responsibilities.find((x) => x.key === r.role)?.label ?? 'a responsibility that no longer exists';
    switch (r.type) {
      case 'field': return `The person in “${words.place(subject, text(r.path)).label}”`;
      case 'agency_role': return `Someone with the role ${options?.roles.find((x) => x.key === r.roleKey)?.name ?? 'that no longer exists'}${how}`;
      case 'team': return `Someone in the team ${options?.teams.find((x) => x.id === r.teamId)?.name ?? 'that no longer exists'}${how}`;
      case 'users': { const ids = (r.userIds as string[] | undefined) ?? []; return ids.length ? `${ids.map((id) => words.person(id) ?? GONE.person).join(', ')}${ids.length > 1 ? how : ''}` : 'No one chosen yet'; }
      case 'supervisor_of': return `The supervisor of “${other}”`;
      case 'team_lead_of': return `The team lead of “${other}”`;
      case 'responsibility': return `The same person as “${other}”`;
      default: return 'Outdated option: select again';
    }
  };
}

function WayFields({ value, onChange, self, check }: { value: Resolver; onChange: (value: Resolver) => void; self: string; check: boolean }) {
  const { body, options, subject, aliases, readOnly } = useEditor(); const people = useFieldChoices(subject, aliases, (f) => f.type === 'user'); const path = text(value.path).replace(/^(record|subject)\./, '');
  const known = people.some((g) => g.options.some((o) => o.value === path)); const others = body.responsibilities.filter((r) => r.key !== self).map((r) => ({ value: r.key, label: r.label })); const status = check && wayProblem(value) ? 'error' as const : undefined;
  const start = (type: string): Resolver => (type === 'field' ? { type, path: '' } : type === 'agency_role' ? { type, roleKey: '', pick: value.pick ?? 'least_loaded' } : type === 'team' ? { type, teamId: '', pick: value.pick ?? 'least_loaded' } : type === 'users' ? { type, userIds: [], pick: value.pick ?? 'least_loaded' } : { type, role: isOther(value.type) ? value.role : '' });
  const roles = (options?.roles ?? []).map((r) => ({ value: r.key, label: r.name })); const teams = (options?.teams ?? []).map((t) => ({ value: t.id, label: t.name }));
  return (
    <div className="wfb-way l-grid l-g8 l-left l-min0">
      <Select aria-label="How the person is found" value={WAYS.some((w) => w.value === value.type) ? value.type : undefined} placeholder="Choose again" options={WAYS} onChange={(type: string) => onChange(start(type))} />
      {value.type === 'field' && <Select aria-label="Field" placeholder="Field" status={status} value={path || undefined} onChange={(p: string) => onChange({ ...value, path: p.includes('.') ? p : `subject.${p}` })} options={path && !known ? [...people, { label: 'Not in use', options: [{ value: path, label: GONE.field }] }] : people} showSearch={{ optionFilterProp: 'label' }} />}
      {value.type === 'agency_role' && <Select aria-label="Role" placeholder="Role" status={status} value={text(value.roleKey) || undefined} onChange={(roleKey: string) => onChange({ ...value, roleKey })} options={roles} showSearch={searchBox(roles.length)} />}
      {value.type === 'team' && <Select aria-label="Team" placeholder="Team" status={status} notFoundContent="No teams. Add one under Admin, Users and roles." value={text(value.teamId) || undefined} onChange={(teamId: string) => onChange({ ...value, teamId })} options={teams} showSearch={searchBox(teams.length)} />}
      {value.type === 'users' && <UserInput multiple disabled={readOnly} placeholder="People" value={(value.userIds as string[]) ?? []} onChange={(ids) => onChange({ ...value, userIds: (ids as string[] | null) ?? [] })} />}
      {isOther(value.type) && <Select aria-label="Responsibility" placeholder="Responsibility" status={status} value={text(value.role) || undefined} onChange={(role: string) => onChange({ ...value, role })} options={others} showSearch={searchBox(others.length)} />}
      {isPool(value.type) && !(value.type === 'users' && ((value.userIds as string[] | undefined)?.length ?? 0) < 2) && <Choose<Pick> label="Which person" value={(value.pick as Pick | undefined) ?? 'least_loaded'} onChange={(pick) => onChange({ ...value, pick })} options={PICKS} />}
      {status && <span className="au-cond-wrong">{wayProblem(value)}</span>}
    </div>
  );
}

function ResponsibilityPanel({ item, onClose, onRemove }: { item: Responsibility; onClose: () => void; onRemove: () => void }) {
  const editor = useEditor(); const { body, readOnly } = editor; const { message, modal } = App.useApp(); const creating = !item.key; const words = useWayWords();
  const [draft, setDraft] = useState<Responsibility>(item); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [check, setCheck] = useState(false);
  const set = (patch: Partial<Responsibility>) => { setDraft({ ...draft, ...patch }); setDirty(true); }; const nameless = check && !draft.label.trim();
  const close = () => (dirty && !readOnly ? modal.confirm({ title: 'Discard changes?', content: 'Your changes to this responsibility will be lost.', okText: 'Discard changes', cancelText: 'Keep editing', onOk: onClose }) : onClose());
  const save = async () => {
    setCheck(true); const wrong = !draft.label.trim() ? 'Name is required.' : draft.resolve.map(wayProblem).find(Boolean); if (wrong) { message.error(wrong); return; }
    const next: Responsibility = { ...draft, label: draft.label.trim(), key: creating ? makeKey(draft.label, body.responsibilities.map((r) => r.key), 'r') : draft.key };
    if (!next.description?.trim()) delete next.description; if (!next.needsSetup) delete next.needsSetup;
    setBusy(true); const ok = await editor.savePart('responsibilities', next); setBusy(false); if (ok) { message.success(creating ? 'Responsibility added' : 'Responsibility saved'); onClose(); }
  };
  return (
    <Drawer open size={640} className="ss-form-drawer" onClose={close} mask={{ closable: !dirty || readOnly }} title={creating ? 'Add responsibility' : readOnly ? 'Responsibility' : 'Edit responsibility'}
      extra={!creating && !readOnly && <Dropdown trigger={['click']} menu={{ items: [{ key: 'delete', label: 'Delete responsibility', danger: true, onClick: onRemove }] }}><Button type="text" icon={<Icon name="more" />} aria-label="Responsibility actions" /></Dropdown>}
      footer={<div className="ss-drawer-footer">{readOnly ? <Button onClick={onClose}>Close</Button> : <><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!creating && !dirty} onClick={() => void save()}>{creating ? 'Add responsibility' : 'Save responsibility'}</Button></>}</div>}>
      <Form layout="vertical" component="div" disabled={readOnly}>
        <Form.Item label="Name" required htmlFor="wfb-role-name" validateStatus={nameless ? 'error' : undefined} help={nameless ? 'Name is required.' : undefined}><Input id="wfb-role-name" maxLength={120} autoFocus={creating} value={draft.label} onChange={(e) => set({ label: e.target.value })} /></Form.Item>
        <Form.Item label="Description" htmlFor="wfb-role-about"><Input.TextArea id="wfb-role-about" autoSize={{ minRows: 2, maxRows: 5 }} maxLength={1000} value={draft.description ?? ''} onChange={(e) => set({ description: e.target.value })} /></Form.Item>
        <Form.Item label="Person" extra={draft.resolve.length > 1 ? 'The first rule that finds a person is used.' : undefined}>
          {readOnly ? <ol className="wfb-ways">{draft.resolve.map((r, i) => <li key={i}>{words(r)}</li>)}</ol>
            : <Lines<Resolver> name="line" numbered items={draft.resolve} onChange={(resolve) => set({ resolve })} addLabel={draft.resolve.length ? 'Add fallback' : 'Add person'} empty="None. Steps are unassigned." most={10} add={() => ({ type: 'field', path: '' })} render={(r, update) => <WayFields value={r} onChange={update} self={draft.key} check={check} />} />}
        </Form.Item>
        <Form.Item className="wfb-tick"><Checkbox checked={Boolean(draft.needsSetup)} onChange={(e) => set({ needsSetup: e.target.checked })}>Not set up yet. Staff see that someone else fills in.</Checkbox></Form.Item>
      </Form>
    </Drawer>
  );
}

function LaneDialog({ lane, onClose }: { lane: Lane; onClose: () => void }) {
  const editor = useEditor(); const { readOnly } = editor; const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const creating = !lane.key;
  const save = async () => {
    const v = await form.validateFields().catch(() => null) as { name: string; type: Lane['type']; description?: string } | null; if (!v) return;
    const next: Lane = { key: creating ? makeKey(v.name, editor.body.lanes.map((l) => l.key), 'l') : lane.key, name: v.name.trim(), type: v.type, description: v.description?.trim() || undefined };
    setBusy(true); const ok = await editor.savePart('lanes', next); setBusy(false); if (ok) { message.success(creating ? 'Lane added' : 'Lane saved'); onClose(); }
  };
  return (
    <Modal open width={480} title={creating ? 'Add lane' : readOnly ? 'Lane' : 'Edit lane'} okText={creating ? 'Add lane' : 'Save lane'} onOk={() => void save()} confirmLoading={busy} onCancel={onClose} footer={readOnly ? <Button onClick={onClose}>Close</Button> : undefined}>
      <Form form={form} layout="vertical" disabled={readOnly} initialValues={{ name: lane.name, type: lane.type, description: lane.description ?? '' }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} autoFocus={creating} /></Form.Item>
        <Form.Item name="type" label="People in this role" rules={[{ required: true, message: 'People in this role are required.' }]}><Select options={(Object.keys(LANE_TYPE_WORDS) as Lane['type'][]).map((t) => ({ value: t, label: LANE_TYPE_WORDS[t] }))} /></Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function People() {
  const editor = useEditor(); const { body, readOnly } = editor; const { modal, message } = App.useApp(); const words = useWayWords(); const [role, setRole] = useState<Responsibility | null>(null); const [lane, setLane] = useState<Lane | null>(null);
  const used = useMemo(() => new Map(body.responsibilities.map((r) => [r.key, body.steps.filter((s) => s.role === r.key || s.alsoInvolves?.includes(r.key) || s.escalation?.to === r.key)])), [body.responsibilities, body.steps]);
  const removeRole = (item: Responsibility) => {
    const names = [...(used.get(item.key) ?? []).map((s) => s.title), ...body.responsibilities.filter((r) => r.key !== item.key && r.resolve.some((x) => x.role === item.key)).map((r) => r.label)];
    if (names.length) { modal.info({ title: 'This responsibility is in use', content: `${count(names.length, 'step or responsibility', 'steps and responsibilities')} ${names.length === 1 ? 'names' : 'name'} it: ${names.slice(0, 4).map((n) => `“${n}”`).join(', ')}${names.length > 4 ? ' and others' : ''}. Choose someone else there first.` }); return; }
    modal.confirm({ title: `Delete “${item.label}”?`, content: 'It is removed from the draft only.', okText: 'Delete responsibility', okButtonProps: { danger: true }, onOk: async () => { if (await editor.removePart('responsibilities', item.key)) { message.success('Responsibility deleted'); setRole(null); } } });
  };
  const inLane = (key: string) => body.steps.filter((s) => s.lane === key).length;
  const removeLane = (item: Lane) => {
    const n = inLane(item.key); if (n || body.lanes.length === 1) { modal.info({ title: n ? 'This lane has steps' : 'This is the only lane', content: n ? `Move its ${count(n, 'step')} to another lane first.` : 'A workflow needs at least one lane.' }); return; }
    modal.confirm({ title: `Delete “${item.name}”?`, content: 'It is removed from the draft only.', okText: 'Delete lane', okButtonProps: { danger: true }, onOk: async () => { if (await editor.removePart('lanes', item.key)) message.success('Lane deleted'); } });
  };
  const moveLane = (index: number, by: number) => { const next = [...body.lanes]; const [one] = next.splice(index, 1); next.splice(index + by, 0, one!); void editor.saveBody({ ...body, lanes: next }); };
  return (
    <>
      <Section title="Responsibilities" count={body.responsibilities.length} extra={!readOnly && <Button icon={<Icon name="plus" />} onClick={() => setRole({ key: '', label: '', resolve: [] })}>Add responsibility</Button>}>
        <DataTable<Responsibility> opens={{ run: setRole }} rowKey="key" dataSource={body.responsibilities} pagination={false} cards={['who', 'state']} locale={{ emptyText: <Nothing title="No responsibilities" /> }} columns={[
          { title: 'Responsibility', key: 'name', width: '26%', render: (_, r) => <b>{r.label}</b> },
          { title: 'Who gets the work, in this order', key: 'who', className: 'ls-keep', render: (_, r) => (r.resolve.length ? <ol className="wfb-ways">{r.resolve.map((x, i) => <li key={i}>{words(x)}</li>)}</ol> : <span className="l-quiet l-plain">No one</span>) },
          { title: 'Used in', key: 'used', width: 110, render: (_, r) => (used.get(r.key)?.length ? count(used.get(r.key)!.length, 'step') : <span className="l-quiet l-plain">No step</span>) },
          { title: 'Status', key: 'state', width: 130, render: (_, r) => (!r.resolve.length ? <Status tone="bad">No person</Status> : r.needsSetup ? <Status tone="warn">Not set up</Status> : <Status tone="good">Ready</Status>) },
        ]} />
      </Section>
      <Section title="Lanes" count={body.lanes.length} extra={!readOnly && <Button icon={<Icon name="plus" />} onClick={() => setLane({ key: '', name: '', type: 'agency' })}>Add lane</Button>}>
        <DataTable<Lane> opens={{ run: setLane }} rowKey="key" dataSource={body.lanes} pagination={false} cards={['type']} columns={[
          { title: 'Lane', key: 'name', width: '26%', render: (_, l) => <b>{l.name}</b> },
          { title: 'Description', key: 'about', render: (_, l) => l.description ?? <span className="l-quiet l-plain">None</span> },
          { title: 'People in this role', key: 'type', width: 160, render: (_, l) => LANE_TYPE_WORDS[l.type] },
          { title: 'Used in', key: 'used', width: 110, render: (_, l) => (inLane(l.key) ? count(inLane(l.key), 'step') : <span className="l-quiet l-plain">No step</span>) },
          ...(readOnly ? [] : [{ key: 'actions', title: <span className="ss-sr-only">Actions</span>, width: 56, render: (_: unknown, l: Lane, i: number) => <Dropdown trigger={['click']} menu={{ items: [
            { key: 'up', label: 'Move up', disabled: i === 0, onClick: () => moveLane(i, -1) }, { key: 'down', label: 'Move down', disabled: i === body.lanes.length - 1, onClick: () => moveLane(i, 1) }, { type: 'divider' }, { key: 'delete', label: 'Delete', danger: true, onClick: () => removeLane(l) },
          ] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${l.name}`} /></Dropdown> }]),
        ]} />
      </Section>
      {role && <ResponsibilityPanel key={role.key || 'new'} item={role} onClose={() => setRole(null)} onRemove={() => removeRole(role)} />}
      {lane && <LaneDialog key={lane.key || 'new'} lane={lane} onClose={() => setLane(null)} />}
    </>
  );
}
