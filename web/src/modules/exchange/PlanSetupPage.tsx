// How one plan packages the state's files: format, names, timing, columns and values. Changes are collected on the page and saved as one version
// with its reason and date. Precedent: the companion guide setup of the leading EDI tools: the standard stays, the partner's differences stand beside it.
import { States } from '../billing/PaymentsFrame';
import { historyItem } from '../../platform/FieldValue';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Select, Upload } from 'antd';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { api, download } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Columns, Facts, Fold, Folds, Head, MoreActions, Notice, Nothing, Page, Section, Side, Status } from '../../ui/Page';
import '../../styles/exchange.css';
import { count, errorText, FormDialog, LoadError, NoAccess, ReasonField, required } from '../billing/shared';
import { FileField, ProofLink, type ProofFile } from '../planforms/ProofFields';
import { uploadFile, useExchangeRefresh, useOptions, useProfile, useSchemas } from './data';
import { PROOF_KINDS } from './FileParts';
import { SendMenu } from './Deliveries';
import { FileName, nameOf, paths, ProfileTag, SourceWords } from './shared';
import type { Cadence, ExtraColumn, FileKind, FilePackaging, Files, Options, ProfileDetail, SchemaColumn, Schemas } from './types';

const KINDS: FileKind[] = ['MIF', 'ECM_RTF', 'OUTREACH', 'CS_AUTH', 'CS_RTF'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((label, value) => ({ value, label }));
const DATES = ['MM/DD/YYYY', 'M/D/YYYY', 'YYYYMMDD', 'YYYY-MM-DD', 'MMDDYYYY', 'MM-DD-YYYY'].map((value) => ({ value, label: value }));
const DELIMITERS: Record<string, string> = { ',': 'Comma', '|': 'Pipe', '\t': 'Tab', ';': 'Semicolon' };
const ENCODINGS: Record<string, string> = { 'utf-8': 'UTF-8', 'utf-8-bom': 'UTF-8 with BOM', 'windows-1252': 'Windows-1252' };
const EVERY: Record<Cadence['every'], string> = { month: 'Monthly', quarter: 'Quarterly', week: 'Weekly', two_weeks: 'Every two weeks', as_agreed: 'As agreed' };
const MEANS: Record<string, string> = { by_letter: 'Outreach or services, by its first letter', outreach: 'Outreach', services: 'Services' };

/** Five files side by side: their long names stand on the page itself. */
const SHORT: Partial<Record<FileKind, string>> = { MIF: 'Member information', ECM_RTF: 'ECM return', OUTREACH: 'Outreach', CS_AUTH: 'CS authorizations', CS_RTF: 'CS return' };
const shortName = (k: FileKind, name: string) => SHORT[k] ?? name;

export function PlanSetupPage() {
  const { id } = useParams(); const { can } = useMeta(); const profile = useProfile(id); const options = useOptions(); const schemas = useSchemas(); const back = { to: paths.setup, label: 'File setup' };
  if (!can('exchange_file.view')) return <Page cards parts><NoAccess what="see health plan files" /></Page>;
  const error = profile.error ?? options.error ?? schemas.error;
  if (error) return <Page cards parts><Head title="Plan setup" back={back} /><LoadError error={error} onRetry={() => { void profile.refetch(); void options.refetch(); void schemas.refetch(); }} title="Could not load the setup" /></Page>;
  if (!profile.data || !options.data || !schemas.data) return <Page cards parts><Head title="Plan setup" back={back} /></Page>;
  return <Opened key={id} detail={profile.data} options={options.data} schemas={schemas.data} />;
}

type Ask = 'save' | 'confirm' | 'unconfirm' | 'names' | 'holidays' | 'file' | null;
function Opened({ detail, options, schemas }: { detail: ProfileDetail; options: Options; schemas: Schemas }) {
  const { message, modal } = App.useApp(); const refresh = useExchangeRefresh(); const [params, setParams] = useSearchParams(); const p = detail.profile; const base = `/api/exchange/profiles/${p.id}`; const [files, setFiles] = useState<Files>(p.files ?? {}); const [dirty, setDirty] = useState(false); const [ask, setAsk] = useState<Ask>(null); const [error, setError] = useState<string | null>(null);
  const [timing, setTiming] = useState<number | null>(null); const [column, setColumn] = useState<string | null>(null); const [extra, setExtra] = useState<number | null>(null); const [read, setRead] = useState<{ file: File; result: Template } | null>(null); const [busy, setBusy] = useState(false);
  useEffect(() => { setFiles(p.files ?? {}); setDirty(false); }, [p.files]);
  useEffect(() => { if (!dirty) return undefined; const stop = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener('beforeunload', stop); return () => window.removeEventListener('beforeunload', stop); }, [dirty]);
  const kind = KINDS.includes(params.get('file') as FileKind) ? (params.get('file') as FileKind) : KINDS.find((k) => files[k] && files[k]!.enabled !== false) ?? 'MIF'; const spec = files[kind] ?? {}; const schema = schemas.files.find((f) => f.id === kind)!; const out = schema.direction === 'outbound'; const edit = options.can.setup && !p.is_reference; const planned = detail.versions.find((v) => v.version === null);
  const patch = (change: Partial<FilePackaging>) => { setFiles({ ...files, [kind]: { ...spec, ...change } }); setDirty(true); }; const byId = new Map(schema.columns.map((c) => [c.id, c])); const order = (spec.order?.length ? spec.order : schema.columns.map((c) => c.id)).filter((x) => byId.has(x)); const extras = spec.extraColumns ?? []; const cadences = spec.cadences ?? [];
  const move = (i: number, by: number) => { const next = [...order]; const [x] = next.splice(i, 1); next.splice(i + by, 0, x!); patch({ order: next }); };
  const readTemplate = async (file: File, sheet?: string) => { setBusy(true); setError(null); try { setRead({ file, result: await uploadFile<Template>(`${base}/template/${kind}`, file, sheet ? { sheet } : {}) }); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  const items = [
    edit && { key: 'names', label: 'Edit name and notes', onClick: () => setAsk('names') }, edit && { key: 'days', label: 'Plan holidays', onClick: () => setAsk('holidays') }, { key: 'blank', label: 'Download blank file', disabled: dirty, onClick: () => void download(`${base}/template/${kind}`).catch((e) => setError(errorText(e))) },
    edit && planned && { key: 'drop', label: 'Discard planned change', danger: true, onClick: () => modal.confirm({ title: 'Discard the planned change?', okText: 'Discard', okButtonProps: { danger: true }, onOk: async () => { await api(`${base}/planned`, { method: 'DELETE' }); refresh(); } }) },
    edit && p.status === 'confirmed' && { key: 'un', label: 'Withdraw confirmation', danger: true, onClick: () => setAsk('unconfirm') },
  ].filter(Boolean) as Array<{ key: string; label: string; onClick: () => void }>;
  const fileLine = [spec.format === 'xlsx' ? `Excel${spec.sheet ? `, sheet ${spec.sheet}` : ''}` : `CSV, ${(DELIMITERS[spec.delimiter ?? ','] ?? spec.delimiter ?? '').toLowerCase()}`].join('');
  return (
    <Page cards parts>
      <Head back={{ to: paths.setup, label: 'File setup' }} title={p.name} tab="Plan setup" status={<ProfileTag status={p.status} />} about={detail.payerName ?? 'For all plans'}
        actions={<><MoreActions items={[...items, historyItem('exchange_profile', p.id)]}>{dirty && <Button onClick={() => { setFiles(p.files ?? {}); setDirty(false); }}>Discard</Button>}</MoreActions>{dirty ? <Button type="primary" onClick={() => setAsk('save')}>Save changes</Button> : edit && p.status === 'not_confirmed' && p.payer_id ? <Button type="primary" onClick={() => setAsk('confirm')}>Record confirmation</Button> : null}</>} />
      <Notice of={[
        error && { tone: 'bad', title: error }, detail.problems.length > 0 && { tone: 'bad', title: `${count(detail.problems.length, 'setup error')}`, details: <ul>{detail.problems.map((x) => <li key={x}>{x}</li>)}</ul> },
        planned && { tone: 'info', title: `A change takes effect on ${formatDate(planned.effective_on)}`, why: planned.reason },
        p.status === 'not_confirmed' && { tone: 'warn', title: 'The plan has not confirmed this layout', why: 'Files made with it are for practice.', details: detail.askFor.length > 0 && <ul>{detail.askFor.map((a) => <li key={a.kind}>{nameOf(options, a.kind)}: {a.why}</li>)}</ul> },
      ]} />
      <States value={kind} go={(k) => setParams({ file: k }, { replace: true })} options={KINDS.map((k) => ({ value: k, label: shortName(k, nameOf(options, k)) }))} />
      <Columns side={<>
        <Side title="Plan"><Facts items={[p.status === 'confirmed' && ['Confirmed by', p.confirmation_ref], p.status === 'confirmed' && ['Date', formatDate(p.confirmed_on)], Boolean(p.confirmation_document_id) && ['Document', <ProofLink key="d" id={p.confirmation_document_id!} label="Open" />], ['Plan holidays', p.holidays?.length ? count(p.holidays.length, 'day') : 'None']]} />{p.notes && <p className="ss-quiet ss-gap-top">{p.notes}</p>}</Side>
        {detail.versions.length > 0 && <Side title="Versions"><ul className="exch-lines">{detail.versions.map((v) => <li key={v.id}><span>{v.version === null ? 'Planned' : `Version ${v.version}`}, {formatDate(v.effective_on)}</span><span className="ss-quiet">{v.changed_by_name}, {formatDateTime(v.changed_at)}: {v.reason}</span></li>)}</ul></Side>}
      </>}>
        <Section title={nameOf(options, kind)} extra={edit && <Button onClick={() => setAsk('file')}>Edit</Button>}>
          <Facts items={[['Used with this plan', spec.enabled === false ? 'No' : 'Yes'], ['Format', fileLine], ['File name', spec.fileName ? <FileName key="n" of={spec.fileName} /> : 'Standard'], ['Example', dirty ? 'Shown after saving' : detail.exampleNames[kind] ? <FileName key="x" of={detail.exampleNames[kind]!} /> : null], ['Column headers', spec.header === 'id' ? 'Column codes' : 'State element names'], ['Date format', spec.dateFormat ?? 'MM/DD/YYYY'], out && ['Submission method', options.routes.find((r) => r.value === (spec.route ?? 'not_set'))?.label], kind === 'MIF' && Boolean(p.payer_id) && ['Authorization number is for', spec.authorizationNumber ? <>{MEANS[spec.authorizationNumber.means]}{!spec.authorizationNumber.confirmed && <span className="bl-under">Not confirmed</span>}</> : 'Not confirmed'], Boolean(spec.source) && ['Source', <SourceWords key="s" source={spec.source!} />], Boolean(spec.notes) && ['Notes', spec.notes]].filter(Boolean) as Array<[string, React.ReactNode]>} />
        </Section>
        <Section title="Timing" count={cadences.length || undefined} extra={edit && <Button onClick={() => setTiming(cadences.length)}>Add</Button>}>
          <DataTable<{ i: number; c: Cadence }> rowKey="i" dataSource={cadences.map((c, i) => ({ i, c }))} pagination={false} opens={edit ? { run: (r) => setTiming(r.i) } : null} cards={['Due', 'Status']} locale={{ emptyText: <Nothing title="No due date set">State guidance: {schema.cadenceAsPrinted}</Nothing> }} columns={[
            { title: 'File', key: 'l', render: (_, { c }) => <><b>{c.label || EVERY[c.every]}</b>{c.fileName && <span className="bl-under bl-code bl-break">{c.fileName}</span>}</> }, { title: 'Due', key: 'd', render: (_, { c }) => <><span className="bl-needs">{dueWords(c)}</span>{out && c.reports && <span className="bl-under">{c.reports === 'previous_month' ? 'For the previous month' : 'For the same month'}</span>}</> },
            { title: 'Status', key: 's', render: (_, { c }) => <><Status tone={c.confirmed ? 'good' : 'warn'}>{c.confirmed ? 'Confirmed by plan' : 'Not confirmed'}</Status>{(c.source || c.basis) && <span className="bl-under">{c.source ? <SourceWords source={c.source} /> : c.basis}</span>}</> },
            ...(edit ? [{ title: <span className="ss-sr-only">Actions</span>, key: 'x', render: (_: unknown, { i, c }: { i: number; c: Cadence }) => <SendMenu name={c.label ?? 'timing'} items={[{ key: 'r', label: 'Remove', onClick: () => patch({ cadences: cadences.filter((_x, n) => n !== i) }) }]} /> }] : []),
          ]} />
        </Section>
        <Section title="Added columns" count={extras.length || undefined} extra={edit && <Button onClick={() => setExtra(extras.length)}>Add</Button>}>
          <DataTable<{ i: number; c: ExtraColumn }> rowKey="i" dataSource={extras.map((c, i) => ({ i, c }))} pagination={false} opens={edit ? { run: (r) => setExtra(r.i) } : null} cards={['Filled with', 'Status']} locale={{ emptyText: <Nothing title="No added columns" /> }} columns={[
            { title: 'Column', key: 'h', render: (_, { c }) => <><b>{c.header}</b><span className="bl-under">{c.position === 'start' ? 'Before the state columns' : 'After the state columns'}</span></> }, ...(out ? [{ title: 'Filled with', key: 'f', render: (_: unknown, { c }: { c: ExtraColumn }) => options.extraSources.find((s) => s.value === c.source)?.label ?? 'Blank' }] : []),
            { title: 'Status', key: 's', render: (_, { c }) => (c.mutuallyAgreed ? <><Status tone="good">Agreed</Status>{c.agreementRef && <span className="bl-under">{c.agreementRef}</span>}</> : <Status tone="warn">{c.proposed ? 'Proposed' : 'Not agreed'}</Status>) },
            ...(edit ? [{ title: <span className="ss-sr-only">Actions</span>, key: 'x', render: (_: unknown, { i, c }: { i: number; c: ExtraColumn }) => <SendMenu name={c.header} items={[{ key: 'r', label: 'Remove', onClick: () => patch({ extraColumns: extras.filter((_x, n) => n !== i) }) }]} /> }] : []),
          ]} />
        </Section>
        <Section title="Columns" count={order.length} extra={edit && <Upload accept=".csv,.xlsx,.txt" showUploadList={false} beforeUpload={(f) => { void readTemplate(f); return false; }}><Button loading={busy}>Read plan’s template</Button></Upload>}>
          <DataTable<{ i: number; c: SchemaColumn }> rowKey={(r) => r.c.id} dataSource={order.map((x, i) => ({ i, c: byId.get(x)! }))} opens={{ run: (r) => setColumn(r.c.id) }} pagination={{ pageSize: 25, hideOnSinglePage: true, showSizeChanger: false }} scroll={{ x: 'max-content' }} cards={['Header in the file', 'Requirement', 'Values']} columns={[
            { title: 'Column', key: 'c', render: (_, { i, c }) => <><b className="bl-needs">{c.label}</b><span className="bl-under">{i + 1}, {c.id}</span></> }, { title: 'Header in the file', key: 'h', render: (_, { c }) => <span className="bl-needs">{spec.rename?.[c.id] ?? (spec.header === 'id' ? c.id : 'Same')}</span> }, { title: 'Requirement', key: 'r', render: (_, { c }) => c.requirementLabel },
            ...([spec.valueMaps, spec.extraCodes, spec.refusedCodes].some((x) => Object.keys(x ?? {}).length > 0) ? [{ title: 'Values', key: 'v', render: (_: unknown, { c }: { c: SchemaColumn }) => { const words = [[Object.keys(spec.valueMaps?.[c.id] ?? {}).length, 'plan value'], [spec.extraCodes?.[c.id]?.length ?? 0, 'extra code'], [spec.refusedCodes?.[c.id]?.length ?? 0, 'code not accepted', 'codes not accepted']] as Array<[number, string, string?]>; return words.filter(([n]) => n).map(([n, one, many]) => count(n, one, many)).join(', '); } }] : []),
            ...(edit ? [{ title: <span className="ss-sr-only">Actions</span>, key: 'x', render: (_: unknown, { i, c }: { i: number; c: SchemaColumn }) => <SendMenu name={c.label} items={[...(i > 0 ? [{ key: 'u', label: 'Move up', onClick: () => move(i, -1) }, { key: 't', label: 'Move to the top', onClick: () => move(i, -i) }] : []), ...(i < order.length - 1 ? [{ key: 'd', label: 'Move down', onClick: () => move(i, 1) }] : [])]} /> }] : []),
          ]} />
        </Section>
        {!p.is_reference && <Folds><Fold title="Questions for the plan" summary={count(options.questionsForPlan.length, 'question')}><ol>{options.questionsForPlan.map((q) => <li key={q}>{q}</li>)}</ol></Fold></Folds>}
      </Columns>
      {ask === 'save' && <FormDialog<{ reason: string; effectiveOn: string }> title="Save changes" ok="Save" initial={{ effectiveOn: options.today }} about={p.status === 'confirmed' ? 'The plan’s confirmation ends when the change takes effect.' : undefined} onClose={() => setAsk(null)} onSave={async (v) => { await api(base, { method: 'PATCH', json: { files, reason: v.reason, effectiveOn: v.effectiveOn } }); message.success(v.effectiveOn > options.today ? 'Change planned' : 'Saved'); setDirty(false); refresh(); }}><Form.Item name="effectiveOn" label="Takes effect on" rules={[required('Takes effect on')]}><DateInput /></Form.Item><ReasonField /></FormDialog>}
      {ask === 'confirm' && <Confirm detail={detail} options={options} onClose={() => setAsk(null)} onDone={() => { message.success('Confirmation recorded'); refresh(); }} />}
      {ask === 'unconfirm' && <FormDialog<{ reason: string }> title="Withdraw confirmation?" ok="Withdraw" danger about="Files in this layout can’t be sent until the plan confirms it again." onClose={() => setAsk(null)} onSave={async (v) => { await api(`${base}/unconfirm`, { json: { reason: v.reason } }); refresh(); }}><ReasonField /></FormDialog>}
      {ask === 'names' && <FormDialog<{ name: string; notes?: string }> title="Edit name and notes" ok="Save" initial={{ name: p.name, notes: p.notes ?? undefined }} onClose={() => setAsk(null)} onSave={async (v) => { await api(base, { method: 'PATCH', json: { name: v.name, notes: v.notes || null } }); refresh(); }}><Form.Item name="name" label="Name" rules={[required('Name')]}><Input maxLength={120} /></Form.Item><Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 3, maxRows: 10 }} maxLength={5000} /></Form.Item></FormDialog>}
      {ask === 'holidays' && <Holidays days={p.holidays ?? []} onClose={() => setAsk(null)} onSave={async (days) => { await api(base, { method: 'PATCH', json: { holidays: days } }); refresh(); }} />}
      {ask === 'file' && <FileSettings kind={kind} spec={spec} out={out} options={options} onClose={() => setAsk(null)} onSave={patch} />}
      {timing !== null && <Timing cadence={cadences[timing]} out={out} mif={kind === 'MIF'} onClose={() => setTiming(null)} onSave={(c) => patch({ cadences: cadences[timing] ? cadences.map((x, n) => (n === timing ? c : x)) : [...cadences, c] })} />}
      {extra !== null && <FormDialog<ExtraColumn & { agreed: string }> title={extras[extra] ? 'Edit added column' : 'Add column'} ok="Done" initial={{ position: 'end', ...extras[extra], agreed: extras[extra]?.mutuallyAgreed ? 'yes' : 'no' }} onClose={() => setExtra(null)} onSave={async ({ agreed, ...v }) => { const c: ExtraColumn = { ...extras[extra], header: v.header.trim(), position: v.position, ...(v.source ? { source: v.source } : { source: undefined }), mutuallyAgreed: agreed === 'yes', agreementRef: agreed === 'yes' ? v.agreementRef : undefined }; patch({ extraColumns: extras[extra] ? extras.map((x, n) => (n === extra ? c : x)) : [...extras, c] }); }}>
        {(form) => <><Form.Item name="header" label="Column header" rules={[required('Column header')]}><Input maxLength={200} /></Form.Item><Form.Item name="position" label="Position" rules={[required('Position')]}><Choose options={[{ value: 'start', label: 'Before the state columns' }, { value: 'end', label: 'After the state columns' }]} /></Form.Item>{out && <Form.Item name="source" label="Filled with"><Select allowClear placeholder="Blank" options={options.extraSources} /></Form.Item>}
          <Form.Item name="agreed" label="The plan and the agency agreed" rules={[required('The plan and the agency agreed')]}><Choose options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'Not yet' }]} /></Form.Item><Form.Item noStyle shouldUpdate={(a, b) => a.agreed !== b.agreed}>{() => (form.getFieldValue('agreed') === 'yes' ? <Form.Item name="agreementRef" label="Agreement" extra="Who agreed, how and when." rules={[required('Agreement')]}><Input maxLength={250} /></Form.Item> : null)}</Form.Item></>}
      </FormDialog>}
      {column && <ColumnDialog key={column} column={byId.get(column)!} spec={spec} out={out} schemas={schemas} edit={edit} onClose={() => setColumn(null)} onSave={patch} />}
      {read && <TemplateDialog read={read} options={options} kind={kind} busy={busy} onSheet={(s) => void readTemplate(read.file, s)} onClose={() => setRead(null)} onUse={(add) => { const r = read.result; patch({ ...r.packaging, extraColumns: [...extras, ...r.unknown.filter((u) => add.includes(u.header) && !extras.some((e) => e.header === u.header)).map((u) => ({ header: u.header, position: u.position, mutuallyAgreed: false, proposed: true }))] }); setRead(null); }} />}
    </Page>
  );
}

