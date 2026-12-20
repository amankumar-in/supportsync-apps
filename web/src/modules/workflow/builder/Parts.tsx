// Tabs of the workflow editor that are lists: every step, the named deadlines, who does what (responsibilities
// and lanes), where a case starts, and the problems to fix.
import { ArrowDownOutlined, ArrowUpOutlined, CheckCircleFilled, DeleteOutlined, EditOutlined, PlusOutlined, SearchOutlined, WarningFilled } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Col, Empty, Form, Input, List, Modal, Row, Select, Space, Switch, Table, Tag, Tooltip, Typography } from 'antd';
import { useMemo, useState } from 'react';
import { ConditionEditor, describeConditions } from '../shared/ConditionEditor';
import { SOURCE_LABELS, type ClockDef, type Lane, type Resolver, type Responsibility, type StepDef } from '../types';
import { KIND_WORDS, LABELS, LANE_TYPE_WORDS, makeKey, ruleWords, useEditor } from './model';
import { NotConfirmedTag, RuleFields, SourceTag } from './StepPanel';

// ---------- Steps ----------

export function StepsTable() {
  const editor = useEditor();
  const { body, readOnly, options } = editor;
  const [search, setSearch] = useState('');
  const [phase, setPhase] = useState<string>();
  const [lane, setLane] = useState<string>();
  const [only, setOnly] = useState<string>();
  const roles = useMemo(() => new Map(body.responsibilities.map((r) => [r.key, r.label])), [body.responsibilities]);
  const phases = useMemo(() => new Map(body.phases.map((p) => [p.key, p])), [body.phases]);
  const term = search.trim().toLowerCase();
  const rows = body.steps.filter((s) => (!phase || s.phase === phase) && (!lane || s.lane === lane)
    && (!term || `${s.title} ${s.description} ${roles.get(s.role ?? '') ?? ''} ${s.key}`.toLowerCase().includes(term))
    && (!only || (only === 'unconfirmed' ? !s.source.confirmed || s.source.labels.includes('TV') : only === 'deadline' ? Boolean(s.deadline) : only === 'decision' ? s.kind === 'decision' : only === 'nobody' ? !s.role && !s.informational : only === 'auto' ? Boolean(s.onEnter?.length || s.onComplete?.length) : true)));
  const deadlineText = (step: StepDef) => {
    if (!step.deadline) return null;
    const clock = step.deadline.clock ? body.clocks.find((c) => c.key === step.deadline!.clock) : undefined;
    const confirmed = clock ? clock.confirmed : step.deadline.confirmed !== false;
    return <span className="wfb-chips"><span>{clock ? clock.name : ruleWords(step.deadline, body, options)}</span>{!confirmed && <Tag color="orange" variant="filled">Not confirmed</Tag>}</span>;
  };
  return (
    <>
      <div className="wfb-bar">
        <Input allowClear prefix={<SearchOutlined />} className="ss-list-search" placeholder="Search steps" aria-label="Search steps" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select allowClear className="wfb-filter" placeholder="Any phase" aria-label="Phase" value={phase} onChange={setPhase} showSearch={{ optionFilterProp: 'label' }} options={[...body.phases].sort((a, b) => a.n - b.n).map((p) => ({ value: p.key, label: `${p.n}. ${p.title}` }))} />
        <Select allowClear className="wfb-filter-sm" placeholder="Any lane" aria-label="Lane" value={lane} onChange={setLane} options={body.lanes.map((l) => ({ value: l.key, label: l.name }))} />
        <Select allowClear className="wfb-filter-sm" placeholder="Show all" aria-label="Show only" value={only} onChange={setOnly} options={[{ value: 'unconfirmed', label: 'Not confirmed' }, { value: 'deadline', label: 'With a deadline' }, { value: 'decision', label: 'Decisions' }, { value: 'nobody', label: 'Nobody responsible' }, { value: 'auto', label: 'With automatic actions' }]} />
        <span className="ss-toolbar-spacer" />
        <Typography.Text type="secondary">{rows.length} of {body.steps.length}</Typography.Text>
        {!readOnly && <Button type="primary" icon={<PlusOutlined />} onClick={() => editor.newStep({ phase: phase ?? body.phases[0]?.key ?? '' })}>Add step</Button>}
      </div>
      <Table<StepDef>
        rowKey="key" size="middle" dataSource={rows} scroll={{ x: 'max-content' }} className="wfb-table" pagination={{ pageSize: 25, showSizeChanger: true, hideOnSinglePage: true, showTotal: (total, range) => `${range[0]}–${range[1]} of ${total}` }}
        onRow={(row) => ({ onDoubleClick: () => editor.openStep(row.key) })}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={term || phase || lane || only ? 'No steps match.' : 'No steps yet.'} /> }}
        columns={[
          { title: 'Step', dataIndex: 'title', width: 340, render: (title: string, row) => <Button type="link" className="wfb-link-cell" onClick={() => editor.openStep(row.key)}>{title}</Button> },
          { title: 'Kind', dataIndex: 'kind', render: (kind: StepDef['kind']) => KIND_WORDS[kind], filters: Object.entries(KIND_WORDS).map(([value, text]) => ({ value, text })), onFilter: (value, row) => row.kind === value },
          { title: 'Phase', dataIndex: 'phase', render: (key: string) => { const p = phases.get(key); return p ? <Typography.Text ellipsis={{ tooltip: p.title }} className="wfb-phase-cell">{p.n}. {p.title}</Typography.Text> : key; }, sorter: (a, b) => (phases.get(a.phase)?.n ?? 0) - (phases.get(b.phase)?.n ?? 0) },
          { title: 'Who is responsible', render: (_, row) => row.roleLabel ?? roles.get(row.role ?? '') ?? <span className="ss-empty">{row.informational ? 'For information' : 'Nobody'}</span> },
          { title: 'Deadline', render: (_, row) => deadlineText(row) ?? <span className="ss-empty">—</span> },
          { title: 'Next', render: (_, row) => (row.next.length ? `${row.next.length} ${row.next.length === 1 ? 'arrow' : 'arrows'}` : row.ends ? 'Ends' : <span className="ss-empty">—</span>) },
          { title: 'Source', render: (_, row) => <span className="wfb-chips">{row.source.labels.map((l) => <SourceTag key={l} label={l} />)}{!row.source.confirmed && !row.source.labels.includes('TV') && <NotConfirmedTag />}</span> },
        ]}
      />
    </>
  );
}

