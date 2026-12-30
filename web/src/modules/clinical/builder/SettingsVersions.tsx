// Form settings (title, languages, who fills it in, source and licence, where it is offered) and the version history
// with a side-by-side compare.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Input, InputNumber, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../../lib/act';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { cGet, errorText, type FormCompare, type FormDetail, type FormRow, type FormVersionRow } from '../api';
import { FormRenderer } from '../FormRenderer';
import { allFields, diffDefinitions, displayValue, fieldMap, type DefinitionDiff, type FormDefinition, type FormField } from '../forms-eval';
import { uniqueKey } from './defs';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Facts, MoreActions, Nothing, Section, Status } from '../../../ui/Page';
import { ConditionEditor } from './pieces';
import { changeWord, hasSpanish, text, typeLabel } from './defs';
import type { Mutate } from './FieldProperties';
import { Row, TextField } from './pieces';
import { DataTable } from '../../../platform/DataTable';
import { ListInput } from '../../../platform/ListInput';

const LICENSES = [{ value: 'agency_owned', label: 'Our own form' }, { value: 'public_domain', label: 'Public domain' }, { value: 'free_with_attribution', label: 'Free with attribution' }, { value: 'government_form', label: 'Government form' }, { value: 'permission_needed', label: 'Permission required' }];

/** The programs and roles a note template is for. A template from before the list named one program. */
const offeredTo = (f: FormRow) => ({ program_ids: f.program_ids?.length ? f.program_ids : f.program_id ? [f.program_id] : [], role_ids: f.role_ids ?? [] });

