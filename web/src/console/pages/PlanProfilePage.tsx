// One health plan or county: its rules with the document behind each, how it is reached, what of it is in SupportSync, and the agencies that work with it.
// Precedents: a plan's page in Salesforce Health Cloud; InterQual's criteria with their edition and date.
import { Button, Drawer, Form, Input, Modal, Select, Space } from 'antd';
import { useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { count, formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Choose, searchBox } from '../../ui/Choose';
import { Columns, Facts, Notice, Nothing, Page, Section, Side } from '../../ui/Page';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState, Status } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';

type Kind = 'law' | 'contract' | 'suggestion'; interface Waits { id: string; by: string }
interface RuleOption { value: string; label: string; unit: string | null; choices: Array<{ value: string; label: string }> | null; state: string | null }
interface Value { program: string; programName: string; key: string; label: string; group: string; value: string | null; text: string; layer: 'state' | 'county' | 'plan' | 'start' | null; kind: Kind | null; confirmed: boolean; source: string | null; link: string | null; looser: boolean; state: { text: string; source: string | null } | null; version: string | null; waits: Waits | null }
interface Version { id: string; program: string; rule: string; version: number; raw: string; value: string; kind: Kind; state: 'draft' | 'confirmed' | 'retired'; source: string | null; document: string | null; edition: string | null; page: string | null; link: string | null; from: string | null; to: string | null; enteredBy: string; enteredAt: string; confirmedBy: string | null; confirmedAt: string | null; retiredBy: string | null; retiredAt: string | null; retiredReason: string | null; looser: boolean; later: boolean; mine: boolean; waits: Waits | null }
interface Contact { id: string; department: string; phone: string | null; email: string | null; page: string | null; source: string; checkedOn: string; by: string }
interface Serves { id: string; key: string; name: string; source: string; link: string | null; by: string }
interface AgencyRow { id: string; name: string; kind: string; status: string; programs: string[]; level: number | null; differ: Array<{ program: string; label: string; theirs: string; ours: string | null; confirmed: boolean; looser: boolean }> }
interface Handout { id: string; askedBy: string; approvedBy: string; reason: string | null; at: string; undoneBy: string | null; undoneAt: string | null; undoWaits: boolean; agencies: Array<{ id: string; name: string; done: boolean; set: number; kept: number; message: string | null }> }
interface Profile { key: string; kind: 'plan' | 'county'; name: string; programs: Array<{ value: string; label: string; rules: RuleOption[] }>; values: Value[]; versions: Version[]; serves: Serves[]; others: Array<{ value: string; label: string }>; contacts: Contact[]; forms: Array<{ id: string; title: string; edition: string | null; status: string }>; readiness: Array<{ program: string; status: string }>; guidance: Array<{ id: string; title: string; edition: string; status: string }>; changes: Array<{ id: string; title: string; effectiveOn: string | null }>; agencies: AgencyRow[]; handable: number; handouts: Handout[]; handoutWaits: boolean }
interface Compared { id: string; name: string; kind: string; token: string; lines: Array<{ state: 'same' | 'change' | 'own'; program: string; payer: string; rule: string; label: string; versionId: string; from: string; before: string; after: string; looser: boolean }> }

const KINDS: Array<{ value: Kind; label: string }> = [{ value: 'contract', label: 'Contract or manual' }, { value: 'law', label: 'Law' }, { value: 'suggestion', label: 'Our suggestion' }];
const LAYER = { state: 'State', county: 'County', plan: 'Health plan', start: 'Our suggestion' } as const;
const Out = ({ to, children }: { to: string; children: ReactNode }) => <a href={to} target="_blank" rel="noopener noreferrer">{children}</a>;
const Source = ({ text, link }: { text: string | null; link: string | null }) => (text || link ? link ? <Out to={link}>{text ?? 'Open the source'}</Out> : <>{text}</> : <span className="pc-quiet">No source</span>);
const required = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
const Foot = ({ onCancel, onSave, label, busy, disabled }: { onCancel: () => void; onSave: () => void; label: string; busy: boolean; disabled?: boolean }) => <div className="ss-drawer-footer"><Button onClick={onCancel}>Cancel</Button><Button data-saves type="primary" loading={busy} disabled={disabled} onClick={onSave}>{label}</Button></div>;