// ---------- Named deadlines ----------

function ClockModal({ clock, creating, onClose }: { clock: ClockDef | null; creating: boolean; onClose: () => void }) {
  const editor = useEditor();
  const { body, readOnly } = editor;
  const { message } = App.useApp();
  const [draft, setDraft] = useState<ClockDef | null>(clock);
  const [busy, setBusy] = useState(false);
  if (!clock || !draft) return null;
  const set = (patch: Partial<ClockDef>) => setDraft({ ...draft, ...patch });
  const confirming = draft.confirmed && !clock.confirmed;
  const save = async () => {
    if (!draft.name.trim()) { message.error('Give the deadline a name.'); return; }
    if (draft.confirmed && draft.label === 'TV') { message.error('A confirmed deadline needs a source: law, the plan or your agency.'); return; }
    if (draft.confirmed && (creating || confirming) && draft.label !== 'AGENCY' && draft.label !== 'SS' && !draft.confirmationNote?.trim()) { message.error('Say how this was confirmed: the document, its edition and the date.'); return; }
    if (confirming && !draft.confirmationNote?.trim()) { message.error('Say how this was confirmed: the document, its edition and the date.'); return; }
    const next: ClockDef = { ...draft, name: draft.name.trim(), key: creating ? makeKey(draft.name, body.clocks.map((c) => c.key), 'c') : draft.key };
    if (!next.confirmed) delete next.confirmationNote;
    for (const key of Object.keys(next) as Array<keyof ClockDef>) if (next[key] === undefined) delete next[key];
    setBusy(true);
    const ok = await editor.savePart('clocks', next);
    setBusy(false);
    if (ok) { message.success(confirming ? 'Deadline confirmed. From the next published version it becomes a due date.' : 'Deadline saved'); onClose(); }
  };
  return (
    <Modal open width={680} title={creating ? 'New deadline' : draft.name} okText="Save" onOk={() => void save()} confirmLoading={busy} onCancel={onClose} destroyOnHidden footer={readOnly ? <Button onClick={onClose}>Close</Button> : undefined}>
      <Form layout="vertical" disabled={readOnly}>
        <Form.Item label="Name" required><Input maxLength={160} autoFocus={creating} placeholder="For example: Assessment due" value={draft.name} onChange={(e) => set({ name: e.target.value })} /></Form.Item>
        <Form.Item label="Due"><RuleFields value={draft} onChange={(patch) => set(patch as Partial<ClockDef>)} skipClock={draft.key} /></Form.Item>
        <Row gutter={12}>
          <Col xs={24} sm={12}><Form.Item label="Where it comes from"><Select value={draft.label} onChange={(label) => set({ label, ...(label === 'TV' ? { confirmed: false } : {}) })} options={LABELS.map((l) => ({ value: l, label: SOURCE_LABELS[l].text }))} /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item label="Whose deadline it is" tooltip="A plan’s own deadline is shown as “the plan’s deadline” and is never counted as a staff failure."><Select value={draft.party ?? 'agency'} onChange={(party) => set({ party })} options={[{ value: 'agency', label: 'Our agency' }, { value: 'plan', label: 'The health plan' }, { value: 'state', label: 'The state' }]} /></Form.Item></Col>
        </Row>
        <Form.Item label="Source, in plain words" extra="Which document this comes from and its edition. Staff see this sentence next to the due date."><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={2000} value={draft.text} onChange={(e) => set({ text: e.target.value })} /></Form.Item>
        <div className="wfb-box">
          <Form.Item label="Confirmed" className="ss-tight" extra={draft.confirmed ? 'It becomes a real due date on cases.' : 'Shown as “Not confirmed”. It never becomes a due date, is never counted as overdue and is never escalated.'}>
            <Switch checked={draft.confirmed} disabled={draft.label === 'TV' || readOnly} onChange={(confirmed) => set({ confirmed })} checkedChildren="Yes" unCheckedChildren="No" />
          </Form.Item>
          {draft.label === 'TV' && <Typography.Text type="secondary">“To verify” deadlines cannot be confirmed. Choose where it comes from first.</Typography.Text>}
          {draft.confirmed && <Form.Item label="How it was confirmed" className="ss-tight" required={confirming}><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} placeholder="Document, edition and date. For example: CenCal ECM provider contract, exhibit B, signed 3 March 2027." value={draft.confirmationNote ?? ''} onChange={(e) => set({ confirmationNote: e.target.value })} /></Form.Item>}
        </div>
        <Row gutter={12} className="ss-gap-top">
          <Col xs={24} sm={12}><Form.Item label="Warn this many days ahead" extra="Type a number and press Enter."><Select mode="tags" open={false} suffixIcon={null} tokenSeparators={[',', ' ']} value={(draft.leadTimes ?? []).map(String)} onChange={(values: string[]) => set({ leadTimes: [...new Set(values.map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 365))].sort((a, b) => b - a) })} /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item label="If it falls on a day off"><Select value={draft.roll ?? 'none'} onChange={(roll) => set({ roll })} options={[{ value: 'none', label: 'Leave it on that day' }, { value: 'next_business_day', label: 'Move to the next business day' }, { value: 'previous_business_day', label: 'Move to the business day before' }]} /></Form.Item></Col>
        </Row>
      </Form>
    </Modal>
  );
}