export function SettingsPanel({ def, mutate, form, disabled, canManage, onRecordSaved }: { def: FormDefinition; mutate: Mutate; form: FormRow; disabled?: boolean; canManage: boolean; onRecordSaved: () => void }) {
  const { message } = App.useApp();
  const { picklist } = useMeta();
  const spanish = hasSpanish(def);
  const settings = def.settings ?? {};
  const [record, setRecord] = useState({ category: form.category, note_types: form.note_types ?? [], ...offeredTo(form), min_age: form.min_age, max_age: form.max_age, description: form.description ?? '' });
  const [saving, setSaving] = useState(false); const [listWords, setListWords] = useState(false);
  const recordDirty = JSON.stringify(record) !== JSON.stringify({ category: form.category, note_types: form.note_types ?? [], ...offeredTo(form), min_age: form.min_age, max_age: form.max_age, description: form.description ?? '' });
  const saveRecord = async () => {
    setSaving(true);
    try { await api(`/api/o/form_definition/${form.id}`, { method: 'PATCH', json: { ...record, note_types: record.category === 'note_template' ? record.note_types : [], program_id: null } }); message.success('Saved.'); onRecordSaved(); }
    catch (e) { message.error(errorText(e)); }
    finally { setSaving(false); }
  };
  const setSettings = (patch: Partial<NonNullable<FormDefinition['settings']>>) => mutate((draft) => { draft.settings = { ...(draft.settings ?? {}), ...patch }; });
  const closings = def.closings ?? [];
  const setClosings = (change: (list: NonNullable<FormDefinition['closings']>) => NonNullable<FormDefinition['closings']>) => mutate((draft) => { const next = change(draft.closings ?? []); if (next.length) draft.closings = next; else delete draft.closings; });
  return (
    <div className="clb-settings">
      <div className="cl-stack">
      <Section title="Respondents">
        <div className="clb-props">
          <Row label="Completed by">
            <Checkbox.Group disabled={disabled} value={settings.whoMayFill ?? ['staff']} onChange={(v) => setSettings({ whoMayFill: (v.length ? v : ['staff']) as Array<'staff' | 'member'> })} options={[{ value: 'staff', label: 'Staff' }, { value: 'member', label: 'Member' }]} />
          </Row>
          <Checkbox disabled={disabled} checked={Boolean(settings.requireSignature)} onChange={(e) => setSettings({ requireSignature: e.target.checked || undefined })}>Require staff signature</Checkbox>
          <Checkbox disabled={disabled} checked={Boolean(settings.levelOfCare)} onChange={(e) => setSettings({ levelOfCare: e.target.checked || undefined })}>Level-of-care tool</Checkbox>
        </div>
      </Section>
      <Section title="Display">
        <div className="clb-props">
          <TextField id="clb-set-title" label="Form title" value={def.title} spanish={spanish} disabled={disabled} onChange={(v) => mutate((draft) => { draft.title = v ?? ''; })} />
          <TextField id="clb-set-desc" label="Description" value={def.description} spanish={spanish} multiline disabled={disabled} onChange={(v) => mutate((draft) => { draft.description = v; })} />
          <TextField id="clb-set-inst" label="Instructions" value={def.instructions} spanish={spanish} multiline disabled={disabled} onChange={(v) => mutate((draft) => { draft.instructions = v; })} />
          <TextField id="clb-set-result" label="Result note" value={settings.resultNote} spanish={spanish} multiline disabled={disabled} onChange={(v) => setSettings({ resultNote: v })} />
          {(settings.whoMayFill ?? ['staff']).includes('member') && <Row label="Member sees"><Choose label="Member sees" disabled={disabled} value={settings.layout ?? 'pages'} onChange={(layout) => setSettings({ layout: layout === 'pages' ? undefined : layout })} options={[{ value: 'pages', label: 'A page at a time' }, { value: 'one_at_a_time', label: 'One question at a time' }]} /></Row>}
          <Checkbox disabled={disabled} checked={Boolean(settings.keepHidden)} onChange={(e) => setSettings({ keepHidden: e.target.checked || undefined })}>Keep answers of questions that become hidden</Checkbox>
        </div>
      </Section>
      {!(disabled && closings.length === 0) && <Section title="Closing messages" count={closings.length} extra={!disabled && <Button icon={<Icon name="plus" />} onClick={() => setClosings((list) => [...list, { key: uniqueKey('closing', list.map((c) => c.key)), when: { all: [] }, message: 'Thank you.' }])}>Add message</Button>}>
        {!closings.length && <p className="l-quiet">None. A closing message is shown after the form is sent.</p>}
        {closings.map((c, i) => (
          <div key={c.key} className="clb-rule-box">
            <header><b>Message {i + 1}</b>{!disabled && <Button type="text" icon={<Icon name="trash" />} aria-label={`Remove message ${i + 1}`} onClick={() => setClosings((list) => list.filter((x) => x.key !== c.key))} />}</header>
            <Row label="Shown when"><ConditionEditor def={def} value={c.when} disabled={disabled} emptyText="Always. The first message that applies is shown." onChange={(when) => setClosings((list) => list.map((x) => (x.key === c.key ? { ...x, when: when ?? { all: [] } } : x)))} /></Row>
            <TextField id={`clb-close-${c.key}`} label="Message" value={c.message} spanish={spanish} multiline disabled={disabled} onChange={(v) => setClosings((list) => list.map((x) => (x.key === c.key ? { ...x, message: v ?? '' } : x)))} />
          </div>
        ))}
      </Section>}
      </div>
      <div className="cl-stack">
      <Section title="Availability" extra={canManage && recordDirty ? <Button data-saves loading={saving} onClick={() => void saveRecord()}>Save</Button> : undefined}>
        <div className="clb-props">
          <Row label="Category" htmlFor="clb-set-cat"><Select id="clb-set-cat" disabled={!canManage} value={record.category} options={(picklist('form_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} onChange={(category) => setRecord({ ...record, category })} /></Row>
          {record.category === 'note_template' && <Row label="Note types" htmlFor="clb-set-nt"><Select id="clb-set-nt" disabled={!canManage} mode="multiple" placeholder="Every note type" value={record.note_types} onChange={(note_types) => setRecord({ ...record, note_types })} options={(picklist('note_type')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Row>}
          {record.category === 'note_template' && <><Row label="Programs" htmlFor="clb-set-programs"><ListInput id="clb-set-programs" listOf="program" disabled={!canManage} placeholder="Every program" value={record.program_ids} onChange={(v) => setRecord({ ...record, program_ids: v ?? [] })} /></Row>
            <Row label="Roles" htmlFor="clb-set-roles"><ListInput id="clb-set-roles" listOf="role" disabled={!canManage} placeholder="Every role" value={record.role_ids} onChange={(v) => setRecord({ ...record, role_ids: v ?? [] })} /></Row></>}
          <div className="clb-grid2">
            <Row label="Minimum age" htmlFor="clb-set-min"><InputNumber id="clb-set-min" disabled={!canManage} className="clb-points" min={0} max={120} placeholder="Any" value={record.min_age} onChange={(min_age) => setRecord({ ...record, min_age })} /></Row>
            <Row label="Maximum age" htmlFor="clb-set-max"><InputNumber id="clb-set-max" disabled={!canManage} className="clb-points" min={0} max={120} placeholder="Any" value={record.max_age} onChange={(max_age) => setRecord({ ...record, max_age })} /></Row>
          </div>
          {record.description === (text(def.description) || '') && !listWords && record.description ? <div><Button type="link" className="cl-flush" onClick={() => setListWords(true)} disabled={!canManage}>Use other words in the form list</Button></div> : <Row label="Description in the form list" htmlFor="clb-set-rd"><Input.TextArea id="clb-set-rd" disabled={!canManage} autoSize={{ minRows: 2, maxRows: 4 }} value={record.description} onChange={(e) => setRecord({ ...record, description: e.target.value })} /></Row>}
        </div>
      </Section>
      <Section title="Source and license">
        <div className="clb-props">
          <Row label="Source" htmlFor="clb-set-src"><Input id="clb-set-src" disabled={disabled} value={def.source?.name ?? ''} onChange={(e) => mutate((draft) => { draft.source = e.target.value || draft.source?.edition ? { ...(draft.source ?? { name: '' }), name: e.target.value } : undefined; })} /></Row>
            <Row label="Edition" htmlFor="clb-set-ed"><Input id="clb-set-ed" disabled={disabled} value={def.source?.edition ?? ''} onChange={(e) => mutate((draft) => { draft.source = { ...(draft.source ?? { name: '' }), edition: e.target.value || undefined }; })} /></Row>

          <div className="clb-grid2">
            <Row label="License" htmlFor="clb-set-lic"><Select id="clb-set-lic" disabled={disabled} value={def.license?.status ?? 'agency_owned'} options={LICENSES} onChange={(status) => mutate((draft) => { draft.license = { ...(draft.license ?? {}), status }; })} /></Row>
            <Row label="Owner" htmlFor="clb-set-holder"><Input id="clb-set-holder" disabled={disabled} value={def.license?.holder ?? ''} onChange={(e) => mutate((draft) => { draft.license = { ...(draft.license ?? { status: 'agency_owned' }), holder: e.target.value || undefined }; })} /></Row>
          </div>
          <Row label="Attribution" htmlFor="clb-set-attr"><Input.TextArea id="clb-set-attr" disabled={disabled} autoSize={{ minRows: 2, maxRows: 5 }} value={def.license?.attribution ?? ''} onChange={(e) => mutate((draft) => { draft.license = { ...(draft.license ?? { status: 'agency_owned' }), attribution: e.target.value || undefined }; })} /></Row>
          <Row label="License terms" htmlFor="clb-set-terms"><Input.TextArea id="clb-set-terms" disabled={disabled} autoSize={{ minRows: 2, maxRows: 5 }} value={def.license?.terms ?? ''} onChange={(e) => mutate((draft) => { draft.license = { ...(draft.license ?? { status: 'agency_owned' }), terms: e.target.value || undefined }; })} /></Row>
          <Checkbox disabled={disabled} checked={Boolean(def.license?.confirmBeforeUse)} onChange={(e) => mutate((draft) => { draft.license = { ...(draft.license ?? { status: 'agency_owned' }), confirmBeforeUse: e.target.checked || undefined }; })}>Require license confirmation before use</Checkbox>
          {form.license_confirmed_at && <Facts items={[['Confirmed', `${formatDateTime(form.license_confirmed_at)}${form._labels?.license_confirmed_by ? ` by ${form._labels.license_confirmed_by}` : ''}`], ['Reference', form.license_reference]]} />}
        </div>
      </Section>
      </div>
    </div>
  );
}

// ----- Versions -----
const fetchVersion = (id: string) => api<{ definition: FormDefinition }>(`/api/o/form_version/${id}`).then((r) => r.definition);
function describeField(field: FormField | undefined): string {
  if (!field) return '';
  const parts = [`${typeLabel(field.type)}: ${text(field.label)}`];
  if (field.options?.length) parts.push(`Choices: ${field.options.map((o) => `${text(o.label)}${o.score !== undefined ? ` (${o.score})` : ''}`).join(' · ')}`);
  if (field.required) parts.push('Required');
  if (field.help) parts.push(`Help: ${text(field.help)}`);
  if (field.formula) parts.push(`Formula: ${field.formula}`);
  if (field.default !== undefined) parts.push(`Starts as: ${displayValue(field, field.default)}`);
  return parts.join('\n');
}

function CompareView({ before, after, diff, fromLabel, toLabel }: { before: FormDefinition; after: FormDefinition; diff: DefinitionDiff; fromLabel: string; toLabel: string }) {
  const a = fieldMap(before); const b = fieldMap(after);
  const total = diff.added.length + diff.removed.length + diff.changed.length + diff.other.length;
  if (!total) return <Nothing title="No differences" />;
  const rows = [
    ...diff.added.map((key) => ({ key, change: 'Added', color: 'green', before: '', after: describeField(b.get(key)), what: '' })),
    ...diff.removed.map((key) => ({ key, change: 'Removed', color: 'red', before: describeField(a.get(key)), after: '', what: '' })),
    ...diff.changed.map((c) => ({ key: c.key, change: 'Changed', color: 'gold', before: describeField(a.get(c.key)), after: describeField(b.get(c.key)), what: c.what.map(changeWord).join(', ') })),
  ];
  const labels = new Map([...allFields(before), ...allFields(after)].map((f) => [f.key, text(f.label)]));
  const labelOf = (key: string) => labels.get(key) || '';
  return (
    <div className="l-flex l-col l-g8 l-min0">
      <p>{diff.added.length} added · {diff.removed.length} removed · {diff.changed.length} changed{diff.other.length > 0 ? ` · also changed: ${diff.other.map(changeWord).join(', ')}` : ''}</p>
      {rows.length > 0 && (
        <div className="cl-table">
          <DataTable opens={null} size="small" pagination={false} rowKey="key" dataSource={rows} scroll={{ x: 640 }}
            columns={[
              { title: 'Question', dataIndex: 'key', width: 170, render: (key: string, row) => <div><Status tone={row.change === 'Added' ? 'good' : row.change === 'Removed' ? 'bad' : 'warn'}>{row.change}</Status><div className="l-tiny">{labelOf(key)}</div>{row.what && <div className="l-tiny l-faint">{row.what}</div>}</div> },
              { title: fromLabel, dataIndex: 'before', render: (value: string) => (value ? <div className="cl-pre l-any l-pre clb-diff-old">{value}</div> : <span className="ss-empty">Not in this version</span>) },
              { title: toLabel, dataIndex: 'after', render: (value: string) => (value ? <div className="cl-pre l-any l-pre clb-diff-new">{value}</div> : <span className="ss-empty">Not in this version</span>) },
            ]}
          />
        </div>
      )}
    </div>
  );
}

export function VersionsPanel({ detail, def, saveNow, disabled, onRestore }: { detail: FormDetail; def: FormDefinition; saveNow: () => Promise<boolean>; disabled?: boolean; onRestore: (definition: FormDefinition) => void }) {
  const { message, modal } = App.useApp();
  const { personName } = useMeta();
  const versions = detail.versions; const uses = useQuery({ queryKey: ['form-uses', detail.form.id], queryFn: () => act<{ uses: Array<{ kind: string; name: string; to: string }> }>('list_form_uses', { form_id: detail.form.id }).then((r) => r.uses) });
  const [from, setFrom] = useState<number | undefined>(versions[0]?.version);
  const [to, setTo] = useState<number | 'draft'>('draft');
  const [viewing, setViewing] = useState<FormVersionRow | null>(null);
  const [asked, setAsked] = useState<{ from: number; to: number | 'draft'; stamp: number } | null>(null);
  const fromRow = versions.find((v) => v.version === asked?.from);
  const toRow = asked && asked.to !== 'draft' ? versions.find((v) => v.version === asked.to) : undefined;
  const compare = useQuery({
    queryKey: ['clinical', 'form-compare', detail.form.id, asked], enabled: Boolean(asked && fromRow), retry: false,
    queryFn: async () => {
      const [server, before, after] = await Promise.all([
        cGet<FormCompare>(`/forms/${detail.form.id}/compare?from=${asked!.from}&to=${asked!.to}`), fetchVersion(fromRow!.id), toRow ? fetchVersion(toRow.id) : Promise.resolve(def),
      ]);
      return { diff: server.diff ?? diffDefinitions(before, after), before, after };
    },
  });
  const view = useQuery({ queryKey: ['clinical', 'form-version', viewing?.id], enabled: Boolean(viewing), queryFn: () => fetchVersion(viewing!.id) });
  const runCompare = async () => {
    if (from === undefined) return;
    if (to === 'draft' && !(await saveNow())) { message.warning('Fix the problems in the working copy first, so it can be saved and compared.'); return; }
    setAsked({ from, to, stamp: Date.now() });
  };
  const restore = (version: FormVersionRow) => modal.confirm({
    title: `Restore version ${version.version}?`, content: 'The draft is replaced with that version.', okText: 'Add to draft',
    onOk: async () => { try { onRestore(await fetchVersion(version.id)); message.success(`Version ${version.version} is now the working copy.`); } catch (e) { message.error(errorText(e)); } },
  });
  // Saving as part of publishing is no change of its own.
  const changedSince = !detail.form.published_at || Date.parse(detail.form.updated_at) - Date.parse(detail.form.published_at) > 60_000;
  const options = versions.map((v) => ({ value: v.version, label: `Version ${v.version} (${formatDateTime(v.published_at)})` }));
  return (
    <div className="cl-stack">
      <Section title="Published versions">
        {changedSince && <p className="l-quiet">{detail.form.published_at ? 'Changed since it was published' : 'Not published yet'}. Draft saved {formatDateTime(detail.form.updated_at)}.</p>}
        <DataTable<FormVersionRow> opens={{ run: (row) => setViewing(row) }} rowKey="id" pagination={false} dataSource={versions} locale={{ emptyText: 'No published versions' }} cards={['Published']}
          columns={[
            { title: 'Version', dataIndex: 'version', render: (v: number) => <b>Version {v}{v === detail.form.published_version && detail.form.status === 'published' ? <> <Status tone="good">Current</Status></> : null}</b> },
            { title: 'Published', dataIndex: 'published_at', render: (v: string, row) => `${formatDateTime(v)}${row.published_by ? ` · ${personName(row.published_by)}` : ''}` },
            ...(versions.some((v) => v.effective_on) ? [{ title: 'Effective', dataIndex: 'effective_on', render: (v: string | null) => formatDate(v) }] : []),
            { title: 'Change note', dataIndex: 'change_note', render: (v: string | null) => v || '' },
            { title: '', key: 'actions', align: 'right', render: (_: unknown, row) => <MoreActions items={[{ key: 'view', label: 'View', onClick: () => setViewing(row) }, { key: 'compare', label: 'Compare with draft', onClick: () => { setFrom(row.version); setTo('draft'); } }, ...(!disabled ? [{ key: 'restore', label: 'Restore as draft', onClick: () => restore(row) }] : [])]} /> },
          ]}
        />
      </Section>
      {uses.data && <Section title="Where it is used">{uses.data.length ? <ul className="l-list l-grid l-g8">{uses.data.map((u, i) => <li key={i}><span className="l-tiny">{u.kind}</span> <Link to={u.to}>{u.name}</Link></li>)}</ul> : <p className="l-tiny">No packet, rule or workflow uses it.</p>}</Section>}
      {(versions.length > 1 || (versions.length === 1 && changedSince)) && (
        <Section title="Compare">
          <div className="clb-compare">
            <Select aria-label="Compare from" value={from} onChange={setFrom} options={options} popupMatchSelectWidth={false} />
            <Select aria-label="Compare with" value={to} onChange={setTo} options={[{ value: 'draft', label: 'Draft' }, ...options]} popupMatchSelectWidth={false} />
            <Button loading={compare.isFetching} disabled={from === undefined || from === to} onClick={() => void runCompare()}>Compare</Button>
          </div>
          {compare.isFetching ? <Skeleton active paragraph={{ rows: 3 }} /> : compare.error ? <Nothing title={errorText(compare.error)} action={<Button onClick={() => void compare.refetch()}>Retry</Button>} /> : compare.data && asked
            && <CompareView before={compare.data.before} after={compare.data.after} diff={compare.data.diff} fromLabel={`Version ${asked.from}`} toLabel={asked.to === 'draft' ? 'Draft' : `Version ${asked.to}`} />}
        </Section>
      )}
      <Modal title={viewing ? `Version ${viewing.version}` : ''} open={Boolean(viewing)} onCancel={() => setViewing(null)} footer={<Button onClick={() => setViewing(null)}>Close</Button>} width={640} destroyOnHidden>
        {view.isLoading ? <Skeleton active /> : view.error ? <Nothing title={errorText(view.error)} /> : view.data ? <FormRenderer def={view.data} answers={{}} onChange={() => undefined} idPrefix="clbver" staffNotes /> : null}
      </Modal>
    </div>
  );
}