function dueWords(c: Cadence): string {
  const d = c.due; const day = d.kind === 'day_of_month' ? `day ${d.day}` : d.kind === 'business_day' ? `business day ${d.n}` : d.kind === 'last_business_week' ? 'last business week' : WEEKDAYS[d.weekday]!.label;
  return `${EVERY[c.every]}${c.every === 'as_agreed' ? '' : `, ${day}`}${c.every === 'quarter' ? ` of month ${c.quarterMonth ?? 1}` : ''}`;
}

type TimingForm = { every: Cadence['every']; quarterMonth?: 1 | 2 | 3; due: string; day?: number; weekday?: number; reports?: Cadence['reports']; scope?: Cadence['scope']; label?: string; fileName?: string; title?: string; date?: string; url?: string; confirmed?: boolean };
function Timing({ cadence: c, out, mif, onClose, onSave }: { cadence?: Cadence; out: boolean; mif: boolean; onClose: () => void; onSave: (c: Cadence) => void }) {
  const d = c?.due; const initial: Partial<TimingForm> = c ? { every: c.every, quarterMonth: c.quarterMonth, due: d!.kind === 'weekday' ? undefined : d!.kind, day: d!.kind === 'day_of_month' ? d!.day : d!.kind === 'business_day' ? d!.n : undefined, weekday: d!.kind === 'weekday' ? d!.weekday : undefined, reports: c.reports, scope: c.scope, label: c.label, fileName: c.fileName, title: c.source?.title ?? c.basis, date: c.source?.date ?? undefined, url: c.source?.url ?? undefined, confirmed: c.confirmed } : { every: 'month', due: 'business_day', day: 1, reports: out ? 'previous_month' : undefined, scope: mif ? 'full' : undefined };
  const save = (v: TimingForm) => {
    const byWeek = ['week', 'two_weeks', 'as_agreed'].includes(v.every); const due: Cadence['due'] = byWeek ? { kind: 'weekday', weekday: v.weekday ?? 5 } : v.due === 'day_of_month' ? { kind: 'day_of_month', day: v.day ?? 1 } : v.due === 'last_business_week' ? { kind: 'last_business_week' } : { kind: 'business_day', n: v.day ?? 1 };
    onSave({ ...(c?.source || !c?.basis ? {} : { basis: v.title }), every: v.every, due, ...(v.every === 'quarter' ? { quarterMonth: v.quarterMonth ?? 1 } : {}), ...(out && !byWeek ? { reports: v.reports } : {}), ...(mif ? { scope: v.scope } : {}), label: v.label?.trim() || undefined, fileName: v.fileName?.trim() || undefined, source: v.title && (c?.source || !c?.basis) ? { title: v.title, date: v.date ?? null, url: v.url || null } : null, confirmed: v.confirmed === true });
  };
  return (
    <FormDialog<TimingForm> title={c ? 'Edit timing' : 'Add timing'} ok="Done" wide initial={initial} onClose={onClose} onSave={async (v) => save(v)}>
      {(form) => <><Form.Item name="every" label="Frequency" rules={[required('Frequency')]}><Select options={Object.entries(EVERY).map(([value, label]) => ({ value, label }))} /></Form.Item>
        <Form.Item noStyle shouldUpdate>{() => { const every = form.getFieldValue('every') as Cadence['every']; const due = form.getFieldValue('due') as string; const byWeek = ['week', 'two_weeks'].includes(every); return <>
          {byWeek && <Form.Item name="weekday" label="Weekday" rules={[required('Weekday')]}><Select options={WEEKDAYS} /></Form.Item>}
          {['month', 'quarter'].includes(every) && <div className="bl-form-row">{every === 'quarter' && <Form.Item name="quarterMonth" label="Month of the quarter" rules={[required('Month of the quarter')]}><Choose options={[{ value: 1, label: 'First' }, { value: 2, label: 'Second' }, { value: 3, label: 'Third' }]} /></Form.Item>}<Form.Item name="due" label="Due" rules={[required('Due')]}><Select options={[{ value: 'business_day', label: 'Business day' }, { value: 'day_of_month', label: 'Day of the month' }, { value: 'last_business_week', label: 'Last business week' }]} /></Form.Item>{due !== 'last_business_week' && <Form.Item name="day" label="Day" rules={[required('Day')]}><InputNumber min={1} max={due === 'day_of_month' ? 31 : 23} precision={0} className="ss-full" /></Form.Item>}</div>}
          {out && ['month', 'quarter'].includes(every) && <Form.Item name="reports" label="Reports on" rules={[required('Reports on')]}><Choose options={[{ value: 'previous_month', label: 'Previous month' }, { value: 'same_month', label: 'Same month' }]} /></Form.Item>}</>; }}</Form.Item>
        {mif && <Form.Item name="scope" label="Lists" rules={[required('Lists')]}><Choose options={[{ value: 'full', label: 'All assigned members' }, { value: 'additions', label: 'New members only' }]} /></Form.Item>}
        <Form.Item name="label" label="Name"><Input maxLength={120} /></Form.Item><Form.Item name="fileName" label="File name, if different"><Input maxLength={200} /></Form.Item>
        <Form.Item name="title" label="Source"><Input maxLength={250} placeholder="Document, email or call" /></Form.Item><div className="bl-form-row"><Form.Item name="date" label="Source date"><DateInput /></Form.Item><Form.Item name="url" label="Web address" rules={[{ type: 'url', message: 'Enter a full web address.' }]}><Input maxLength={500} /></Form.Item></div>
        <Form.Item name="confirmed" valuePropName="checked"><Checkbox>Confirmed by the plan</Checkbox></Form.Item></>}
    </FormDialog>
  );
}