export function ClocksEditor() {
  const editor = useEditor();
  const { body, readOnly, options } = editor;
  const { modal, message } = App.useApp();
  const [editing, setEditing] = useState<{ clock: ClockDef; creating: boolean } | null>(null);
  const [search, setSearch] = useState('');
  const usedBy = useMemo(() => {
    const map = new Map<string, StepDef[]>();
    for (const step of body.steps) for (const key of [step.deadline?.clock, ...(step.deadline?.variants ?? []).map((v) => v.clock), step.clock]) if (key) map.set(key, [...(map.get(key) ?? []), step]);
    return map;
  }, [body.steps]);
  const rows = body.clocks.filter((c) => `${c.name} ${c.text}`.toLowerCase().includes(search.trim().toLowerCase()));
  const unconfirmed = body.clocks.filter((c) => !c.confirmed).length;
  const remove = (clock: ClockDef) => {
    const users = usedBy.get(clock.key) ?? [];
    if (users.length) { message.warning(`${users.length} ${users.length === 1 ? 'step uses' : 'steps use'} this deadline (for example “${users[0]!.title}”). Change those steps first.`); return; }
    modal.confirm({ title: `Delete the deadline “${clock.name}”?`, okText: 'Delete', okButtonProps: { danger: true }, onOk: () => editor.removePart('clocks', clock.key) });
  };
  return (
    <>
      {unconfirmed > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${unconfirmed} of ${body.clocks.length} deadlines are not confirmed`} description="An unconfirmed deadline is shown to staff as “Not confirmed” with a suggested date. It never becomes a due date. Confirm one by opening it and recording the document that settles it." />}
      <div className="wfb-bar">
        <Input allowClear prefix={<SearchOutlined />} className="ss-list-search" placeholder="Search deadlines" aria-label="Search deadlines" value={search} onChange={(e) => setSearch(e.target.value)} />
        <span className="ss-toolbar-spacer" />
        {!readOnly && <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({ creating: true, clock: { key: '', name: '', amount: 30, unit: 'calendar_days', direction: 'after', anchor: { type: 'workflow_started' }, label: 'AGENCY', text: '', confirmed: true, party: 'agency' } })}>New deadline</Button>}
      </div>
      <Table<ClockDef>
        rowKey="key" size="middle" dataSource={rows} scroll={{ x: 'max-content' }} className="wfb-table" pagination={{ pageSize: 25, hideOnSinglePage: true }}
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No named deadlines. A step can still carry its own rule." /> }}
        columns={[
          { title: 'Deadline', dataIndex: 'name', width: 300, render: (name: string, row) => <Button type="link" className="wfb-link-cell" onClick={() => setEditing({ clock: row, creating: false })}>{name}</Button> },
          { title: 'Rule', render: (_, row) => ruleWords(row, body, options) },
          { title: 'Source', dataIndex: 'label', render: (label: ClockDef['label']) => <SourceTag label={label} />, filters: LABELS.map((l) => ({ value: l, text: SOURCE_LABELS[l].text })), onFilter: (value, row) => row.label === value },
          { title: 'Status', dataIndex: 'confirmed', render: (confirmed: boolean) => (confirmed ? <Tag color="green" variant="filled">Confirmed</Tag> : <Tag color="orange" variant="filled">Not confirmed</Tag>), filters: [{ value: true, text: 'Confirmed' }, { value: false, text: 'Not confirmed' }], onFilter: (value, row) => row.confirmed === value },
          { title: 'Whose', dataIndex: 'party', render: (party: ClockDef['party']) => (party === 'plan' ? 'The plan' : party === 'state' ? 'The state' : 'Our agency') },
          { title: 'Used by', render: (_, row) => { const users = usedBy.get(row.key) ?? []; return users.length ? <Tooltip title={users.slice(0, 6).map((s) => s.title).join(' · ')}><Button type="link" size="small" className="wfb-link-cell" onClick={() => editor.openStep(users[0]!.key)}>{users.length} {users.length === 1 ? 'step' : 'steps'}</Button></Tooltip> : <span className="ss-empty">Not used</span>; } },
          ...(readOnly ? [] : [{ key: 'x', title: <span className="ss-sr-only">Actions</span>, width: 48, render: (_: unknown, row: ClockDef) => <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`Delete ${row.name}`} onClick={() => remove(row)} /> }]),
        ]}
      />
      <ClockModal key={editing ? `${editing.clock.key}-${editing.creating}` : 'none'} clock={editing?.clock ?? null} creating={Boolean(editing?.creating)} onClose={() => setEditing(null)} />
    </>
  );
}

// ---------- Who does what ----------

const PICK_WORDS: Record<string, string> = { least_loaded: 'whoever has the least open work', round_robin: 'the next person in turn', first: 'the first person' };
const RESOLVER_KINDS = [
  { value: 'field', label: 'A person named on the record' }, { value: 'agency_role', label: 'Someone with an agency role' }, { value: 'team', label: 'Someone in a team' }, { value: 'users', label: 'Named people' },
  { value: 'supervisor_of', label: 'The supervisor of…' }, { value: 'team_lead_of', label: 'The team lead of…' }, { value: 'responsibility', label: 'Whoever holds another responsibility' },
];

function useResolverWords() {
  const { body, options } = useEditor();
  return (r: Resolver): string => {
    const pick = PICK_WORDS[String(r.pick ?? 'least_loaded')] ?? '';
    const roleLabel = (key: unknown) => body.responsibilities.find((x) => x.key === key)?.label ?? String(key ?? '?');
    switch (r.type) {
      case 'field': return `The person in “${String(r.path ?? '').replace(/^subject\./, '').replace(/_id$/, '').replace(/[._]/g, ' ')}” on the record`;
      case 'agency_role': return `${options?.roles.find((x) => x.key === r.roleKey)?.name ?? String(r.roleKey)}: ${pick}`;
      case 'team': return `Team ${options?.teams.find((x) => x.id === r.teamId)?.name ?? '(not found)'}: ${pick}`;
      case 'users': return `${((r.userIds as string[] | undefined) ?? []).map((id) => options?.people.find((p) => p.id === id)?.name ?? 'someone').join(', ') || 'Nobody chosen'}: ${pick}`;
      case 'supervisor_of': return `The supervisor of the ${roleLabel(r.role)}`;
      case 'team_lead_of': return `The team lead of the ${roleLabel(r.role)}`;
      case 'responsibility': return `Whoever is the ${roleLabel(r.role)}`;
      default: return 'A rule this screen does not know';
    }
  };
}

function ResolverRow({ value, onChange, self }: { value: Resolver; onChange: (value: Resolver) => void; self: string }) {
  const { body, options, subject } = useEditor();
  const fields = [
    ...(options?.objects.find((o) => o.key === subject)?.fields ?? []).filter((f) => f.type === 'user').map((f) => ({ value: `subject.${f.key}`, label: f.label })),
    { value: 'subject.owner_id', label: 'Owner' },
    ...(body.context ?? []).map((c) => ({ value: `${c.alias}.owner_id`, label: `Owner of the ${c.alias.replace(/_/g, ' ')}` })),
  ];
  const pick = <Select className="wfb-pick" aria-label="How to choose" value={(value.pick as string) ?? 'least_loaded'} onChange={(p) => onChange({ ...value, pick: p })} options={Object.entries(PICK_WORDS).map(([k, label]) => ({ value: k, label }))} />;
  const others = body.responsibilities.filter((r) => r.key !== self).map((r) => ({ value: r.key, label: r.label }));
  return (
    <div className="wfb-inline">
      <Select className="wfb-resolver-kind" aria-label="Kind of rule" value={value.type} options={RESOLVER_KINDS}
        onChange={(type) => onChange(type === 'field' ? { type, path: fields[0]?.value ?? 'subject.owner_id' } : type === 'agency_role' ? { type, roleKey: options?.roles[0]?.key ?? '', pick: 'least_loaded' } : type === 'team' ? { type, teamId: options?.teams[0]?.id ?? '', pick: 'least_loaded' } : type === 'users' ? { type, userIds: [], pick: 'least_loaded' } : { type, role: others[0]?.value ?? '' })} />
      {value.type === 'field' && <Select className="wfb-grow" showSearch={{ optionFilterProp: 'label' }} aria-label="Field" value={value.path as string} onChange={(path) => onChange({ ...value, path })} options={fields.some((f) => f.value === value.path) ? fields : [...fields, { value: String(value.path), label: String(value.path) }]} />}
      {value.type === 'agency_role' && <><Select className="wfb-grow" showSearch={{ optionFilterProp: 'label' }} aria-label="Role" value={value.roleKey as string} onChange={(roleKey) => onChange({ ...value, roleKey })} options={(options?.roles ?? []).map((r) => ({ value: r.key, label: r.name }))} />{pick}</>}
      {value.type === 'team' && <><Select className="wfb-grow" aria-label="Team" placeholder={options?.teams.length ? 'Choose a team' : 'No teams yet (Setup → Users and teams)'} value={(value.teamId as string) || undefined} onChange={(teamId) => onChange({ ...value, teamId })} options={(options?.teams ?? []).map((t) => ({ value: t.id, label: t.name }))} />{pick}</>}
      {value.type === 'users' && <><Select mode="multiple" className="wfb-grow" showSearch={{ optionFilterProp: 'label' }} aria-label="People" placeholder="Choose people" value={(value.userIds as string[]) ?? []} onChange={(userIds) => onChange({ ...value, userIds })} options={(options?.people ?? []).map((p) => ({ value: p.id, label: p.name }))} />{pick}</>}
      {(value.type === 'supervisor_of' || value.type === 'team_lead_of' || value.type === 'responsibility') && <Select className="wfb-grow" aria-label="Responsibility" value={(value.role as string) || undefined} onChange={(role) => onChange({ ...value, role })} options={others} placeholder="Choose a responsibility" />}
    </div>
  );
}

function ResponsibilityModal({ item, creating, onClose }: { item: Responsibility | null; creating: boolean; onClose: () => void }) {
  const editor = useEditor();
  const { body, readOnly } = editor;
  const { message } = App.useApp();
  const [draft, setDraft] = useState<Responsibility | null>(item);
  const [busy, setBusy] = useState(false);
  if (!item || !draft) return null;
  const setRule = (rules: Resolver[]) => setDraft({ ...draft, resolve: rules });
  const move = (index: number, delta: number) => { const next = [...draft.resolve]; const to = index + delta; if (to < 0 || to >= next.length) return; [next[index], next[to]] = [next[to]!, next[index]!]; setRule(next); };
  const save = async () => {
    if (!draft.label.trim()) { message.error('Give the responsibility a name.'); return; }
    const next: Responsibility = { ...draft, label: draft.label.trim(), key: creating ? makeKey(draft.label, body.responsibilities.map((r) => r.key), 'r') : draft.key };
    if (!next.description) delete next.description;
    if (!next.needsSetup) delete next.needsSetup;
    setBusy(true);
    const ok = await editor.savePart('responsibilities', next);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal open width={720} title={creating ? 'New responsibility' : draft.label} okText="Save" onOk={() => void save()} confirmLoading={busy} onCancel={onClose} destroyOnHidden footer={readOnly ? <Button onClick={onClose}>Close</Button> : undefined}>
      <Form layout="vertical" disabled={readOnly}>
        <Form.Item label="Name" required extra="The words staff see on a step, for example “Lead Care Manager”."><Input maxLength={120} autoFocus={creating} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} /></Form.Item>
        <Form.Item label="What this person does"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={1000} value={draft.description ?? ''} onChange={(e) => setDraft({ ...draft, description: e.target.value })} /></Form.Item>
        <Typography.Text strong>How SupportSync finds the person</Typography.Text>
        <Typography.Paragraph type="secondary">Rules are tried from the top. The first one that gives a person wins.</Typography.Paragraph>
        <div className="wfb-list">
          {draft.resolve.length === 0 && <Alert type="warning" showIcon title="No rules yet, so steps with this responsibility get no owner." />}
          {draft.resolve.map((rule, index) => (
            <div className="wfb-list-row" key={index}>
              <span className="wfb-order">{index + 1}</span>
              <div className="wfb-list-body"><ResolverRow value={rule} onChange={(value) => setRule(draft.resolve.map((r, i) => (i === index ? value : r)))} self={draft.key} /></div>
              {!readOnly && (
                <div className="wfb-list-tools">
                  <Button type="text" size="small" icon={<ArrowUpOutlined />} aria-label="Try earlier" disabled={index === 0} onClick={() => move(index, -1)} />
                  <Button type="text" size="small" icon={<ArrowDownOutlined />} aria-label="Try later" disabled={index === draft.resolve.length - 1} onClick={() => move(index, 1)} />
                  <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label="Remove rule" onClick={() => setRule(draft.resolve.filter((_, i) => i !== index))} />
                </div>
              )}
            </div>
          ))}
          {!readOnly && draft.resolve.length < 10 && <div><Button icon={<PlusOutlined />} onClick={() => setRule([...draft.resolve, { type: 'agency_role', roleKey: editor.options?.roles[0]?.key ?? '', pick: 'least_loaded' }])}>Add a rule</Button></div>}
        </div>
        <Form.Item className="ss-gap-top"><Checkbox checked={Boolean(draft.needsSetup)} onChange={(e) => setDraft({ ...draft, needsSetup: e.target.checked })}>Still needs setting up (staff see that the work is falling to the fallback)</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}

function LaneModal({ lane, creating, onClose }: { lane: Lane | null; creating: boolean; onClose: () => void }) {
  const editor = useEditor();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  if (!lane) return null;
  const save = async () => {
    const values = await form.validateFields();
    const next: Lane = { key: creating ? makeKey(values.name, editor.body.lanes.map((l) => l.key), 'l') : lane.key, name: values.name.trim(), type: values.type, ...(values.description?.trim() ? { description: values.description.trim() } : {}) };
    setBusy(true);
    const ok = lane.description && !next.description ? await editor.saveBody({ ...editor.body, lanes: editor.body.lanes.map((l) => (l.key === next.key ? next : l)) }) : await editor.savePart('lanes', next);
    setBusy(false);
    if (ok) onClose();
  };
  return (
    <Modal open title={creating ? 'New lane' : lane.name} okText="Save" onOk={() => void save()} confirmLoading={busy} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ name: lane.name, type: lane.type, description: lane.description ?? '' }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Give the lane a name.' }, { max: 120 }]}><Input autoFocus /></Form.Item>
        <Form.Item name="type" label="Who this is"><Select options={(Object.keys(LANE_TYPE_WORDS) as Lane['type'][]).map((t) => ({ value: t, label: LANE_TYPE_WORDS[t] }))} /></Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} /></Form.Item>
      </Form>
    </Modal>
  );
}

export function PeopleEditor() {
  const editor = useEditor();
  const { body, readOnly } = editor;
  const { modal, message } = App.useApp();
  const words = useResolverWords();
  const [role, setRole] = useState<{ item: Responsibility; creating: boolean } | null>(null);
  const [lane, setLane] = useState<{ lane: Lane; creating: boolean } | null>(null);
  const count = (key: string) => body.steps.filter((s) => s.role === key || s.alsoInvolves?.includes(key) || s.escalation?.to === key).length;
  const removeRole = (item: Responsibility) => {
    const used = count(item.key) + body.responsibilities.filter((r) => r.resolve.some((x) => x.role === item.key)).length;
    if (used) { message.warning(`“${item.label}” is used by ${used} ${used === 1 ? 'step or rule' : 'steps or rules'}. Change those first.`); return; }
    modal.confirm({ title: `Delete “${item.label}”?`, okText: 'Delete', okButtonProps: { danger: true }, onOk: () => editor.removePart('responsibilities', item.key) });
  };
  const removeLane = (item: Lane) => {
    const used = body.steps.filter((s) => s.lane === item.key).length;
    if (used) { message.warning(`${used} ${used === 1 ? 'step is' : 'steps are'} in the lane “${item.name}”. Move them first.`); return; }
    if (body.lanes.length === 1) { message.warning('A workflow needs at least one lane.'); return; }
    modal.confirm({ title: `Delete the lane “${item.name}”?`, okText: 'Delete', okButtonProps: { danger: true }, onOk: () => editor.removePart('lanes', item.key) });
  };
  const moveLane = (index: number, delta: number) => { const next = [...body.lanes]; const to = index + delta; if (to < 0 || to >= next.length) return; [next[index], next[to]] = [next[to]!, next[index]!]; void editor.saveBody({ ...body, lanes: next }); };
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={15}>
        <Card title="Responsibilities" extra={!readOnly && <Button icon={<PlusOutlined />} onClick={() => setRole({ creating: true, item: { key: '', label: '', resolve: [] } })}>New responsibility</Button>}>
          <Typography.Paragraph type="secondary">A step names a responsibility, not a person. These rules turn each one into a person on every case, so a change of staff never means editing steps.</Typography.Paragraph>
          <List
            dataSource={body.responsibilities} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No responsibilities yet." /> }}
            renderItem={(item) => (
              <List.Item actions={[<Button key="e" type="text" icon={<EditOutlined />} aria-label={`${readOnly ? 'Open' : 'Edit'} ${item.label}`} onClick={() => setRole({ item, creating: false })} />, ...(readOnly ? [] : [<Button key="d" type="text" danger icon={<DeleteOutlined />} aria-label={`Delete ${item.label}`} onClick={() => removeRole(item)} />])]}>
                <List.Item.Meta
                  title={<Space size={6} wrap><span>{item.label}</span><Tag>{count(item.key)} steps</Tag>{item.needsSetup && <Tag color="orange" variant="filled">Needs setting up</Tag>}{!item.resolve.length && <Tag color="red" variant="filled">No rule</Tag>}</Space>}
                  description={<>{item.description && <div>{item.description}</div>}<ol className="wfb-rules">{item.resolve.map((r, i) => <li key={i}>{words(r)}</li>)}</ol></>}
                />
              </List.Item>
            )}
          />
        </Card>
      </Col>
      <Col xs={24} xl={9}>
        <Card title="Lanes" extra={!readOnly && <Button icon={<PlusOutlined />} onClick={() => setLane({ creating: true, lane: { key: '', name: '', type: 'agency' } })}>New lane</Button>}>
          <Typography.Paragraph type="secondary">The rows of the flow chart: whose step it is. Steps of the plan, the state or the member are shown so staff see the whole picture, but only your agency’s steps become tasks.</Typography.Paragraph>
          <List
            dataSource={body.lanes}
            renderItem={(item, index) => (
              <List.Item actions={readOnly ? [] : [
                <Button key="u" type="text" size="small" icon={<ArrowUpOutlined />} aria-label={`Move ${item.name} up`} disabled={index === 0} onClick={() => moveLane(index, -1)} />,
                <Button key="n" type="text" size="small" icon={<ArrowDownOutlined />} aria-label={`Move ${item.name} down`} disabled={index === body.lanes.length - 1} onClick={() => moveLane(index, 1)} />,
                <Button key="e" type="text" size="small" icon={<EditOutlined />} aria-label={`Edit ${item.name}`} onClick={() => setLane({ lane: item, creating: false })} />,
                <Button key="d" type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`Delete ${item.name}`} onClick={() => removeLane(item)} />,
              ]}>
                <List.Item.Meta title={<Space size={6} wrap><span>{item.name}</span><Tag>{LANE_TYPE_WORDS[item.type]}</Tag></Space>} description={item.description} />
              </List.Item>
            )}
          />
        </Card>
      </Col>
      <ResponsibilityModal key={role ? `${role.item.key}-${role.creating}` : 'none-r'} item={role?.item ?? null} creating={Boolean(role?.creating)} onClose={() => setRole(null)} />
      <LaneModal key={lane ? `${lane.lane.key}-${lane.creating}` : 'none-l'} lane={lane?.lane ?? null} creating={Boolean(lane?.creating)} onClose={() => setLane(null)} />
    </Row>
  );
}

// ---------- Where a case starts ----------

type StartRule = NonNullable<ReturnType<typeof useEditor>['body']['start']>[number];

export function StartEditor() {
  const editor = useEditor();
  const { body, readOnly, subject } = editor;
  const [rules, setRules] = useState<StartRule[]>(body.start ?? []);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [seen, setSeen] = useState(body.start);
  if (seen !== body.start && !dirty) { setSeen(body.start); setRules(body.start ?? []); }
  const change = (next: StartRule[]) => { setRules(next); setDirty(true); };
  const update = (index: number, patch: Partial<StartRule>) => change(rules.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const move = (index: number, delta: number) => { const next = [...rules]; const to = index + delta; if (to < 0 || to >= next.length) return; [next[index], next[to]] = [next[to]!, next[index]!]; change(next); };
  const save = async () => {
    setBusy(true);
    const cleaned = rules.map((r) => { const out: StartRule = { ...r }; if (!out.when || !out.when.conditions.length) delete out.when; if (!out.step) delete out.step; if (!out.skip) delete out.skip; if (!out.note) delete out.note; return out; });
    const ok = await editor.saveBody({ ...body, start: cleaned });
    setBusy(false);
    if (ok) setDirty(false);
  };
  const stepOptions = [...body.phases].sort((a, b) => a.n - b.n).map((p) => ({ label: `${p.n}. ${p.title}`, options: body.steps.filter((s) => s.phase === p.key).map((s) => ({ value: s.key, label: s.title })) })).filter((g) => g.options.length);
  const hasDefault = rules.some((r) => !r.when || !r.when.conditions.length);
  return (
    <Card title="Where a case begins" extra={!readOnly && <Space><Button icon={<PlusOutlined />} onClick={() => change([...rules.filter((r) => r.when?.conditions.length), { when: { match: 'all', conditions: [] }, step: body.phases[0]?.entry[0] }, ...rules.filter((r) => !r.when?.conditions.length)])}>Add a starting point</Button><Button type="primary" disabled={!dirty} loading={busy} onClick={() => void save()}>Save</Button></Space>}>
      <Typography.Paragraph type="secondary">Checked from the top; the first one that fits is used. This lets a case that is already under way (for example an episode that is already enrolled) start in the middle instead of at step one. Keep one starting point with no condition as the usual start.</Typography.Paragraph>
      {!hasDefault && <Alert type="warning" showIcon className="ss-gap-bottom" title="Add a usual starting point: one with no condition." />}
      <div className="wfb-list">
        {rules.map((rule, index) => {
          const conditional = Boolean(rule.when);
          return (
            <div className="wfb-list-row" key={index}>
              <span className="wfb-order">{index + 1}</span>
              <div className="wfb-list-body wfb-stack">
                {readOnly ? <Typography.Text strong>{rule.when?.conditions.length ? `When ${describeConditions(subject, rule.when) || 'a condition holds'}` : 'Otherwise (the usual start)'}</Typography.Text> : (
                  <>
                    <Checkbox checked={!conditional} onChange={(e) => update(index, { when: e.target.checked ? undefined : { match: 'all', conditions: [] } })}>The usual start (no condition)</Checkbox>
                    {conditional && <ConditionEditor object={subject} value={rule.when} onChange={(when) => update(index, { when: when ?? { match: 'all', conditions: [] } })} emptyText="Add the condition for this starting point." allowChanged={false} />}
                  </>
                )}
                <div className="wfb-inline">
                  <Select className="wfb-start-kind" aria-label="What happens" disabled={readOnly} value={rule.skip ? 'skip' : 'step'} onChange={(value) => update(index, value === 'skip' ? { skip: true, step: undefined } : { skip: undefined, step: body.phases[0]?.entry[0] })} options={[{ value: 'step', label: 'Start at' }, { value: 'skip', label: 'Do not start the workflow' }]} />
                  {!rule.skip && <Select className="wfb-grow" showSearch={{ optionFilterProp: 'label' }} aria-label="Starting step" disabled={readOnly} placeholder="The first step of the first phase" allowClear value={rule.step} onChange={(step) => update(index, { step: step ?? undefined })} options={stepOptions} />}
                </div>
                <Input placeholder="Note for whoever reads this later (optional)" aria-label="Note" disabled={readOnly} value={rule.note ?? ''} onChange={(e) => update(index, { note: e.target.value })} />
              </div>
              {!readOnly && (
                <div className="wfb-list-tools">
                  <Button type="text" size="small" icon={<ArrowUpOutlined />} aria-label="Check earlier" disabled={index === 0} onClick={() => move(index, -1)} />
                  <Button type="text" size="small" icon={<ArrowDownOutlined />} aria-label="Check later" disabled={index === rules.length - 1} onClick={() => move(index, 1)} />
                  <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label="Remove starting point" onClick={() => change(rules.filter((_, i) => i !== index))} />
                </div>
              )}
            </div>
          );
        })}
        {rules.length === 0 && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No starting points." />}
      </div>
    </Card>
  );
}

// ---------- Problems ----------

export function ProblemsList({ problems, soft, onTab }: { problems: string[]; soft: Array<{ message: string; step?: string; tab?: string }>; onTab: (tab: string) => void }) {
  const editor = useEditor();
  const { body, readOnly } = editor;
  // The server names the step in quotes at the start of most messages; use that to jump to it.
  const stepFor = (text: string) => { const match = /[“"]([^”"]+)[”"]/.exec(text); return match ? body.steps.find((s) => s.title === match[1]) ?? body.steps.find((s) => s.key === match[1]) : undefined; };
  return (
    <Row gutter={[16, 16]}>
      <Col xs={24} xl={12}>
        <Card title={<Space><WarningFilled className={problems.length ? 'wfb-bad' : 'wfb-good'} />To fix before publishing ({problems.length})</Space>}>
          {readOnly && <Typography.Paragraph type="secondary">Problems are checked on the draft.</Typography.Paragraph>}
          {!problems.length ? <div className="wfb-allgood"><CheckCircleFilled className="wfb-good" /> Nothing stands in the way of publishing.</div> : (
            <List dataSource={problems} renderItem={(text) => { const step = stepFor(text); return <List.Item actions={step ? [<Button key="go" type="link" onClick={() => editor.openStep(step.key)}>Open step</Button>] : /starting point/i.test(text) ? [<Button key="go" type="link" onClick={() => onTab('start')}>Starting points</Button>] : []}>{text}</List.Item>; }} />
          )}
        </Card>
      </Col>
      <Col xs={24} xl={12}>
        <Card title={`Worth a look (${soft.length})`}>
          <Typography.Paragraph type="secondary">These do not stop you publishing. They point at steps that cannot be reached, have nobody responsible, or lead nowhere.</Typography.Paragraph>
          {!soft.length ? <div className="wfb-allgood"><CheckCircleFilled className="wfb-good" /> Nothing to flag.</div> : (
            <List pagination={soft.length > 12 ? { pageSize: 12, size: 'small' } : false} dataSource={soft} renderItem={(item) => <List.Item actions={item.step ? [<Button key="go" type="link" onClick={() => editor.openStep(item.step!)}>Open step</Button>] : item.tab ? [<Button key="go" type="link" onClick={() => onTab(item.tab!)}>Show</Button>] : []}>{item.message}</List.Item>} />
          )}
        </Card>
      </Col>
    </Row>
  );
}