export function PlanProfilePage() {
  const { key = '' } = useParams(); const root = `/api/console/plan-profiles/${key}`; const query = useConsole<Profile>(['plan-profiles', key], root); const { data: me } = useOperator(); const may = Boolean(me?.keys.includes('readiness.manage') && !me.scopeAgencyId);
  const { save, busy, problem } = useSave(); const [rule, setRule] = useState<{ program: string; key: string } | null>(null); const [entering, setEntering] = useState<Partial<Value> | null>(null); const [handing, setHanding] = useState(false); const [contact, setContact] = useState<Contact | 'new' | null>(null); const [adding, setAdding] = useState(false); const [undo, setUndo] = useState<Handout | null>(null);
  return (
    <Page cards sheet>
      <QueryState query={query}>{(d) => {
        const shown = rule && d.values.find((v) => v.program === rule.program && v.key === rule.key); const waiting = d.versions.filter((v) => v.waits).length; const other = d.kind === 'plan' ? 'Counties' : 'Health plans';
        return <>
          <PageHead title={d.name} back={{ to: `/console/plan-profiles${d.kind === 'county' ? '?view=counties' : ''}`, label: 'Plans and counties' }} actions={may && <>
            <Button onClick={() => setEntering({})}>Enter a value</Button><Button type="primary" disabled={!d.handable || d.handoutWaits} title={d.handable ? undefined : 'No value is confirmed yet'} onClick={() => setHanding(true)}>Hand out to agencies</Button></>} />
          <Notice of={[(waiting > 0 || d.handoutWaits) && { tone: 'info', title: d.handoutWaits ? 'A hand-out waits for approval' : `${count(waiting, 'value waits', 'values wait')} for approval`, action: <Link to="/console/approvals">Open approvals</Link> }, d.values.some((v) => v.looser) && { tone: 'warn', title: 'A value here is looser than the state’s', why: d.values.filter((v) => v.looser).map((v) => v.label).join(', ') }]} />
          <Problem error={problem} />
          <Columns side={<>
            <Side title="How to reach it" extra={may && <Button type="link" size="small" onClick={() => setContact('new')}>Add</Button>}>
              {d.contacts.length ? d.contacts.map((c) => <div key={c.id} className="pc-place-line"><strong>{c.department}</strong>{c.phone && <div><a href={`tel:${c.phone}`}>{c.phone}</a></div>}{c.email && <div><a href={`mailto:${c.email}`}>{c.email}</a></div>}{c.page && <div><Out to={c.page}>Public page</Out></div>}
                <div className="pc-quiet">{c.source}, checked {formatDate(c.checkedOn)}</div>{may && <Button type="link" size="small" aria-label={`Edit ${c.department}`} onClick={() => setContact(c)}>Edit</Button>}</div>) : <p className="pc-quiet">Nothing entered</p>}
            </Side>
            <Side title={other} extra={may && <Button type="link" size="small" onClick={() => setAdding(true)}>Add</Button>}>
              {d.serves.length ? d.serves.map((s) => <div key={s.id} className="pc-place-line"><Link to={`/console/plan-profiles/${s.key}`}>{s.name}</Link><div className="pc-quiet"><Source text={s.source} link={s.link} /></div>{may && <Button data-saves type="link" size="small" danger disabled={busy} aria-label={`Remove ${s.name}`} onClick={() => void save(`${root}/serves/${s.id}`, 'DELETE', undefined, 'Removed')}>Remove</Button>}</div>) : <p className="pc-quiet">Nothing entered</p>}
            </Side>
            <Side title="In SupportSync">
              <Facts items={[d.kind === 'plan' && ['Forms', <Link key="f" to="/console/plan-forms">{d.forms.length ? count(d.forms.length, 'form') : 'None'}</Link>], ['Guidance', <Link key="g" to="/console/guidance">{d.guidance.length ? count(d.guidance.length, 'document') : 'None'}</Link>], d.kind === 'plan' && ['File layouts', <Link key="l" to="/console/plan-file-layouts">Same for all plans</Link>], d.kind === 'plan' && ['Readiness', <Link key="r" to="/console/setup/readiness">{d.readiness.length ? count(d.readiness.length, 'program') : 'Not recorded'}</Link>]]} />
            </Side>
            {d.changes.length > 0 && <Side title="Rule changes">{d.changes.map((c) => <div key={c.id} className="pc-place-line"><Link to={`/console/rule-changes/${c.id}`}>{c.title}</Link><div className="pc-quiet">{c.effectiveOn ? formatDate(c.effectiveOn) : 'No date'}</div></div>)}</Side>}
          </>}>
            {d.programs.map((p) => <Section key={p.value} title={p.label}>
              <DataTable<Value> rowKey="key" pagination={false} scroll={{ x: 'max-content' }} cards={['Value', 'Set by']} dataSource={d.values.filter((v) => v.program === p.value)} opens={{ run: (v) => setRule({ program: v.program, key: v.key }) }} locale={{ emptyText: 'No rules' }} columns={[
                { title: 'Rule', render: (_, v) => <div className="pc-wrap"><strong>{v.label}</strong></div> },
                { title: 'Value', className: 'ls-keep', render: (_, v) => (v.value === null ? <span className="pc-quiet">Not known</span> : <div className="pc-wrap">{v.text}<div>{v.waits ? <Status tone="info">Waiting for approval</Status> : v.confirmed ? <Status tone="good">Confirmed</Status> : <Status tone="warn">Not confirmed</Status>}</div>{v.looser && <div><Status tone="bad">Looser than the state: {v.state?.text}</Status></div>}</div>) },
                { title: 'Set by', render: (_, v) => (v.layer ? LAYER[v.layer] : '') },
                { title: 'Source', render: (_, v) => (v.value === null ? '' : <Source text={v.source} link={v.link} />) },
              ]} />
            </Section>)}
            <Section title="Agencies" count={d.agencies.length}>
              <DataTable<AgencyRow> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Programs', 'Different here']} dataSource={d.agencies} opens={{ to: (a) => `/console/agencies/${a.id}` }} locale={{ emptyText: 'No agency works with it' }} columns={[
                { title: 'Agency', render: (_, a) => <><strong>{a.name}</strong><div className="pc-quiet">{a.kind}</div></> }, { title: 'Programs', render: (_, a) => a.programs.join(', ') },
                { title: 'Different here', render: (_, a) => (a.differ.length ? a.differ.map((x) => <div key={`${x.program}${x.label}`}>{x.label}: {x.theirs}{x.ours && <span className="pc-quiet"> (here {x.ours})</span>}{x.looser && <> <Status tone="bad">Looser than the state</Status></>}</div>) : <span className="pc-quiet">Nothing</span>) },
              ]} />
            </Section>
            {d.handouts.length > 0 && <Section title="Hand-outs">
              <DataTable<Handout> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Agencies']} dataSource={d.handouts} opens={null} columns={[
                { title: 'Date', render: (_, h) => <><strong>{formatDateTime(h.at)}</strong><div className="pc-quiet">{h.askedBy}, approved by {h.approvedBy}</div></> },
                { title: 'Agencies', render: (_, h) => h.agencies.map((a) => <div key={a.id}><Link to={`/console/agencies/${a.id}`}>{a.name}</Link>: {a.done ? `${a.set} set${a.kept ? `, ${a.kept} kept` : ''}` : <Status tone="bad">{a.message ?? 'Not set'}</Status>}</div>) },
                { title: 'Action', render: (_, h) => (h.undoneAt ? <span className="pc-quiet">Taken back {formatDate(h.undoneAt)} by {h.undoneBy}</span> : h.undoWaits ? <Status tone="info">Waiting for approval</Status> : may && <Button size="small" aria-label={`Take back the hand-out of ${formatDateTime(h.at)}`} onClick={() => setUndo(h)}>Take back</Button>) },
              ]} />
            </Section>}
          </Columns>
          {shown && <RuleDrawer d={d} v={shown} root={root} may={may} onClose={() => setRule(null)} onEnter={() => { setRule(null); setEntering(shown); }} />}
          {entering && <ValueDrawer d={d} start={entering} root={root} onClose={() => setEntering(null)} />}
          {handing && <HandoutDrawer name={d.name} root={root} onClose={() => setHanding(false)} />}
          {contact && <ContactModal root={root} contact={contact === 'new' ? null : contact} onClose={() => setContact(null)} />}
          {adding && <ServesModal d={d} root={root} onClose={() => setAdding(false)} />}
          {undo && <ReasonModal title="Take back this hand-out" okText="Ask for approval" onClose={() => setUndo(null)} path={`${root}/handouts/${undo.id}/undo`} />}
        </>;
      }}</QueryState>
    </Page>
  );
}

