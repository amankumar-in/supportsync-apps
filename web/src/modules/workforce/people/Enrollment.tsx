// Staff › Credentials › Payer enrollment: the contact log on one enrollment and the provider rosters. Follows Medallion, where payer calls stand on the
// enrollment with the next follow-up and a roster is made from the payer's template.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Input, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { download } from '../../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { DateInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Nothing, Notice, Section } from '../../../ui/Page';
import { Choose } from '../../../ui/Choose';
import { FormDialog } from '../../billing/shared';
import { RecordSelect } from '../../calendar/shared';
import { act } from '../../cards/data';
import { Loading, useActions } from './helpers';
import { count, useWorkforceRefresh } from './shared';

// ----- Contact log -----
const METHODS = [['phone', 'Phone'], ['email', 'Email'], ['portal', 'Payer portal'], ['fax', 'Fax'], ['mail', 'Mail'], ['meeting', 'Meeting']].map(([value, label]) => ({ value: value!, label: label! }));
interface Entry { id: string; date: string; method: string; person: string | null; note: string; reference: string | null; follow_up: string | null; by: string; at: string }
interface EntryForm { date: string; method: string; person?: string; reference?: string; note: string; follow_up?: string | null }

export function LogContact({ enrollment, small }: { enrollment: { id: string }; small?: boolean }) {
  const [open, setOpen] = useState(false); const client = useQueryClient(); const refresh = useWorkforceRefresh(); const { can } = useMeta();
  if (!can('credentialing.manage') && !can('workforce.manage')) return null;
  return (
    <>
      <Button size={small ? 'small' : 'middle'} onClick={() => setOpen(true)}>Log contact</Button>
      {open && (
        <FormDialog<EntryForm> title="Log payer contact" ok="Save contact" initial={{ date: agencyToday(), method: 'phone' }} onClose={() => setOpen(false)}
          onSave={async (v) => { await act('log_enrollment_contact', { enrollment_id: enrollment.id, date: v.date, method: v.method, note: v.note, ...(v.person ? { person: v.person } : {}), ...(v.reference ? { reference: v.reference } : {}), follow_up: v.follow_up || null }); refresh(); await client.invalidateQueries(); }}>
          <div className="bl-two">
            <Form.Item name="date" label="Contact date" rules={[{ required: true, message: 'Contact date is required.' }]}><DateInput what="Contact date" max="today" /></Form.Item>
            <Form.Item name="method" label="Method" rules={[{ required: true, message: 'Method is required.' }]}><Select options={METHODS} /></Form.Item>
            <Form.Item name="person" label="Spoke with"><Input maxLength={120} /></Form.Item>
            <Form.Item name="reference" label="Call or ticket number"><Input maxLength={80} /></Form.Item>
          </div>
          <Form.Item name="note" label="Notes" rules={[{ required: true, whitespace: true, message: 'Notes is required.' }]}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
          <Form.Item name="follow_up" label="Next follow-up date"><DateInput what="Next follow-up date" min="today" /></Form.Item>
        </FormDialog>
      )}
    </>
  );
}

export function ContactLog({ enrollment }: { enrollment: RecordRow }) {
  const log = (Array.isArray(enrollment.contact_log) ? (enrollment.contact_log as Entry[]) : []).slice().sort((a, b) => (a.date === b.date ? (a.at < b.at ? 1 : -1) : a.date < b.date ? 1 : -1));
  return (
    <Section title="Contact log" count={log.length || undefined} extra={<LogContact enrollment={enrollment} small />}>
      <DataTable<Entry> opens={null} rowKey="id" size="small" dataSource={log} pagination={false} locale={{ emptyText: 'No contacts' }} cards={['m', 'n', 'f']}
        columns={[
          { title: 'Date', key: 'd', render: (_, e) => <b>{formatDate(e.date)}</b> },
          { title: 'Method', key: 'm', render: (_, e) => METHODS.find((m) => m.value === e.method)?.label ?? e.method },
          { title: 'Spoke with', key: 'p', render: (_, e) => <>{e.person}{e.reference && <span className="wf-sub l-quiet l-block l-small">Reference {e.reference}</span>}</> },
          { title: 'Notes', key: 'n', render: (_, e) => <span className="l-pre">{e.note}</span> },
          { title: 'Next follow-up', key: 'f', render: (_, e) => formatDate(e.follow_up) },
          { title: 'Logged by', key: 'b', render: (_, e) => <>{e.by}<span className="wf-sub l-quiet l-block l-small">{formatDateTime(e.at)}</span></> },
        ]} />
    </Section>
  );
}