function FileSettings({ kind, spec, out, options, onClose, onSave }: { kind: FileKind; spec: FilePackaging; out: boolean; options: Options; onClose: () => void; onSave: (v: Partial<FilePackaging>) => void }) {
  type F = FilePackaging & { used: string; means?: string; meansConfirmed?: boolean };
  return (
    <FormDialog<F> title="File" ok="Done" wide initial={{ format: 'csv', delimiter: ',', quoting: 'needed', encoding: 'utf-8', lineEnding: 'crlf', header: 'label', dateFormat: 'MM/DD/YYYY', route: 'not_set', ...spec, used: spec.enabled === false ? 'no' : 'yes', means: spec.authorizationNumber?.means, meansConfirmed: spec.authorizationNumber?.confirmed }} onClose={onClose}
      onSave={async ({ used, means, meansConfirmed, ...v }) => { onSave({ ...v, enabled: used === 'yes', fileName: v.fileName?.trim() || undefined, ...(kind === 'MIF' && means ? { authorizationNumber: { means: means as 'outreach', confirmed: meansConfirmed === true } } : {}) }); }}>
      {(form) => <><Form.Item name="used" label="Used with this plan" rules={[required('Used with this plan')]}><Choose options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} /></Form.Item><Form.Item name="format" label="Format" rules={[required('Format')]}><Choose options={[{ value: 'csv', label: 'CSV' }, { value: 'xlsx', label: 'Excel' }]} /></Form.Item>
        <Form.Item noStyle shouldUpdate={(a, b) => a.format !== b.format}>{() => (form.getFieldValue('format') === 'xlsx' ? <div className="bl-form-row"><Form.Item name="sheet" label="Sheet name"><Input maxLength={31} /></Form.Item><Form.Item name="headerTabs" label="Empty sheets to include"><Select mode="multiple" options={KINDS.filter((k) => k !== kind).map((k) => ({ value: k, label: nameOf(options, k) }))} /></Form.Item></div>
          : <><div className="bl-form-row"><Form.Item name="delimiter" label="Delimiter"><Select options={Object.entries(DELIMITERS).map(([value, label]) => ({ value, label }))} /></Form.Item><Form.Item name="quoting" label="Quotation marks"><Select options={[{ value: 'needed', label: 'Where needed' }, { value: 'all', label: 'Around every value' }]} /></Form.Item></div>
            <div className="bl-form-row"><Form.Item name="encoding" label="Encoding"><Select options={Object.entries(ENCODINGS).map(([value, label]) => ({ value, label }))} /></Form.Item><Form.Item name="lineEnding" label="Line ending"><Select options={[{ value: 'crlf', label: 'Windows (CRLF)' }, { value: 'lf', label: 'Unix (LF)' }]} /></Form.Item></div></>)}</Form.Item>
        <div className="bl-form-row"><Form.Item name="header" label="Column headers"><Select options={[{ value: 'label', label: 'State element names' }, { value: 'id', label: 'Column codes' }]} /></Form.Item><Form.Item name="dateFormat" label="Date format"><Select options={DATES} /></Form.Item></div>
        <Form.Item name="fileName" label="File name" extra={options.nameParts.map((n) => `{${n.value}}`).join(', ')}><Input maxLength={200} /></Form.Item>{out && <Form.Item name="route" label="Submission method"><Select options={options.routes} /></Form.Item>}
        {kind === 'MIF' && <><Form.Item name="means" label="Authorization number is for"><Select allowClear placeholder="Not confirmed" options={Object.entries(MEANS).map(([value, label]) => ({ value, label }))} /></Form.Item><Form.Item name="meansConfirmed" valuePropName="checked"><Checkbox>Confirmed by the plan</Checkbox></Form.Item></>}
        <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item></>}
    </FormDialog>
  );
}