/** What goes to a second person with a reason. */
function ReasonModal({ title, okText, path, onClose }: { title: string; okText: string; path: string; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm<{ reason: string }>();
  return <Modal open title={title} okText={okText} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}><Problem error={problem} />
    <Form form={form} layout="vertical" onFinish={async (v) => { if (await save(path, 'POST', v, 'Sent for approval')) onClose(); }}><Form.Item name="reason" label="Reason" rules={required('Reason')}><Input.TextArea rows={3} maxLength={500} /></Form.Item></Form></Modal>;
}

function RuleDrawer({ d, v, root, may, onClose, onEnter }: { d: Profile; v: Value; root: string; may: boolean; onClose: () => void; onEnter: () => void }) {
  const { save, busy, problem } = useSave(); const [retire, setRetire] = useState<string | null>(null); const list = d.versions.filter((x) => x.program === v.program && x.rule === v.key); const theirs = d.agencies.flatMap((a) => a.differ.filter((x) => x.label === v.label).map((x) => ({ ...x, id: a.id, name: a.name })));
  return (
    <Drawer open size={640} title={v.label} onClose={onClose} footer={may && <div className="ss-drawer-footer"><Button onClick={onClose}>Close</Button><Button type="primary" onClick={onEnter}>Enter a value</Button></div>}>
      <Problem error={problem} />
      <Facts items={[['Program', v.programName], ['State', v.state ? <>{v.state.text}<div className="pc-quiet">{v.state.source}</div></> : <span key="s" className="pc-quiet">No state value on record</span>], [d.kind === 'plan' ? 'Health plan' : 'County', v.layer === d.kind ? `${v.text}${v.confirmed ? '' : ', not confirmed'}` : <span key="p" className="pc-quiet">Nothing entered</span>], v.layer === 'start' && ['Our suggestion', v.text], theirs.length > 0 && ['Agency’s own', theirs.map((a) => <div key={`${a.id}${a.program}`}><Link to={`/console/agencies/${a.id}`}>{a.name}</Link>: {a.theirs}</div>)]]} />
      <h3 className="ss-gap-top">Versions</h3>
      {list.length ? list.map((x) => <div key={x.id} className="pc-place-version">
        <Space wrap><strong>{x.value}</strong>{x.waits ? <Status tone="info">Waiting for approval</Status> : x.state === 'confirmed' ? <Status tone="good">{x.later ? 'Confirmed, starts later' : 'Confirmed'}</Status> : x.state === 'draft' ? <Status tone="warn">Not confirmed</Status> : <Status tone="none">Retired</Status>}{x.looser && <Status tone="bad">Looser than the state</Status>}</Space>
        <Facts items={[['Set by', KINDS.find((k) => k.value === x.kind)?.label], ['Source', <Source key="s" text={x.source} link={x.link} />], ['In effect', `${x.from ? formatDate(x.from) : 'No start date'}${x.to ? ` to ${formatDate(x.to)}` : ''}`], ['Entered', `${x.enteredBy}, ${formatDate(x.enteredAt)}`], x.confirmedBy && ['Confirmed', `${x.confirmedBy}, ${formatDate(x.confirmedAt)}`], x.retiredAt && ['Retired', `${formatDate(x.retiredAt)}${x.retiredReason ? `, ${x.retiredReason}` : ''}`]]} />
        {may && !x.waits && x.state === 'draft' && <Space wrap><Button data-saves loading={busy} disabled={!x.document || !x.from} onClick={() => void save(`${root}/values/${x.id}/confirm`, 'POST', {}, 'Sent for approval')}>Ask to confirm</Button><Button data-saves danger type="text" disabled={busy} onClick={() => void save(`${root}/values/${x.id}`, 'DELETE', undefined, 'Draft removed')}>Remove draft</Button>{(!x.document || !x.from) && <span className="pc-quiet">Needs {[!x.document && 'a document', !x.from && 'a start date'].filter(Boolean).join(' and ')}</span>}</Space>}
        {may && !x.waits && x.state === 'confirmed' && <Button danger type="text" onClick={() => setRetire(x.id)}>Take out of use</Button>}
      </div>) : <Nothing title="No versions" />}
      {retire && <ReasonModal title="Take this value out of use" okText="Ask for approval" path={`${root}/values/${retire}/retire`} onClose={() => setRetire(null)} />}
    </Drawer>
  );
}

