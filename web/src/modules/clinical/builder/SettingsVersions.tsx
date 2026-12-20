// Form settings (title, languages, who fills it in, source and licence, where it is offered) and the version history
// with a side-by-side compare.
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Checkbox, Empty, Input, InputNumber, Modal, Select, Skeleton, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { cGet, errorText, type FormCompare, type FormDetail, type FormRow, type FormVersionRow } from '../api';
import { FormRenderer } from '../FormRenderer';
import { diffDefinitions, displayValue, fieldMap, missingTranslations, type DefinitionDiff, type FormDefinition, type FormField } from '../forms-eval';
import { Facts } from '../shared';
import { changeWord, hasSpanish, text, typeLabel } from './defs';
import type { Mutate } from './FieldProperties';
import { Row, TextField } from './pieces';

const LICENSES = [{ value: 'agency_owned', label: 'Our own form' }, { value: 'public_domain', label: 'Public domain' }, { value: 'free_with_attribution', label: 'Free to use with credit' }, { value: 'government_form', label: 'Government form' }, { value: 'permission_needed', label: 'Permission needed for each use' }];
const CATEGORIES = [['note_template', 'Note template'], ['instrument', 'Screening tool'], ['assessment', 'Assessment'], ['consent', 'Consent'], ['intake', 'Intake'], ['other', 'Other']].map(([value, label]) => ({ value: value!, label: label! }));

