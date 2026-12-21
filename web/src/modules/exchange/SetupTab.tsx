// Plan setups: how each plan packages the statewide files. A new plan is onboarded by copying the
// statewide layout and adjusting it. Also the statewide layout itself, to read column by column.
import { ConnectionsPanel } from './ConnectionsPanel';
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, DownloadOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Collapse, DatePicker, Empty, Form, Input, InputNumber, Modal, Segmented, Select, Skeleton, Switch, Table, Tag, Typography } from 'antd';
import type { Dayjs } from 'dayjs';
import { useEffect, useMemo, useState } from 'react';
import { api, download } from '../../lib/api';
import { formatDate, agencyDay } from '../../lib/format';
import { useExchangeRefresh, useProfile, useSchemas } from './data';
import { errorText, plural, ProfileTag } from './shared';
import type { Cadence, ExtraColumn, FileKind, FilePackaging, Options, ProfileDetail, SchemaColumn, Schemas } from './types';

type Go = (params: Record<string, string | null>) => void;
const KINDS: FileKind[] = ['MIF', 'ECM_RTF', 'OUTREACH', 'CS_AUTH', 'CS_RTF'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((label, value) => ({ value, label }));
const DATE_STYLES = ['MM/DD/YYYY', 'M/D/YYYY', 'YYYYMMDD', 'YYYY-MM-DD', 'MMDDYYYY', 'MM-DD-YYYY'].map((value) => ({ value, label: value === 'MM/DD/YYYY' ? 'MM/DD/YYYY (statewide)' : value }));

function NewSetup({ options, payerId, onClose }: { options: Options; payerId: string | null; onClose: (id: string | null) => void }) {
  const { message } = App.useApp();
  const free = options.payers.filter((p) => !options.profiles.some((x) => x.payer_id === p.id));
  const [payer, setPayer] = useState<string | undefined>(payerId && free.some((p) => p.id === payerId) ? payerId : undefined);
  const [copy, setCopy] = useState<string | undefined>(options.profiles.find((p) => p.is_reference)?.id);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const payerName = options.payers.find((p) => p.id === payer)?.name;
  const create = async () => {
    setBusy(true);
    try {
      const { profile } = await api<{ profile: { id: string } }>('/api/exchange/profiles', { json: { name: name.trim() || `${payerName} files`, payerId: payer, copyFromId: copy ?? null } });
      onClose(profile.id);
    } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title="Set up a plan’s files" open onCancel={() => onClose(null)} onOk={() => void create()} okText="Create the setup" okButtonProps={{ disabled: !payer }} confirmLoading={busy} destroyOnHidden>
      <Typography.Paragraph type="secondary">The setup starts as a copy of DHCS’s statewide layout (or of another plan’s setup) and is marked “not confirmed” until the plan confirms it. If the plan is not listed, add it under Billing &gt; Payers first.</Typography.Paragraph>
      <Form layout="vertical">
        <Form.Item label="Plan" required><Select value={payer} onChange={setPayer} placeholder="Choose a plan" showSearch={{ optionFilterProp: 'label' }} options={free.map((p) => ({ value: p.id, label: p.name }))} notFoundContent="Every plan already has a setup." /></Form.Item>
        <Form.Item label="Start from"><Select value={copy} onChange={setCopy} options={options.profiles.map((p) => ({ value: p.id, label: p.is_reference ? 'DHCS statewide layout' : `Copy of ${p.name}` }))} /></Form.Item>
        <Form.Item label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder={payerName ? `${payerName} files` : 'For example: Plan name files'} maxLength={120} /></Form.Item>
      </Form>
    </Modal>
  );
}

function Cadences({ value, onChange, disabled, outbound }: { value: Cadence[]; onChange: (next: Cadence[]) => void; disabled: boolean; outbound: boolean }) {
  const set = (i: number, patch: Partial<Cadence>) => onChange(value.map((c, n) => (n === i ? { ...c, ...patch, confirmed: patch.confirmed ?? c.confirmed } : c)));
  return (
    <div>
      {!value.length && <Typography.Text type="secondary">No timing is set, so this file does not appear on the calendar.</Typography.Text>}
      {value.map((c, i) => (
        <div className="exch-line" key={i}>
          <Select aria-label="How often" disabled={disabled} value={c.every} onChange={(every) => set(i, { every, due: every === 'month' ? { kind: 'business_day', n: 1 } : { kind: 'weekday', weekday: 5 } })} options={[{ value: 'month', label: 'Every month' }, { value: 'week', label: 'Every week' }, { value: 'two_weeks', label: 'Every two weeks' }, { value: 'as_agreed', label: 'When agreed (no dates)' }]} />
          {c.every === 'month' && <Select aria-label="Which day" disabled={disabled} value={c.due.kind} onChange={(kind) => set(i, { due: kind === 'business_day' ? { kind, n: 1 } : kind === 'day_of_month' ? { kind, day: 5 } : { kind: 'last_business_week' } })} options={[{ value: 'business_day', label: 'on business day number' }, { value: 'day_of_month', label: 'by day of the month' }, { value: 'last_business_week', label: 'in the last business week' }]} />}
          {c.every === 'month' && c.due.kind === 'business_day' && <InputNumber aria-label="Business day number" disabled={disabled} min={1} max={23} value={c.due.n} onChange={(n) => set(i, { due: { kind: 'business_day', n: n ?? 1 } })} />}
          {c.every === 'month' && c.due.kind === 'day_of_month' && <InputNumber aria-label="Day of the month" disabled={disabled} min={1} max={31} value={c.due.day} onChange={(day) => set(i, { due: { kind: 'day_of_month', day: day ?? 1 } })} />}
          {(c.every === 'week' || c.every === 'two_weeks') && c.due.kind === 'weekday' && <Select aria-label="Weekday" disabled={disabled} value={c.due.weekday} onChange={(weekday) => set(i, { due: { kind: 'weekday', weekday } })} options={WEEKDAYS} />}
          {outbound && c.every === 'month' && <Select aria-label="Which month it covers" disabled={disabled} value={c.reports ?? 'same_month'} onChange={(reports) => set(i, { reports })} options={[{ value: 'same_month', label: 'covers the same month' }, { value: 'previous_month', label: 'covers the month before' }]} />}
          <Input aria-label="Name for this timing" disabled={disabled} value={c.label ?? ''} placeholder="Name, for example Monthly file" onChange={(e) => set(i, { label: e.target.value })} />
          <Input aria-label="Where this timing comes from" disabled={disabled} value={c.basis ?? ''} placeholder="Where this comes from (document, email)" onChange={(e) => set(i, { basis: e.target.value })} />
          <Checkbox disabled={disabled} checked={c.confirmed === true} onChange={(e) => set(i, { confirmed: e.target.checked })}>Confirmed by the plan</Checkbox>
          {!disabled && <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove this timing" onClick={() => onChange(value.filter((_, n) => n !== i))} />}
        </div>
      ))}
      {!disabled && <Button className="ss-gap-top" icon={<PlusOutlined />} onClick={() => onChange([...value, { every: 'month', due: { kind: 'business_day', n: 1 }, confirmed: false }])}>Add timing</Button>}
    </div>
  );
}

function Extras({ value, onChange, disabled, sources, outbound }: { value: ExtraColumn[]; onChange: (next: ExtraColumn[]) => void; disabled: boolean; sources: Options['extraSources']; outbound: boolean }) {
  const set = (i: number, patch: Partial<ExtraColumn>) => onChange(value.map((c, n) => (n === i ? { ...c, ...patch } : c)));
  return (
    <div>
      <Typography.Paragraph type="secondary" className="ss-tight">DHCS says a plan may not ask for more than the statewide elements unless both sides agree. An extra column must be marked as agreed, with a note of where.</Typography.Paragraph>
      {value.map((c, i) => (
        <div className="exch-line" key={i}>
          <Input aria-label="Column header" disabled={disabled} value={c.header} placeholder="Column header" onChange={(e) => set(i, { header: e.target.value })} />
          <Select aria-label="Position" disabled={disabled} value={c.position ?? 'end'} onChange={(position) => set(i, { position })} options={[{ value: 'start', label: 'Before the DHCS columns' }, { value: 'end', label: 'After the DHCS columns' }]} />
          {outbound && <Select aria-label="Filled with" disabled={disabled} value={c.source ?? ''} onChange={(source) => set(i, { source })} options={[{ value: '', label: 'Left blank' }, ...sources]} />}
          <Checkbox disabled={disabled} checked={c.mutuallyAgreed} onChange={(e) => set(i, { mutuallyAgreed: e.target.checked })}>Agreed with the plan</Checkbox>
          <Input aria-label="Where it was agreed" disabled={disabled} value={c.agreementRef ?? ''} placeholder="Where it was agreed" onChange={(e) => set(i, { agreementRef: e.target.value })} />
          {!disabled && <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove this column" onClick={() => onChange(value.filter((_, n) => n !== i))} />}
        </div>
      ))}
      {!disabled && <Button className="ss-gap-top" icon={<PlusOutlined />} onClick={() => onChange([...value, { header: '', mutuallyAgreed: false, position: 'end' }])}>Add an extra column</Button>}
    </div>
  );
}

function ValueMapModal({ column, schemas, value, onClose }: { column: SchemaColumn; schemas: Schemas; value: Record<string, string>; onClose: (next: Record<string, string> | null) => void }) {
  const codes = column.codes ? schemas.codeLists[column.codes] ?? [] : column.format === 'ind10' || column.format === 'ind1' ? [{ code: '1', meaning: 'Yes' }, { code: '0', meaning: 'No' }] : column.format === 'ind10na' ? [{ code: '1', meaning: 'Yes' }, { code: '0', meaning: 'No' }, { code: 'NA', meaning: 'Not assessed' }] : [];
  const [pairs, setPairs] = useState<Array<[string, string]>>(codes.length ? codes.map((c) => [Object.entries(value).find(([, v]) => v === c.code)?.[0] ?? '', c.code]) : Object.entries(value));
  const result = Object.fromEntries(pairs.filter(([plan, ours]) => plan.trim() && ours.trim()).map(([plan, ours]) => [plan.trim(), ours.trim()]));
  return (
    <Modal title={`How this plan writes “${column.label}”`} open onCancel={() => onClose(null)} onOk={() => onClose(result)} okText="Use these values" destroyOnHidden>
      <Typography.Paragraph type="secondary">Enter the plan’s own value beside each statewide value. Blank means the plan uses the statewide value. Incoming files are read through this table and outgoing files are written through it.</Typography.Paragraph>
      {pairs.map(([plan, ours], i) => (
        <div className="exch-line" key={i}>
          <Input aria-label="Plan’s value" value={plan} placeholder="Plan’s value" onChange={(e) => setPairs(pairs.map((p, n) => (n === i ? [e.target.value, p[1]] : p)))} />
          <span>means</span>
          {codes.length ? <strong>{ours}{codes.find((c) => c.code === ours)?.meaning && codes.find((c) => c.code === ours)!.meaning !== ours ? `: ${codes.find((c) => c.code === ours)!.meaning}` : ''}</strong> : <Input aria-label="Statewide value" value={ours} placeholder="Statewide value" onChange={(e) => setPairs(pairs.map((p, n) => (n === i ? [p[0], e.target.value] : p)))} />}
        </div>
      ))}
      {!codes.length && <Button className="ss-gap-top" icon={<PlusOutlined />} onClick={() => setPairs([...pairs, ['', '']])}>Add a value</Button>}
    </Modal>
  );
}

function Columns({ kind, spec, schemas, onChange, disabled }: { kind: FileKind; spec: FilePackaging; schemas: Schemas; onChange: (patch: Partial<FilePackaging>) => void; disabled: boolean }) {
  const all = schemas.files.find((f) => f.id === kind)!.columns;
  const byId = new Map(all.map((c) => [c.id, c]));
  const order = (spec.order?.length ? spec.order : all.map((c) => c.id)).filter((id) => byId.has(id));
  const [mapFor, setMapFor] = useState<SchemaColumn | null>(null);
  const move = (index: number, by: number) => {
    const next = [...order];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    onChange({ order: next });
  };
  return (
    <>
      <Table<{ id: string; index: number }>
        rowKey="id" size="small" dataSource={order.map((id, index) => ({ id, index }))} scroll={{ x: 820 }} pagination={{ pageSize: 25, showSizeChanger: false, hideOnSinglePage: true, showTotal: (t) => plural(t, 'column') }}
        columns={[
          { title: '#', dataIndex: 'index', width: 48, render: (v: number) => v + 1 },
          { title: 'DHCS element', dataIndex: 'id', render: (id: string) => <>{byId.get(id)!.label}<div className="exch-muted">{id} · {byId.get(id)!.requirementLabel}</div></> },
          { title: 'Header in this plan’s file', dataIndex: 'id', key: 'rename', width: 260, render: (id: string) => <Input aria-label={`Header for ${byId.get(id)!.label}`} disabled={disabled} value={spec.rename?.[id] ?? ''} placeholder={spec.header === 'id' ? id : 'Same as DHCS'} onChange={(e) => { const rename = { ...(spec.rename ?? {}) }; if (e.target.value) rename[id] = e.target.value; else delete rename[id]; onChange({ rename }); }} /> },
          { title: 'Plan’s own values', dataIndex: 'id', key: 'map', width: 170, render: (id: string) => { const n = Object.keys(spec.valueMaps?.[id] ?? {}).length; const c = byId.get(id)!; const can = c.format === 'code' || c.format.startsWith('ind'); return can ? <Button size="small" disabled={disabled && !n} onClick={() => setMapFor(c)}>{n ? plural(n, 'value') : 'Same as statewide'}</Button> : null; } },
          { title: 'Move', dataIndex: 'index', key: 'move', width: 90, render: (index: number) => <><Button type="text" size="small" icon={<ArrowUpOutlined />} aria-label="Move up" disabled={disabled || index === 0} onClick={() => move(index, -1)} /><Button type="text" size="small" icon={<ArrowDownOutlined />} aria-label="Move down" disabled={disabled || index === order.length - 1} onClick={() => move(index, 1)} /></> },
        ]}
      />
      {mapFor && <ValueMapModal column={mapFor} schemas={schemas} value={spec.valueMaps?.[mapFor.id] ?? {}} onClose={(next) => { if (next && !disabled) { const valueMaps = { ...(spec.valueMaps ?? {}) }; if (Object.keys(next).length) valueMaps[mapFor.id] = next; else delete valueMaps[mapFor.id]; onChange({ valueMaps }); } setMapFor(null); }} />}
    </>
  );
}

function ConfirmModal({ detail, onClose }: { detail: ProfileDetail; onClose: (done: boolean) => void }) {
  const { message } = App.useApp();
  const [ref, setRef] = useState('');
  const [on, setOn] = useState<Dayjs>(agencyDay());
  const [busy, setBusy] = useState(false);
  const confirm = async () => {
    setBusy(true);
    try { await api(`/api/exchange/profiles/${detail.profile.id}/confirm`, { json: { confirmationRef: ref, confirmedOn: on.format('YYYY-MM-DD') } }); onClose(true); } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal title={`Record that ${detail.payerName ?? 'the plan'} confirmed this layout`} open onCancel={() => onClose(false)} onOk={() => void confirm()} okText="Record the confirmation" okButtonProps={{ disabled: ref.trim().length < 5 }} confirmLoading={busy} destroyOnHidden>
      <Typography.Paragraph>Do this only when the plan has confirmed, in writing, the file type, headers, column order, dates, file names, timing and route saved here. After this, real files can be sent in this layout. Changing the layout later marks it “not confirmed” again.</Typography.Paragraph>
      <Form layout="vertical">
        <Form.Item label="Where the plan confirmed it" required extra="Who confirmed, how, and where the message or document is kept."><Input.TextArea value={ref} onChange={(e) => setRef(e.target.value)} rows={3} maxLength={250} /></Form.Item>
        <Form.Item label="Date confirmed"><DatePicker allowClear={false} value={on} format="MM/DD/YYYY" onChange={(v) => v && setOn(v)} /></Form.Item>
      </Form>
    </Modal>
  );
}

function ProfileEditor({ id, options }: { id: string; options: Options }) {
  const { message, modal } = App.useApp();
  const profile = useProfile(id);
  const schemas = useSchemas();
  const refresh = useExchangeRefresh();
  const [kind, setKind] = useState<FileKind>('MIF');
  const [files, setFiles] = useState<Partial<Record<FileKind, FilePackaging>>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState(false);
  useEffect(() => { if (profile.data) { setFiles(profile.data.profile.files ?? {}); setDirty(false); } }, [profile.data]);

  if (profile.isLoading || schemas.isLoading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (profile.error || !profile.data || !schemas.data) return <Alert type="error" showIcon title="Could not open this setup" description={errorText(profile.error ?? schemas.error)} />;
  const detail = profile.data;
  const p = detail.profile;
  const readOnly = Boolean(p.is_reference) || !options.can.setup;
  const spec = files[kind] ?? {};
  const file = schemas.data.files.find((f) => f.id === kind)!;
  const outbound = file.direction === 'outbound';
  const patch = (change: Partial<FilePackaging>) => { setFiles({ ...files, [kind]: { ...spec, ...change } }); setDirty(true); };
  const save = async () => {
    setSaving(true);
    try { await api(`/api/exchange/profiles/${id}`, { method: 'PATCH', json: { files } }); message.success(p.status === 'confirmed' ? 'Saved. The layout changed, so it is marked “not confirmed” again.' : 'Saved.'); refresh(); } catch (e) { message.error(errorText(e)); } finally { setSaving(false); }
  };
  const askSave = () => (p.status === 'confirmed' ? modal.confirm({ title: 'Save changes to a confirmed layout?', content: 'This layout was confirmed by the plan. Changing it marks it “not confirmed” again, and files cannot be sent until the plan confirms the new layout.', okText: 'Save and mark not confirmed', onOk: save }) : void save());

  return (
    <div className="exch-stack">
      <div className="exch-panel">
        <div className="exch-card-head">
          <Typography.Title level={5}>{p.name}</Typography.Title>
          <div className="exch-row-tight">
            <ProfileTag status={p.status} />
            {!readOnly && p.status === 'not_confirmed' && <Button type="primary" disabled={dirty} onClick={() => setConfirming(true)}>Record the plan’s confirmation</Button>}
            {!readOnly && p.status === 'confirmed' && <Button onClick={() => modal.confirm({ title: 'Mark as not confirmed?', content: 'Files can no longer be sent in this layout until the plan confirms it again.', okText: 'Mark not confirmed', onOk: async () => { await api(`/api/exchange/profiles/${id}/unconfirm`, { json: {} }); refresh(); } })}>Mark as not confirmed</Button>}
          </div>
        </div>
        {p.is_reference && <Alert type="info" showIcon title="This is DHCS’s statewide layout" description="It is the starting point for every plan and cannot be changed. To set up a plan, use “Set up a plan’s files”." />}
        {p.status === 'confirmed' && <Typography.Paragraph className="ss-tight">Confirmed {formatDate(p.confirmed_on)}: {p.confirmation_ref}</Typography.Paragraph>}
        {detail.warning && <Alert type="warning" showIcon title="Not confirmed by the plan" description={`${detail.warning} Send the plan the blank files below and the questions, and record its answer here.`} />}
        {p.notes && <Typography.Paragraph type="secondary" className="ss-gap-top">{p.notes}</Typography.Paragraph>}
        {detail.problems.length > 0 && <Alert type="error" showIcon className="ss-gap-top" title="This setup breaks a rule" description={<ul className="exch-problems">{detail.problems.map((x) => <li key={x}>{x}</li>)}</ul>} />}
        {!p.is_reference && <Collapse className="ss-gap-top" size="small" items={[{ key: 'q', label: 'Questions to ask the plan before confirming', children: <ol>{options.questionsForPlan.map((q) => <li key={q}>{q}</li>)}</ol> }]} />}
      </div>

      <div className="exch-scroll"><Segmented value={kind} onChange={(v) => setKind(v as FileKind)} options={KINDS.map((k) => ({ value: k, label: <>{options.files.find((f) => f.id === k)!.name}{files[k]?.enabled === false ? ' (not used)' : ''}</> }))} /></div>

      <div className="exch-panel">
        <div className="exch-card-head">
          <div><Typography.Title level={5}>{file.name}</Typography.Title><Typography.Text type="secondary">{file.direction === 'inbound' ? 'The plan sends this to you.' : 'You send this to the plan.'} {file.plain}</Typography.Text></div>
          <Button icon={<DownloadOutlined />} disabled={dirty} onClick={() => void download(`/api/exchange/profiles/${id}/template/${kind}`).catch((e) => message.error(errorText(e)))}>Blank file in this layout</Button>
        </div>
        <Form layout="vertical" disabled={readOnly}>
          <Form.Item><Switch checked={spec.enabled !== false} onChange={(enabled) => patch({ enabled })} aria-label="This file is exchanged with the plan" /> This file is exchanged with this plan</Form.Item>
          <div className="exch-form-grid">
            <Form.Item label="File type"><Select value={spec.format ?? 'csv'} onChange={(format) => patch({ format })} options={[{ value: 'csv', label: 'CSV text file' }, { value: 'xlsx', label: 'Excel workbook (.xlsx)' }]} /></Form.Item>
            {spec.format === 'xlsx' ? <Form.Item label="Sheet name"><Input value={spec.sheet ?? ''} onChange={(e) => patch({ sheet: e.target.value })} maxLength={31} /></Form.Item>
              : <Form.Item label="Values are separated by"><Select value={spec.delimiter ?? ','} onChange={(delimiter) => patch({ delimiter })} options={[{ value: ',', label: 'Comma' }, { value: '|', label: 'Vertical bar |' }, { value: '\t', label: 'Tab' }, { value: ';', label: 'Semicolon' }]} /></Form.Item>}
            <Form.Item label="Column headers are"><Select value={spec.header ?? 'label'} onChange={(header) => patch({ header })} options={[{ value: 'label', label: 'DHCS’s element names' }, { value: 'id', label: 'Short column codes' }]} /></Form.Item>
            <Form.Item label="Dates are written as"><Select value={spec.dateFormat ?? 'MM/DD/YYYY'} onChange={(dateFormat) => patch({ dateFormat })} options={DATE_STYLES} /></Form.Item>
            <Form.Item label="How it travels"><Select value={spec.route ?? 'not_set'} onChange={(route) => patch({ route })} options={options.routes} /></Form.Item>
          </div>
          <Form.Item label="File name" extra={<>Placeholders: {'{NPI} {PROVIDER} {MMYYYY} {YYYYMM} {MMDDYYYY} {YYYYMMDD} {MMDDYYYYHHMMSS}'}. {!dirty && <>Today this gives <span className="exch-code">{detail.exampleNames[kind]}</span></>}</>}>
            <Input value={spec.fileName ?? ''} onChange={(e) => patch({ fileName: e.target.value })} placeholder={`${kind}_{NPI}_{YYYYMM}_{YYYYMMDD}.${spec.format === 'xlsx' ? 'xlsx' : 'csv'}`} maxLength={200} />
          </Form.Item>
          <Form.Item label="Notes"><Input.TextArea value={spec.notes ?? ''} onChange={(e) => patch({ notes: e.target.value })} autoSize={{ minRows: 1, maxRows: 4 }} maxLength={1000} /></Form.Item>
        </Form>
        <Typography.Title level={5}>When it is expected</Typography.Title>
        <Typography.Paragraph type="secondary" className="ss-tight">DHCS’s guidance says: {file.cadenceAsPrinted}. Each plan sets its own dates; enter them here once the plan gives them.</Typography.Paragraph>
        <Cadences value={spec.cadences ?? []} onChange={(cadences) => patch({ cadences })} disabled={readOnly} outbound={outbound} />
        <Typography.Title level={5} className="ss-gap-top">Extra columns</Typography.Title>
        <Extras value={spec.extraColumns ?? []} onChange={(extraColumns) => patch({ extraColumns })} disabled={readOnly} sources={options.extraSources} outbound={outbound} />
        {kind === 'ECM_RTF' && <Alert type="info" showIcon className="ss-gap-top" title="DHCS’s return file tables list no member ID column" description="The statewide tables for this file (Tables 5 to 7) do not include the member’s Medi-Cal ID. Plans’ own templates usually add it. If this plan does, add it above as an extra column filled with the member’s Medi-Cal ID, and note where it was agreed." />}
        <Typography.Title level={5} className="ss-gap-top">Columns: order, headers and the plan’s own values</Typography.Title>
        <Typography.Paragraph type="secondary" className="ss-tight">Every DHCS element stays in the file. A plan may rename or move one, but may not drop it.</Typography.Paragraph>
        <Columns kind={kind} spec={spec} schemas={schemas.data} onChange={patch} disabled={readOnly} />
        {!readOnly && <div className="exch-actions"><Button type="primary" disabled={!dirty} loading={saving} onClick={askSave}>Save changes</Button>{dirty && <Button onClick={() => { setFiles(p.files ?? {}); setDirty(false); }}>Discard changes</Button>}</div>}
      </div>
      {confirming && <ConfirmModal detail={detail} onClose={(done) => { setConfirming(false); if (done) { message.success('Confirmation recorded.'); refresh(); } }} />}
    </div>
  );
}

function SchemaBrowser() {
  const schemas = useSchemas();
  const [kind, setKind] = useState<FileKind>('MIF');
  const [q, setQ] = useState('');
  const file = schemas.data?.files.find((f) => f.id === kind);
  const columns = useMemo(() => (file?.columns ?? []).filter((c) => !q.trim() || `${c.label} ${c.id} ${c.codes ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())), [file, q]);
  if (schemas.isLoading) return <Skeleton active paragraph={{ rows: 10 }} />;
  if (schemas.error || !schemas.data || !file) return <Alert type="error" showIcon title="Could not load the statewide layout" description={errorText(schemas.error)} />;
  const usedLists = [...new Set(file.columns.map((c) => c.codes).filter((c): c is string => Boolean(c)))];
  return (
    <div className="exch-stack">
      <Alert type="info" showIcon title={`Statewide layout, version ${schemas.data.version}`} description={schemas.data.note} />
      <div className="exch-scroll"><Segmented value={kind} onChange={(v) => setKind(v as FileKind)} options={schemas.data.files.map((f) => ({ value: f.id, label: f.name }))} /></div>
      <div className="exch-panel">
        <Typography.Title level={5} className="exch-panel-title">{file.title}</Typography.Title>
        <Typography.Paragraph type="secondary">{file.plain} Source: {file.sourceTitle}. {plural(file.columns.length, 'column')}. Timing as printed: {file.cadenceAsPrinted}.</Typography.Paragraph>
        <Input.Search className="ss-gap-bottom" allowClear placeholder="Find a column" aria-label="Find a column" value={q} onChange={(e) => setQ(e.target.value)} />
        <Table<SchemaColumn>
          rowKey="id" size="small" dataSource={columns} scroll={{ x: 900 }} pagination={{ pageSize: 25, showSizeChanger: false, hideOnSinglePage: true, showTotal: (t) => plural(t, 'column') }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No column matches." /> }}
          columns={[
            { title: 'Code', dataIndex: 'id', width: 130, render: (v: string) => <span className="exch-code">{v}</span> },
            { title: 'Column, as DHCS prints it', dataIndex: 'label' },
            { title: 'Required?', dataIndex: 'requirementLabel', width: 200, render: (v: string, c) => <><Tag variant="filled" color={c.requirement === 'Yes' ? 'red' : c.requirement === 'Conditional' ? 'gold' : 'default'}>{v}</Tag>{c.conditionText && <div className="exch-muted">when {c.conditionText}</div>}</> },
            { title: 'What goes in it', dataIndex: 'formatText', width: 280, render: (v: string | null, c) => <>{c.codes ? <>One of: {(schemas.data!.codeLists[c.codes] ?? []).map((x) => (x.code === x.meaning ? x.code : `${x.code} ${x.meaning}`)).join('; ')}</> : v}{c.nullMeaning && <div className="exch-muted">{c.nullMeaning}</div>}</> },
            { title: 'Page', dataIndex: 'page', width: 64, align: 'right' },
          ]}
        />
        {usedLists.length > 0 && <Typography.Paragraph className="exch-muted ss-gap-top">Code lists used by this file: {usedLists.join(', ')}.</Typography.Paragraph>}
      </div>
      <Collapse items={[{ key: 'issues', label: `Known problems in the DHCS guidance itself (${schemas.data.sourceIssues.length})`, children: <ul>{schemas.data.sourceIssues.map((i) => <li key={i.issue}><strong>{i.source === 'SC03' ? 'ECM guidance' : i.source === 'SC04' ? 'Community Supports guidance' : 'Both'}{i.page !== '-' ? `, page ${i.page}` : ''}:</strong> {i.issue}</li>)}</ul> }]} />
    </div>
  );
}

export function SetupTab({ options, profileId, newFor, go }: { options: Options; profileId: string | null; newFor: string | null; go: Go }) {
  const refresh = useExchangeRefresh();
  const [view, setView] = useState<'plans' | 'connections' | 'statewide'>('plans');
  const [creating, setCreating] = useState(Boolean(newFor));
  const selected = profileId ?? options.profiles.find((p) => !p.is_reference)?.id ?? options.profiles[0]?.id ?? null;
  return (
    <div className="exch-stack">
      <div className="exch-card-head">
        <Segmented value={view} onChange={(v) => setView(v as typeof view)} options={[{ value: 'plans', label: 'Plan setups' }, { value: 'connections', label: 'Connections (EDI)' }, { value: 'statewide', label: 'Statewide layout (DHCS)' }]} />
        {view === 'plans' && options.can.createSetup && <Button type="primary" icon={<PlusOutlined />} onClick={() => setCreating(true)}>Set up a plan’s files</Button>}
      </div>
      {view === 'connections' ? <ConnectionsPanel /> : view === 'statewide' ? <SchemaBrowser /> : (
        <div className="exch-setup">
          <nav className="exch-profile-list" aria-label="Plan setups">
            {options.profiles.map((p) => (
              <button type="button" key={p.id} className={`exch-profile ${p.id === selected ? 'exch-profile-active' : ''}`} aria-current={p.id === selected} onClick={() => go({ profile: p.id })}>
                <span className="exch-profile-name">{p.name}</span>
                <span className="exch-muted">{p.is_reference ? 'Starting point for every plan' : options.payers.find((x) => x.id === p.payer_id)?.name ?? ''}</span>
                <ProfileTag status={p.status} />
              </button>
            ))}
          </nav>
          {selected ? <ProfileEditor key={selected} id={selected} options={options} /> : <Empty description="No setups yet." />}
        </div>
      )}
      {creating && <NewSetup options={options} payerId={newFor} onClose={(id) => { setCreating(false); refresh(); go({ newFor: null, ...(id ? { profile: id } : {}) }); }} />}
    </div>
  );
}