function ValueDrawer({ d, start, root, onClose }: { d: Profile; start: Partial<Value>; root: string; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const program = Form.useWatch('program', form) as string | undefined; const key = Form.useWatch('rule', form) as string | undefined; const rules = d.programs.find((p) => p.value === program)?.rules ?? []; const rule = rules.find((r) => r.value === key);
  // The newest version stands in the fields, so that only what changed has to be typed.
  const last = d.versions.find((v) => v.program === start.program && v.rule === start.key);
  return (
    <Drawer open size={640} className="ss-form-drawer" title="Enter a value" onClose={onClose} footer={<Foot onCancel={onClose} onSave={() => form.submit()} label="Save draft" busy={busy} />}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" initialValues={{ program: start.program ?? (d.programs.length === 1 ? d.programs[0]!.value : undefined), rule: start.key, value: last?.raw, kind: last?.kind ?? 'contract', source_document: last?.document, source_edition: last?.edition, source_page: last?.page, source_link: last?.link, effective_from: last?.from }} onFinish={async (v) => { if (await save(`${root}/values`, 'POST', v, 'Draft saved')) onClose(); }}>
        <Form.Item name="program" label="Program" rules={required('Program')}><Choose options={d.programs.map((p) => ({ value: p.value, label: p.label }))} onChange={() => form.setFieldsValue({ rule: undefined, value: undefined })} /></Form.Item>
        <Form.Item name="rule" label="Rule" rules={required('Rule')}><Select showSearch={searchBox(rules.length)} disabled={!program} options={rules.map((r) => ({ value: r.value, label: r.label }))} onChange={() => form.setFieldValue('value', undefined)} placeholder="Select" /></Form.Item>
        <Form.Item name="value" label={rule?.unit ? `Value, in ${rule.unit}` : 'Value'} extra={rule?.state ? `State: ${rule.state}` : undefined} rules={required('Value')}>{rule?.choices ? <Choose options={rule.choices} /> : <Input maxLength={200} disabled={!rule} />}</Form.Item>
        <Form.Item name="kind" label="Set by" rules={required('Set by')}><Choose options={KINDS} /></Form.Item>
        <Form.Item name="source_document" label="Document" extra="Needed before it can be confirmed"><Input maxLength={200} /></Form.Item>
        <div className="pc-two"><Form.Item name="source_edition" label="Edition"><Input maxLength={80} /></Form.Item><Form.Item name="source_page" label="Page"><Input maxLength={80} /></Form.Item></div>
        <Form.Item name="source_link" label="Link" rules={[{ type: 'url', message: 'Enter a web address.' }]}><Input maxLength={600} inputMode="url" /></Form.Item>
        <div className="pc-two"><Form.Item name="effective_from" label="Effective from" extra="Needed before it can be confirmed"><DayInput /></Form.Item><Form.Item name="effective_to" label="Effective to"><DayInput /></Form.Item></div>
      </Form>
    </Drawer>
  );
}

function HandoutDrawer({ name, root, onClose }: { name: string; root: string; onClose: () => void }) {
  const query = useConsole<{ versions: string[]; agencies: Compared[] }>(['plan-profiles', root, 'handout'], `${root}/handout`, { staleTime: 0 }); const { save, busy, problem } = useSave(); const [picked, setPicked] = useState<string[]>([]); const [reason, setReason] = useState('');
  const changing = (a: Compared) => a.lines.filter((l) => l.state === 'change'); const chosen = (query.data?.agencies ?? []).filter((a) => picked.includes(a.id) && changing(a).length);
  const send = async () => { if (await save(`${root}/handout`, 'POST', { versions: query.data!.versions, agencies: chosen.map((a) => ({ id: a.id, token: a.token })), reason }, 'Sent for approval')) onClose(); };
  const Lines = ({ a, state }: { a: Compared; state: 'same' | 'change' | 'own' }) => { const list = a.lines.filter((l) => l.state === state); return list.length ? <>{list.map((l, i) => <div key={i}>{l.label}: {state === 'change' ? <><s>{l.before}</s> {l.after} from {formatDate(l.from)}</> : l.before}{state === 'change' && l.looser && <> <Status tone="bad">Looser than the state</Status></>}<div className="pc-quiet">{l.program}</div></div>)}</> : <span className="pc-quiet">None</span>; };
  return (
    <Drawer open size={960} title={`Hand out ${name}`} onClose={onClose} footer={<Foot onCancel={onClose} onSave={() => void send()} label="Ask for approval" busy={busy} disabled={!chosen.length} />}>
      <Problem error={problem} />
      <QueryState query={query}>{(d) => <>
        <DataTable<Compared> rowKey="id" pagination={false} scroll={{ x: 'max-content' }} cards={['Would change', 'Set by the agency']} dataSource={d.agencies} opens={null} locale={{ emptyText: 'No active agency works with it' }}
          rowSelection={{ selectedRowKeys: picked, onChange: (keys) => setPicked(keys.map(String)), getCheckboxProps: (a) => ({ disabled: !changing(a).length, 'aria-label': a.name }) as object }} columns={[
            { title: 'Agency', render: (_, a) => <><strong>{a.name}</strong><div className="pc-quiet">{a.kind}</div></> }, { title: 'Would change', render: (_, a) => <Lines a={a} state="change" /> }, { title: 'Set by the agency', render: (_, a) => <Lines a={a} state="own" /> }, { title: 'Same', render: (_, a) => <Lines a={a} state="same" /> },
          ]} />
        <label className="pc-place-reason ss-gap-top">Reason<Input.TextArea rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} /></label>
      </>}</QueryState>
    </Drawer>
  );
}