// ----- Rosters -----
interface Column { label: string; value: string; text?: string; must?: boolean }
interface Template { id: string; name: string; payer_id: string; payer: string | null; source_title: string; source_url: string | null; source_checked_on: string | null; file_type: string; date_style: string; columns: Column[]; last_made_at: string | null; last_made_by: string | null }
type TemplateForm = Omit<Template, 'id' | 'payer' | 'last_made_at' | 'last_made_by' | 'source_url'> & { source_url?: string };
const START: Column[] = [{ label: 'Last name', value: 'last_name', must: true }, { label: 'First name', value: 'first_name', must: true }, { label: 'NPI', value: 'npi', must: true }];
const required = (label: string) => ({ required: true, whitespace: true, message: `${label} is required.` });

export function Rosters() {
  const { can, option } = useMeta(); const manage = can('credentialing.manage') || can('workforce.manage'); const { modal } = App.useApp(); const actions = useActions(); const [editing, setEditing] = useState<Template | 'new' | null>(null); const [making, setMaking] = useState<Template | null>(null);
  const data = useQuery({ queryKey: ['workforce', 'rosters'], queryFn: () => act<{ templates: Template[] }>('list_roster_templates', {}), enabled: manage });
  if (!manage) return <Nothing title="Your role cannot see this" />;
  const remove = (t: Template) => modal.confirm({ title: `Delete ${t.name}?`, content: 'The layout is removed. Files that were downloaded stay as they are.', okText: 'Delete template', okButtonProps: { danger: true }, onOk: async () => { if (await actions.save(() => act('delete_roster_template', { template_id: t.id }), 'Template deleted')) void data.refetch(); } });
  return (
    <>
      <Loading query={data} rows={3}>
        {(d) => (!d.templates.length
          ? <Nothing sign="file" title="No roster templates" action={<Button type="primary" icon={<Icon name="plus" />} onClick={() => setEditing('new')}>Add template</Button>}>A template is the columns one payer asks for. Download the file with your providers and send it to the payer.</Nothing>
          : <Section title="Templates" count={d.templates.length} extra={<Button type="primary" icon={<Icon name="plus" />} onClick={() => setEditing('new')}>Add template</Button>}>
          <DataTable<Template> opens={{ run: (t) => setMaking(t) }} rowKey="id" size="middle" dataSource={d.templates} pagination={false} cards={['p', 's', 'm']}
            columns={[
              { title: 'Template', key: 'n', render: (_, t) => <><b>{t.name}</b><span className="wf-sub l-quiet l-block l-small">{count(t.columns.length, 'column')} · {option('wf_roster_file', t.file_type)?.label}</span></> },
              { title: 'Payer', key: 'p', render: (_, t) => t.payer },
              { title: 'Payer document', key: 's', render: (_, t) => <>{t.source_url && /^https?:/.test(t.source_url) ? <a href={t.source_url} target="_blank" rel="noreferrer">{t.source_title}</a> : t.source_title}<span className="wf-sub l-quiet l-block l-small">Read {formatDate(t.source_checked_on)}</span></> },
              { title: 'Last downloaded', key: 'm', render: (_, t) => (t.last_made_at ? <>{formatDateTime(t.last_made_at)}<span className="wf-sub l-quiet l-block l-small">{t.last_made_by}</span></> : '') },
              { title: '', key: 'a', align: 'right', render: (_, t) => <MoreActions label={`More for ${t.name}`} items={[{ key: 'edit', label: 'Edit template', onClick: () => setEditing(t) }, { key: 'delete', label: 'Delete template', danger: true, onClick: () => remove(t) }]} /> },
            ]} />
          </Section>
        )}
      </Loading>
      {editing && <TemplateDialog template={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => void data.refetch()} />}
      {making && <RosterDialog template={making} onClose={() => { setMaking(null); void data.refetch(); }} />}
    </>
  );
}