const YES_NO = [{ code: '1', meaning: 'Yes' }, { code: '0', meaning: 'No' }];
/** One state column: its header in the plan's file and the plan's own values for it. */
function ColumnDialog({ column: c, spec, out, schemas, edit, onClose, onSave }: { column: SchemaColumn; spec: FilePackaging; out: boolean; schemas: Schemas; edit: boolean; onClose: () => void; onSave: (v: Partial<FilePackaging>) => void }) {
  const codes = c.codes ? schemas.codeLists[c.codes] ?? [] : c.format.startsWith('ind') ? [...YES_NO, ...(c.format === 'ind10na' ? [{ code: 'NA', meaning: 'Not assessed' }] : [])] : []; const now = spec.valueMaps?.[c.id] ?? {}; const theirs = (code: string) => Object.entries(now).filter(([, v]) => v === code).map(([k]) => k);
  const facts = <Facts items={[['Code', c.id], ['Requirement', c.requirementLabel], Boolean(c.conditionText) && ['When', c.conditionText], ['Format', c.formatText], Boolean(c.page) && ['Guidance page', c.page]]} />;
  if (!edit) return <Modal open title={c.label} footer={null} onCancel={onClose}>{facts}</Modal>;
  return (
    <FormDialog<{ header?: string; values?: Record<string, string[]>; refused?: string[]; extra?: Array<{ code: string; meaning: string }> }> title={c.label} ok="Done" wide={codes.length > 0} initial={{ header: spec.rename?.[c.id], values: Object.fromEntries(codes.map((x) => [x.code, theirs(x.code)])), refused: spec.refusedCodes?.[c.id] ?? [], extra: spec.extraCodes?.[c.id] ?? [] }} onClose={onClose} onSave={async (v) => {
      const rename = { ...(spec.rename ?? {}) }; if (v.header?.trim()) rename[c.id] = v.header.trim(); else delete rename[c.id]; const maps = { ...(spec.valueMaps ?? {}) }; const map = Object.fromEntries(Object.entries(v.values ?? {}).flatMap(([ours, list]) => (list ?? []).map((x) => [x.trim(), ours]).filter(([x]) => x))); if (Object.keys(map).length) maps[c.id] = map; else if (codes.length) delete maps[c.id]; 
      const refusedCodes = { ...(spec.refusedCodes ?? {}) }; const extraCodes = { ...(spec.extraCodes ?? {}) }; const extra = (v.extra ?? []).map((x) => ({ code: x.code.trim(), meaning: x.meaning.trim() }));
      if (v.refused?.length) refusedCodes[c.id] = v.refused; else delete refusedCodes[c.id]; if (extra.length) extraCodes[c.id] = extra; else delete extraCodes[c.id];
      onSave({ rename, valueMaps: maps, refusedCodes, extraCodes });
    }}>
      {facts}<Form.Item name="header" label="Header in the file"><Input maxLength={250} placeholder={spec.header === 'id' ? c.id : c.label} /></Form.Item>
      {codes.map((x) => <Form.Item key={x.code} name={['values', x.code]} label={`Plan’s value for ${x.code === x.meaning ? x.code : `${x.code}, ${x.meaning}`}`}><Select mode="tags" open={false} suffix={null} placeholder="Same as the state" /></Form.Item>)}
      {out && codes.length > 0 && <Form.Item name="refused" label="Codes the plan does not accept"><Select mode="multiple" optionFilterProp="label" placeholder="None" options={codes.map((x) => ({ value: x.code, label: x.code === x.meaning ? x.code : `${x.code}, ${x.meaning}` }))} /></Form.Item>}
      {!out && codes.length > 0 && <Form.Item label="Extra codes of this plan">
        <Form.List name="extra">{(rows, { add, remove }) => <>
          {rows.map((r) => <div key={r.key} className="bl-form-row"><Form.Item name={[r.name, 'code']} label="Code" rules={[required('Code')]}><Input maxLength={40} /></Form.Item><Form.Item name={[r.name, 'meaning']} label="Meaning" rules={[required('Meaning')]}><Input maxLength={200} /></Form.Item><Button type="text" onClick={() => remove(r.name)}>Remove</Button></div>)}
          <Button size="small" onClick={() => add()}>Add code</Button>
        </>}</Form.List>
      </Form.Item>}
    </FormDialog>
  );
}