export function SettingsPanel({ def, mutate, form, disabled, canManage, onRecordSaved }: { def: FormDefinition; mutate: Mutate; form: FormRow; disabled?: boolean; canManage: boolean; onRecordSaved: () => void }) {
  const { message } = App.useApp();
  const { picklist } = useMeta();
  const spanish = hasSpanish(def);
  const settings = def.settings ?? {};
  const [record, setRecord] = useState({ category: form.category, note_types: form.note_types ?? [], min_age: form.min_age, max_age: form.max_age, description: form.description ?? '' });
  const [saving, setSaving] = useState(false);
  const recordDirty = JSON.stringify(record) !== JSON.stringify({ category: form.category, note_types: form.note_types ?? [], min_age: form.min_age, max_age: form.max_age, description: form.description ?? '' });
  const missing = spanish ? missingTranslations(def, 'es') : [];
  const saveRecord = async () => {
    setSaving(true);
    try { await api(`/api/o/form_definition/${form.id}`, { method: 'PATCH', json: { ...record, note_types: record.category === 'note_template' ? record.note_types : [] } }); message.success('Saved.'); onRecordSaved(); }
    catch (e) { message.error(errorText(e)); }
    finally { setSaving(false); }
  };
  const setSettings = (patch: Partial<NonNullable<FormDefinition['settings']>>) => mutate((draft) => { draft.settings = { ...(draft.settings ?? {}), ...patch }; });
  return (
    <div className="clb-settings">
      <Card size="small" className="cl-card" title="What people see">
        <div className="clb-props">
          <TextField id="clb-set-title" label="Form title" value={def.title} spanish={spanish} disabled={disabled} onChange={(v) => mutate((draft) => { draft.title = v ?? ''; })} />
          <TextField id="clb-set-desc" label="Short description (for staff choosing a form)" value={def.description} spanish={spanish} multiline disabled={disabled} onChange={(v) => mutate((draft) => { draft.description = v; })} />
          <TextField id="clb-set-inst" label="Instructions at the top of the form" value={def.instructions} spanish={spanish} multiline disabled={disabled} onChange={(v) => mutate((draft) => { draft.instructions = v; })} />
          <TextField id="clb-set-result" label="Note printed with the result" help="For example: “Completing this tool is not an assessment.”" value={settings.resultNote} spanish={spanish} multiline disabled={disabled} onChange={(v) => setSettings({ resultNote: v })} />
        </div>
      </Card>
      <Card size="small" className="cl-card" title="Languages and who fills it in">
        <div className="clb-props">
          <Row label="Languages">
            <div className="clb-switches">
              <Checkbox checked disabled>English</Checkbox>
              <Checkbox disabled={disabled} checked={spanish} onChange={(e) => mutate((draft) => { draft.languages = e.target.checked ? ['en', 'es'] : ['en']; })}>Spanish (a second box appears beside every piece of text)</Checkbox>
            </div>
          </Row>
          {spanish && (missing.length
            ? <Alert type="warning" showIcon title={`${missing.length} piece${missing.length === 1 ? '' : 's'} of text have no Spanish wording yet`} description={<span className="cl-small">{missing.slice(0, 8).join(', ')}{missing.length > 8 ? `, and ${missing.length - 8} more` : ''}. People who choose Spanish see the English wording for these.</span>} />
            : <Alert type="success" showIcon title="Every piece of text has Spanish wording." />)}
          <Row label="Who may fill it in">
            <Checkbox.Group disabled={disabled} value={settings.whoMayFill ?? ['staff']} onChange={(v) => setSettings({ whoMayFill: (v.length ? v : ['staff']) as Array<'staff' | 'member'> })} options={[{ value: 'staff', label: 'Staff' }, { value: 'member', label: 'The member, through a link sent to them' }]} />
          </Row>
          <Checkbox disabled={disabled} checked={Boolean(settings.requireSignature)} onChange={(e) => setSettings({ requireSignature: e.target.checked || undefined })}>Staff must sign the completed form</Checkbox>
        </div>
      </Card>
      <Card size="small" className="cl-card" title="Where it is offered" extra={canManage && recordDirty ? <Button type="primary" size="small" loading={saving} onClick={() => void saveRecord()}>Save</Button> : undefined}>
        <div className="clb-props">
          <div className="clb-grid2">
            <Row label="Kind of form" htmlFor="clb-set-cat"><Select id="clb-set-cat" disabled={!canManage} value={record.category} options={CATEGORIES} onChange={(category) => setRecord({ ...record, category })} /></Row>
            {record.category === 'note_template' && <Row label="Offer for these kinds of note" help="Leave empty to offer it for every kind of note." htmlFor="clb-set-nt"><Select id="clb-set-nt" disabled={!canManage} mode="multiple" value={record.note_types} onChange={(note_types) => setRecord({ ...record, note_types })} options={(picklist('note_type')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} /></Row>}
          </div>
          <div className="clb-grid2">
            <Row label="Youngest age it is for" htmlFor="clb-set-min"><InputNumber id="clb-set-min" disabled={!canManage} className="clb-points" min={0} max={120} placeholder="Any" value={record.min_age} onChange={(min_age) => setRecord({ ...record, min_age })} /></Row>
            <Row label="Oldest age it is for" htmlFor="clb-set-max"><InputNumber id="clb-set-max" disabled={!canManage} className="clb-points" min={0} max={120} placeholder="Any" value={record.max_age} onChange={(max_age) => setRecord({ ...record, max_age })} /></Row>
          </div>
          <Row label="What it is for (shown in the form list)" htmlFor="clb-set-rd"><Input.TextArea id="clb-set-rd" disabled={!canManage} autoSize={{ minRows: 2, maxRows: 4 }} value={record.description} onChange={(e) => setRecord({ ...record, description: e.target.value })} /></Row>
          <Typography.Text type="secondary" className="cl-small">These apply as soon as they are saved; they are not part of a published version.</Typography.Text>
        </div>
      </Card>
      <Card size="small" className="cl-card" title="Source and licence">
        <div className="clb-props">
          <div className="clb-grid2">
            <Row label="Where the form comes from" htmlFor="clb-set-src"><Input id="clb-set-src" disabled={disabled} value={def.source?.name ?? ''} onChange={(e) => mutate((draft) => { draft.source = e.target.value || draft.source?.edition ? { ...(draft.source ?? { name: '' }), name: e.target.value } : undefined; })} /></Row>
            <Row label="Edition or date" htmlFor="clb-set-ed"><Input id="clb-set-ed" disabled={disabled} value={def.source?.edition ?? ''} onChange={(e) => mutate((draft) => { draft.source = { ...(draft.source ?? { name: '' }), edition: e.target.value || undefined }; })} /></Row>
          </div>
          <div className="clb-grid2">
            <Row label="Licence" htmlFor="clb-set-lic"><Select id="clb-set-lic" disabled={disabled} value={def.license?.status ?? 'agency_owned'} options={LICENSES} onChange={(status) => mutate((draft) => { draft.license = { ...(draft.license ?? {}), status }; })} /></Row>
            <Row label="Who owns it" htmlFor="clb-set-holder"><Input id="clb-set-holder" disabled={disabled} value={def.license?.holder ?? ''} onChange={(e) => mutate((draft) => { draft.license = { ...(draft.license ?? { status: 'agency_owned' }), holder: e.target.value || undefined }; })} /></Row>
          </div>
          <Row label="Credit line printed with the form" htmlFor="clb-set-attr"><Input.TextArea id="clb-set-attr" disabled={disabled} autoSize={{ minRows: 2, maxRows: 5 }} value={def.license?.attribution ?? ''} onChange={(e) => mutate((draft) => { draft.license = { ...(draft.license ?? { status: 'agency_owned' }), attribution: e.target.value || undefined }; })} /></Row>
          <Row label="Licence terms" htmlFor="clb-set-terms"><Input.TextArea id="clb-set-terms" disabled={disabled} autoSize={{ minRows: 2, maxRows: 5 }} value={def.license?.terms ?? ''} onChange={(e) => mutate((draft) => { draft.license = { ...(draft.license ?? { status: 'agency_owned' }), terms: e.target.value || undefined }; })} /></Row>
          <Checkbox disabled={disabled} checked={Boolean(def.license?.confirmBeforeUse)} onChange={(e) => mutate((draft) => { draft.license = { ...(draft.license ?? { status: 'agency_owned' }), confirmBeforeUse: e.target.checked || undefined }; })}>A person must confirm the licence before the form is used with members</Checkbox>
          {form.license_confirmed_at && <Alert type="success" showIcon title={`Licence confirmed ${formatDateTime(form.license_confirmed_at)}${form._labels?.license_confirmed_by ? ` by ${form._labels.license_confirmed_by}` : ''}`} description={form.license_reference} />}
        </div>
      </Card>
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
  if (!total) return <Alert type="info" showIcon title="These two are the same." />;
  const rows = [
    ...diff.added.map((key) => ({ key, change: 'Added', color: 'green', before: '', after: describeField(b.get(key)), what: '' })),
    ...diff.removed.map((key) => ({ key, change: 'Removed', color: 'red', before: describeField(a.get(key)), after: '', what: '' })),
    ...diff.changed.map((c) => ({ key: c.key, change: 'Changed', color: 'gold', before: describeField(a.get(c.key)), after: describeField(b.get(c.key)), what: c.what.map(changeWord).join(', ') })),
  ];
  return (
    <div className="cl-stack-sm">
      <div className="cl-row"><Tag color="green" variant="outlined">{diff.added.length} added</Tag><Tag color="red" variant="outlined">{diff.removed.length} removed</Tag><Tag color="gold" variant="outlined">{diff.changed.length} changed</Tag></div>
      {diff.other.length > 0 && <Alert type="info" showIcon title={`Also changed: ${diff.other.map(changeWord).join(', ')}.`} />}
      {rows.length > 0 && (
        <div className="cl-table">
          <Table size="small" pagination={false} rowKey="key" dataSource={rows} scroll={{ x: 640 }}
            columns={[
              { title: 'Question', dataIndex: 'key', width: 170, render: (key: string, row) => <div><Tag color={row.color} variant="outlined">{row.change}</Tag><div className="clb-mono cl-small">{key}</div>{row.what && <div className="cl-small cl-muted">{row.what}</div>}</div> },
              { title: fromLabel, dataIndex: 'before', render: (value: string) => (value ? <div className="cl-pre clb-diff-old">{value}</div> : <span className="ss-empty">Not there</span>) },
              { title: toLabel, dataIndex: 'after', render: (value: string) => (value ? <div className="cl-pre clb-diff-new">{value}</div> : <span className="ss-empty">Not there</span>) },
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
  const versions = detail.versions;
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
    title: `Copy version ${version.version} into the working copy?`, content: 'The working copy is replaced with that version. Nothing is published until you publish, and you can undo this.', okText: 'Copy it in',
    onOk: async () => { try { onRestore(await fetchVersion(version.id)); message.success(`Version ${version.version} is now the working copy.`); } catch (e) { message.error(errorText(e)); } },
  });
  const options = versions.map((v) => ({ value: v.version, label: `Version ${v.version} (${formatDateTime(v.published_at)})` }));
  return (
    <div className="cl-stack">
      <Card size="small" className="cl-card" title="Where this form stands">
        <Facts columns={4} items={[
          { label: 'Status', value: detail.form.status === 'published' ? 'Published' : detail.form.status === 'retired' ? 'Retired' : 'Draft, never published' },
          { label: 'Version people fill in', value: detail.form.published_version ? `Version ${detail.form.published_version}` : 'None yet' },
          { label: 'Published', value: detail.form.published_at ? formatDateTime(detail.form.published_at) : null },
          { label: 'Working copy last saved', value: formatDateTime(detail.form.updated_at) },
        ]} />
        <Typography.Paragraph type="secondary" className="clb-gap-top">A published version never changes. Forms already filled in keep the version they were answered on. Changes you make here stay in the working copy until you publish again.</Typography.Paragraph>
      </Card>
      <Card size="small" className="cl-card cl-card-flush" title="Published versions">
        {versions.length === 0 ? <Empty className="clb-pad" image={Empty.PRESENTED_IMAGE_SIMPLE} description="This form has not been published yet." /> : (
          <Table<FormVersionRow> size="small" rowKey="id" pagination={false} dataSource={versions} scroll={{ x: 620 }}
            columns={[
              { title: 'Version', dataIndex: 'version', width: 90, render: (v: number) => <span>Version {v} {v === detail.form.published_version && detail.form.status === 'published' ? <Tag color="green" variant="outlined">In use</Tag> : null}</span> },
              { title: 'Published', dataIndex: 'published_at', width: 190, render: (v: string, row) => <div>{formatDateTime(v)}<div className="cl-small cl-muted">{row.published_by ? personName(row.published_by) : ''}</div></div> },
              { title: 'What changed', dataIndex: 'change_note', render: (v: string | null) => v || <span className="ss-empty">No note</span> },
              { title: '', key: 'actions', width: 250, render: (_: unknown, row) => <div className="cl-row"><Button size="small" onClick={() => setViewing(row)}>View</Button><Button size="small" onClick={() => { setFrom(row.version); setTo('draft'); }}>Compare</Button>{!disabled && <Button size="small" onClick={() => restore(row)}>Copy into working copy</Button>}</div> },
            ]}
          />
        )}
      </Card>
      {versions.length > 0 && (
        <Card size="small" className="cl-card" title="Compare">
          <div className="cl-toolbar">
            <Select aria-label="Compare from" className="clb-compare-pick" value={from} onChange={setFrom} options={options} />
            <span>with</span>
            <Select aria-label="Compare with" className="clb-compare-pick" value={to} onChange={setTo} options={[{ value: 'draft', label: 'The working copy' }, ...options]} />
            <Button type="primary" loading={compare.isFetching} disabled={from === undefined || from === to} onClick={() => void runCompare()}>Compare</Button>
          </div>
          {compare.isFetching ? <Skeleton active paragraph={{ rows: 3 }} /> : compare.error ? <Alert type="error" showIcon title={errorText(compare.error)} /> : compare.data && asked
            ? <CompareView before={compare.data.before} after={compare.data.after} diff={compare.data.diff} fromLabel={`Version ${asked.from}`} toLabel={asked.to === 'draft' ? 'Working copy' : `Version ${asked.to}`} />
            : <Typography.Text type="secondary">Choose two versions to see what was added, removed and changed.</Typography.Text>}
        </Card>
      )}
      <Modal title={viewing ? `Version ${viewing.version} as published` : ''} open={Boolean(viewing)} onCancel={() => setViewing(null)} footer={<Button onClick={() => setViewing(null)}>Close</Button>} width={760} destroyOnHidden>
        {view.isLoading ? <Skeleton active /> : view.error ? <Alert type="error" showIcon title={errorText(view.error)} /> : view.data ? <FormRenderer def={view.data} answers={{}} onChange={() => undefined} idPrefix="clbver" staffNotes /> : null}
      </Modal>
    </div>
  );
}