function ContactModal({ root, contact, onClose }: { root: string; contact: Contact | null; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm();
  return (
    <Drawer open size={640} className="ss-form-drawer" title={contact ? contact.department : 'Add a department'} onClose={onClose} extra={contact && <Button data-saves danger type="text" disabled={busy} onClick={async () => { if (await save(`${root}/contacts/${contact.id}`, 'DELETE', undefined, 'Removed')) onClose(); }}>Remove</Button>} footer={<Foot onCancel={onClose} onSave={() => form.submit()} label="Save department" busy={busy} />}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" initialValues={contact ?? {}} onFinish={async (v) => { if (await save(contact ? `${root}/contacts/${contact.id}` : `${root}/contacts`, contact ? 'PUT' : 'POST', v, 'Department saved')) onClose(); }}>
        <Form.Item name="department" label="Department" extra="No names of people" rules={required('Department')}><Input maxLength={120} /></Form.Item>
        <div className="pc-two"><Form.Item name="phone" label="Phone"><Input maxLength={40} inputMode="tel" /></Form.Item><Form.Item name="email" label="Email" rules={[{ type: 'email', message: 'Enter an email address.' }]}><Input maxLength={200} inputMode="email" /></Form.Item></div>
        <Form.Item name="page" label="Public page" rules={[{ type: 'url', message: 'Enter a web address.' }]}><Input maxLength={600} inputMode="url" /></Form.Item>
        <Form.Item name="source" label="Source" rules={required('Source')}><Input maxLength={300} /></Form.Item>
      </Form>
    </Drawer>
  );
}

function ServesModal({ d, root, onClose }: { d: Profile; root: string; onClose: () => void }) {
  const { save, busy, problem } = useSave(); const [form] = Form.useForm(); const label = d.kind === 'plan' ? 'County' : 'Health plan'; const options = d.others.filter((o) => !d.serves.some((s) => s.key === o.value));
  return (
    <Modal open title={d.kind === 'plan' ? 'Add a county' : 'Add a health plan'} okText={d.kind === 'plan' ? 'Add county' : 'Add health plan'} confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()}>
      <Problem error={problem} />
      <Form form={form} layout="vertical" onFinish={async (v) => { if (await save(`${root}/serves`, 'POST', v, 'Added')) onClose(); }}>
        <Form.Item name="other" label={label} rules={required(label)}><Select showSearch={searchBox(options.length)} options={options} placeholder="Select" /></Form.Item>
        <Form.Item name="source" label="Source" rules={required('Source')}><Input maxLength={300} /></Form.Item>
        <Form.Item name="link" label="Link" rules={[{ type: 'url', message: 'Enter a web address.' }]}><Input maxLength={600} inputMode="url" /></Form.Item>
      </Form>
    </Modal>
  );
}