interface Template { packaging: Pick<FilePackaging, 'format' | 'sheet' | 'header' | 'order' | 'rename'>; unknown: Array<{ header: string; position: 'start' | 'end' }>; missing: Array<{ id: string; label: string }>; loopMissing: boolean; sheets: string[]; sheet: string | null }
/** What the plan's own template says, before anything is taken over. */
function TemplateDialog({ read, options, kind, busy, onSheet, onUse, onClose }: { read: { file: File; result: Template }; options: Options; kind: FileKind; busy: boolean; onSheet: (s: string) => void; onUse: (add: string[]) => void; onClose: () => void }) {
  const r = read.result; const [add, setAdd] = useState(r.unknown.map((u) => u.header));
  return (
    <Modal open width={640} title={`${nameOf(options, kind)}: plan’s template`} okText="Use this layout" confirmLoading={busy} onOk={() => onUse(add)} onCancel={onClose}>
      <Notice of={[r.missing.length > 0 && { tone: 'warn', title: `${count(r.missing.length, 'state column')} not in the template`, why: r.loopMissing ? 'It may be from before the referral status columns were added. Ask the plan for its current template.' : undefined, details: <ul>{r.missing.map((m) => <li key={m.id}>{m.label}</li>)}</ul> }]} />
      <Facts items={[['File', read.file.name], ['Format', r.packaging.format === 'xlsx' ? 'Excel' : 'CSV'], ['Columns recognized', r.packaging.order?.length ?? 0], ['Renamed', Object.keys(r.packaging.rename ?? {}).length]]} />
      {r.sheets.length > 1 && <Select aria-label="Sheet" value={r.sheet ?? undefined} onChange={onSheet} options={r.sheets.map((s) => ({ value: s, label: s }))} />}
      {r.unknown.length > 0 && <Section title="Columns to add"><Checkbox.Group value={add} onChange={setAdd} options={r.unknown.map((u) => ({ value: u.header, label: u.header }))} /></Section>}
    </Modal>
  );
}