function TemplateDialog({ template, onClose, onSaved }: { template: Template | null; onClose: () => void; onSaved: () => void }) {
  const known = useQuery({ queryKey: ['workforce', 'roster-values'], queryFn: () => act<{ values: Array<{ value: string; label: string }> }>('get_roster_values', {}), staleTime: 600_000 }); const { picklist } = useMeta();
  const choices = (list: string) => (picklist(list)?.options ?? []).map((o) => ({ value: o.value, label: o.label })); const values = known.data?.values ?? [];
  return (
    <FormDialog<TemplateForm> wide title={template ? 'Edit roster template' : 'New roster template'} ok="Save template" onClose={onClose}
      initial={template ? { ...template, source_url: template.source_url ?? '', source_checked_on: template.source_checked_on } : { file_type: 'xlsx', date_style: 'us', source_checked_on: agencyToday(), columns: START }}
      onSave={async (v) => { await act('save_roster_template', { ...(template ? { template_id: template.id } : {}), name: v.name, payer_id: v.payer_id, source_title: v.source_title, source_url: v.source_url?.trim() ?? '', source_checked_on: v.source_checked_on, file_type: v.file_type, date_style: v.date_style, columns: v.columns.map((c) => ({ label: c.label, value: c.value, ...(c.value === 'fixed' ? { text: c.text ?? '' } : {}), ...(c.must ? { must: true } : {}) })) }); onSaved(); }}>
      <div className="bl-two">
        <Form.Item name="name" label="Name" rules={[required('Name')]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="payer_id" label="Payer" rules={[{ required: true, message: 'Payer is required.' }]}><RecordSelect object="payer" /></Form.Item>
        <Form.Item name="source_title" label="Payer document" rules={[required('Payer document')]}><Input maxLength={200} placeholder="Title and edition" /></Form.Item>
        <Form.Item name="source_checked_on" label="Document read on" rules={[{ required: true, message: 'Document read on is required.' }]}><DateInput what="Document read on" max="today" /></Form.Item>
      </div>
      <Form.Item name="source_url" label="Link to the document"><Input type="url" maxLength={500} /></Form.Item>
      <div className="wf-choices">
        <Form.Item name="file_type" label="File type"><Choose options={choices('wf_roster_file')} /></Form.Item>
        <Form.Item name="date_style" label="Dates in the file"><Choose options={choices('wf_roster_dates')} /></Form.Item>
      </div>
      <Form.List name="columns" rules={[{ validator: (_, v: Column[] | undefined) => (v?.length ? Promise.resolve() : Promise.reject(new Error('Add at least one column.'))) }]}>{(fields, { add, remove, move }, { errors }) => (
        <>
          <h3>Columns, in order</h3>
          <ol className="bl-columns">
            {fields.map((f, i) => (
              <li key={f.key}>
                <Form.Item name={[f.name, 'label']} rules={[required('Heading')]}><Input aria-label={`Heading of column ${i + 1}`} placeholder="Heading" maxLength={120} /></Form.Item>
                <Form.Item name={[f.name, 'value']} rules={[{ required: true, message: 'Choose what it holds.' }]}><Select showSearch={{ optionFilterProp: 'label' }} loading={known.isLoading} aria-label={`What column ${i + 1} holds`} placeholder="What it holds" options={values} /></Form.Item>
                <Form.Item noStyle shouldUpdate>{({ getFieldValue, setFieldValue }) => { const must = Boolean(getFieldValue(['columns', f.name, 'must'])); return (
                  <Dropdown trigger={['click']} menu={{ items: [{ key: 'must', label: must ? 'May be empty' : 'Must not be empty', onClick: () => setFieldValue(['columns', f.name, 'must'], !must) }, { key: 'up', label: 'Move up', disabled: i === 0, onClick: () => move(i, i - 1) }, { key: 'down', label: 'Move down', disabled: i === fields.length - 1, onClick: () => move(i, i + 1) }, { key: 'remove', label: 'Remove', danger: true, disabled: fields.length === 1, onClick: () => remove(f.name) }] }}>
                    <Button type="text" icon={<Icon name="more" />} aria-label={`More for column ${i + 1}`} />
                  </Dropdown>
                ); }}</Form.Item>
                <Form.Item noStyle shouldUpdate>{({ getFieldValue }) => (getFieldValue(['columns', f.name, 'value']) === 'fixed' ? <Form.Item name={[f.name, 'text']} rules={[required('Text')]}><Input aria-label={`Text of column ${i + 1}`} placeholder="Always this text" maxLength={200} /></Form.Item> : getFieldValue(['columns', f.name, 'must']) ? <span className="wf-sub l-quiet l-block l-small">Must not be empty</span> : null)}</Form.Item>
              </li>
            ))}
          </ol>
          <Form.ErrorList errors={errors} />
          <Button icon={<Icon name="plus" />} onClick={() => add({ label: '', value: undefined })}>Add column</Button>
        </>
      )}</Form.List>
    </FormDialog>
  );
}

function RosterDialog({ template, onClose }: { template: Template; onClose: () => void }) {
  const [asOf, setAsOf] = useState(agencyToday()); const [scope, setScope] = useState('active'); const input = { template_id: template.id, as_of: asOf, scope };
  const preview = useQuery({ queryKey: ['workforce', 'roster-preview', input], queryFn: () => act<{ headers: string[]; rows: string[][]; missing: Array<{ user_id: string; name: string; columns: string[] }> }>('preview_provider_roster', input), enabled: Boolean(asOf) }); const d = preview.data;
  return (
    <FormDialog wide title={template.name} ok="Download" disabled={!d?.rows.length} onClose={onClose} onSave={async () => { await download('/api/workforce/rosters/file', input); return 'stay'; }}>
      <div className="bl-two">
        <div className="l-flex l-col l-g6"><label htmlFor="roster-day">Roster date</label><DateInput id="roster-day" value={asOf} onChange={(v) => setAsOf(String(v ?? ''))} /></div>
        <div className="l-flex l-col l-g6"><span>Providers</span><Choose view label="Providers" value={scope} onChange={(v) => setScope(String(v))} options={[{ value: 'active', label: 'Active' }, { value: 'active_and_pending', label: 'Active and pending' }]} /></div>
      </div>
      <Loading query={preview} rows={3}>
        {(p) => (
          <div className="wf-stack l-flex l-col l-g16">
            {p.missing.length > 0 && <Notice of={[{ tone: 'warn', title: `${count(p.missing.length, 'provider')} with missing details`, why: <ul className="l-list l-grid l-g4">{p.missing.map((m) => <li key={m.user_id}><Link to={`/workforce/staff/${m.user_id}`}>{m.name}</Link>: {m.columns.join(', ')}</li>)}</ul> }]} />}
            {p.rows.length ? <><p>{count(p.rows.length, 'provider')} in the file</p><ul className="l-list l-grid l-g4">{p.rows.slice(0, 8).map((r, i) => <li key={i}>{r.filter(Boolean).slice(0, 5).join(' · ')}</li>)}{p.rows.length > 8 && <li>and {p.rows.length - 8} more</li>}</ul></> : <Nothing title="No enrolled providers on this date" />}
          </div>
        )}
      </Loading>
    </FormDialog>
  );
}