function Confirm({ detail, options, onClose, onDone }: { detail: ProfileDetail; options: Options; onClose: () => void; onDone: () => void }) {
  const open = KINDS.some((k) => detail.profile.files[k]?.enabled !== false && (detail.profile.files[k]?.cadences ?? []).some((c) => !c.confirmed));
  return (
    <FormDialog<{ ref: string; on: string; route: string; file?: ProofFile; cites?: string; columns?: Record<string, string>; timing?: boolean }> title="Record confirmation" ok="Record" wide initial={{ on: options.today, route: detail.profile.delivery_route ?? undefined }} onClose={onClose} onSave={async (v) => {
      const columns: Partial<Record<FileKind, Record<string, string>>> = {}; detail.proposed.forEach((p, i) => { const answer = v.columns?.[i]; if (answer) (columns[p.kind] ??= {})[p.header] = answer; });
      await api(`/api/exchange/profiles/${detail.profile.id}/confirm`, { json: { confirmationRef: v.ref, confirmedOn: v.on, deliveryRoute: v.route, documentId: v.file?.id ?? null, cites: v.cites || null, columns, timing: v.timing === true } }); onDone();
    }}>
      {(form) => <><div className="bl-form-row"><Form.Item name="ref" label="Confirmed by" rules={[required('Confirmed by'), { min: 5, message: 'Enter at least 5 characters.' }]}><Input maxLength={250} placeholder="Name and role at the plan" /></Form.Item><Form.Item name="on" label="Date" rules={[required('Date')]}><DateInput what="Confirmation date" max="today" /></Form.Item></div>
        <Form.Item name="route" label="How files are delivered" rules={[required('How files are delivered')]}><Choose options={[{ value: 'sftp', label: 'Secure file transfer (SFTP)' }, { value: 'portal', label: 'Plan’s portal' }, { value: 'secure_email', label: 'Secure email' }]} /></Form.Item>
        <Form.Item name="file" label="Plan’s letter, email or template"><FileField accept={PROOF_KINDS} /></Form.Item>
        <Form.Item name="cites" label="Document, if no file is attached" dependencies={['file']} rules={[{ validator: (_, x?: string) => (x?.trim() || form.getFieldValue('file') ? Promise.resolve() : Promise.reject(new Error('Attach a file or name the document.'))) }]}><Input maxLength={250} placeholder="Title, date and page" /></Form.Item>
        {detail.proposed.length > 0 && <Section title="Added columns">{detail.proposed.map((p, i) => <Form.Item key={`${p.kind}-${p.header}`} name={['columns', i]} label={new Set(detail.proposed.map((x) => x.kind)).size > 1 ? `${p.header}, ${nameOf(options, p.kind)}` : p.header} rules={[{ required: true, message: 'An answer is required.' }]}><Choose options={[{ value: 'agreed', label: 'Agreed' }, { value: 'left_out', label: 'Leave out' }]} /></Form.Item>)}</Section>}
        {open && <Form.Item name="timing" valuePropName="checked"><Checkbox>The plan also confirmed the timing</Checkbox></Form.Item>}</>}
    </FormDialog>
  );
}

function Holidays({ days, onClose, onSave }: { days: string[]; onClose: () => void; onSave: (days: string[]) => Promise<void> }) {
  const [list, setList] = useState([...days].sort()); const [day, setDay] = useState<string | null>(null);
  return <FormDialog<Record<string, never>> title="Plan holidays" ok="Save" about="Business days skip these dates." onClose={onClose} onSave={() => onSave(list)}>
    <div className="exch-add l-flex l-g8"><DateInput value={day ?? undefined} onChange={(v: string | null) => setDay(v)} aria-label="Date" /><Button disabled={!day || list.includes(day)} onClick={() => { setList([...list, day!].sort()); setDay(null); }}>Add</Button></div>
    {list.length ? <ul className="exch-lines">{list.map((d) => <li key={d}><span className="bl-row">{formatDate(d)}<Button type="text" size="small" onClick={() => setList(list.filter((x) => x !== d))}>Remove</Button></span></li>)}</ul> : <p className="ss-quiet">No dates</p>}
  </FormDialog>;
}
