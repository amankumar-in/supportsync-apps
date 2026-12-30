// Setup, forms: every form the agency uses, the templates to start from, and the look and rules all forms share. Precedents: Jotform's form list
// and template gallery, REDCap's instrument library.
import { useQueryClient, useQuery } from '@tanstack/react-query';
import { Packets } from '../forms/PacketsPage';
import { usePackets } from '../forms/Assign';
import { PartsFrame } from '../../../platform/PartsFrame';
import { States } from '../../../platform/Views';
import { App, Button, Checkbox, Drawer, Form, Input, Select, Upload, Skeleton } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Status } from '../../../ui/Page';
import { FilterFold } from '../../../platform/Views';
import { useSize } from '../../../ui/size';
import { cPost, errorText, languagesOf, useClinical, useRefreshClinical, type FormDetail, type FormRow } from '../api';
import type { FormDefinition } from '../forms-eval';
import { Loadable } from '../shared';
import { toKey } from './defs';
import { act, ACCENT_OPTIONS, useBlocks } from './Extras';
import { LicenseModal, LoadWordingModal, NewFormModal } from './FormDialogs';
import '../../../styles/clinical.css';

interface Template { id: string; name: string; standard: boolean; form?: FormRow; content?: FormDefinition }


export function FormLibraryPage() {
  const navigate = useNavigate();
  const { message, modal } = App.useApp();
  const { can, option } = useMeta(); const phone = useSize() === 'phone';
  const refresh = useRefreshClinical();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'forms'; const [newPacket, setNewPacket] = useState(false);
  const [category, setCategory] = useState<string>();
  const [q, setQ] = useState('');
  const [newOpen, setNewOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [copyFrom, setCopyFrom] = useState<FormRow | null>(null);
  const [license, setLicense] = useState<FormRow | null>(null);
  const [wording, setWording] = useState<FormRow | null>(null);
  const query = useClinical<{ forms: FormRow[]; total: number }>(['forms', 'library'], '/forms');
  const blocks = useBlocks();
  const all = useMemo(() => query.data?.forms ?? [], [query.data]);
  // A form that was refused for its license leads here, to the one step that is missing.
  const asked = params.get('license'); const askedFor = asked && can('forms.publish') ? all.find((f) => f.id === asked && f.license_confirm_needed && !f.license_confirmed_at) ?? null : null;
  const closeLicense = () => { setLicense(null); if (asked) setParams((p) => { p.delete('license'); return p; }, { replace: true }); };
  const categoryLabel = (v: string) => option('form_category', v)?.label ?? v;
  const found = (name: string) => !q.trim() || name.toLowerCase().includes(q.trim().toLowerCase());
  const rows = all.filter((f) => (tab === 'retired' ? f.status === 'retired' : tab === 'drafts' ? f.status === 'draft' : f.status !== 'retired') && (!category || f.category === category) && found(`${f.name} ${f.key}`));
  const templates: Template[] = [
    ...all.filter((f) => f.standard && f.license_status !== 'permission_needed').map((f) => ({ id: f.id, name: f.name, standard: true, form: f })),
    ...(blocks.data?.blocks ?? []).filter((b) => b.kind === 'form').map((b) => ({ id: b.id, name: b.name, standard: false, content: b.content as FormDefinition })),
  ].filter((t) => found(t.name));
  const open = (detail: FormDetail) => navigate(`/setup/forms/${detail.form.id}`);
  const fail = (e: unknown) => void message.error(errorText(e));
  const retire = (f: FormRow, retireIt: boolean) => modal.confirm({
    title: retireIt ? `Retire ${f.name}?` : `Reactivate ${f.name}?`, content: retireIt ? 'Staff can no longer start this form. Completed forms are not changed.' : undefined,
    okText: retireIt ? 'Retire' : 'Reactivate', okButtonProps: { danger: retireIt },
    onOk: async () => { try { await cPost(`/forms/${f.id}/retire`, { retire: retireIt }); refresh(); } catch (e) { fail(e); } },
  });
  const seed = async () => { try { const r = await cPost<{ created: string[] }>('/forms/seed-standard'); void message.success(r.created.length ? `${r.created.length} standard ${r.created.length === 1 ? 'form' : 'forms'} added` : 'Standard forms already added'); refresh(); } catch (e) { fail(e); } };
  const startFrom = async (t: Template) => {
    if (t.form) { setImporting(false); setCopyFrom(t.form); setNewOpen(true); return; }
    try {
      const key = `${toKey(t.name, 'form').slice(0, 48)}_${Date.now().toString(36)}`;
      open(await cPost<FormDetail>('/forms', { key, name: t.name, definition: { ...t.content!, key } }));
    } catch (e) { fail(e); }
  };
  const build = can('forms.build');
  // What every row would say is said once, above the list, and not on each row.
  const blocked = (f: FormRow) => (f.wording_pending ? 'Wording not loaded' : f.license_confirm_needed && !f.license_confirmed_at ? 'License not confirmed' : null);
  // Under the name stands what the name does not say already.
  const meta = (f: FormRow, mixed: boolean) => [mixed && categoryLabel(f.category), languagesOf(f) !== 'English' && languagesOf(f)].filter(Boolean).join(' · ');
  const allWait = rows.length > 1 && rows.every((f) => blocked(f)); const mixed = new Set(rows.map((f) => f.category)).size > 1;
  const view = tab === 'templates' || tab === 'packets' ? tab : 'forms';
  const state = tab === 'drafts' || tab === 'retired' ? tab : 'forms';
  // With nothing in the list, the way to the first one stands in its middle and not in the head as well.
  const packets = usePackets(); const noPackets = view === 'packets' && packets.data?.packets.length === 0;
  return (
    <PartsFrame title="Forms" by="tab" bare className="pg-rows"
      views={[{ key: 'forms', label: 'Forms' }, { key: 'templates', label: 'Templates' }, { key: 'packets', label: 'Packets', may: 'form_packet.view' }]}
      actions={<>
        {view !== 'packets' && <MoreActions items={[
          ...(build ? [{ key: 'import', label: 'Import form file', onClick: () => { setCopyFrom(null); setImporting(true); setNewOpen(true); } }, { key: 'seed', label: 'Add standard forms', onClick: () => void seed() }] : []),
          ...(can('setup.customize') ? [{ key: 'settings', label: 'Form settings', onClick: () => setSettingsOpen(true) }] : []),
        ]} />}
        {build && (view === 'packets' ? !noPackets && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setNewPacket(true)}>New packet</Button> : <Button type="primary" icon={<Icon name="plus" />} onClick={() => { setCopyFrom(null); setImporting(false); setNewOpen(true); }}>New form</Button>)}
      </>}>
      {view === 'forms' && <States value={state} options={[{ value: 'forms', label: 'All', count: all.filter((f) => f.status !== 'retired').length }, { value: 'drafts', label: 'Drafts', count: all.filter((f) => f.status === 'draft').length }, { value: 'retired', label: 'Retired', count: all.filter((f) => f.status === 'retired').length }]} />}
      <section className="pg-sheet">
      {view === 'packets' ? <Packets adding={newPacket} onAdded={() => setNewPacket(false)} onNew={build ? () => setNewPacket(true) : undefined} /> : <>
      <div className="ss-list-toolbar">
        <Input className="ss-list-search" allowClear prefix={<Icon name="search" />} placeholder={view === 'templates' ? 'Search templates' : 'Search forms'} aria-label={view === 'templates' ? 'Search templates' : 'Search forms'} onChange={(e) => setQ(e.target.value)} />
        {view === 'forms' && <FilterFold active={category ? 1 : 0}><Select virtual={false} allowClear aria-label="Category" placeholder="Category" popupMatchSelectWidth={false} value={category} onChange={setCategory} options={[...new Set(all.map((f) => f.category))].map((v) => ({ value: v, label: categoryLabel(v) }))} /></FilterFold>}
      </div>
      <Loadable query={query}>
        {() => (view === 'templates' ? (
          <DataTable<Template> opens={build ? { run: (t) => void startFrom(t) } : null} rowKey="id" dataSource={templates} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: 'No templates' }} cards={templates.some((t) => !t.standard) ? ['Category', 'From'] : ['Category']}
            columns={[
              { title: 'Template', key: 'name', render: (_, t) => <b>{t.name}</b> },
              { title: 'Category', key: 'category', render: (_, t) => (t.form ? categoryLabel(t.form.category) : 'Form') },
              // Said only when the agency has templates of its own: otherwise every row says Standard.
              ...(templates.some((t) => !t.standard) ? [{ title: 'From', key: 'from', render: (_: unknown, t: Template) => (t.standard ? 'Standard' : 'Your agency') }] : []),
              { title: '', key: 'act', align: 'right', render: (_, t) => (!t.standard && build ? <MoreActions items={[{ key: 'remove', label: 'Remove template', danger: true, onClick: () => modal.confirm({ title: `Remove ${t.name}?`, content: 'Forms made from it are not changed.', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => act('remove_form_block', { id: t.id }).then(() => blocks.refetch()).catch(fail) }) }]} /> : null) },
            ]} />
        ) : (
          <DataTable<FormRow> className="clb-forms" showHeader={!phone} opens={{ to: (f) => `/setup/forms/${f.id}` }} rowKey="id" dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: q || category ? 'No forms match' : state === 'drafts' ? 'No drafts' : state === 'retired' ? 'No retired forms' : 'No forms' }}
            columns={[
              { title: 'Form', key: 'name', render: (_, f) => <><b>{f.name}</b>{phone && blocked(f) ? <div className="l-warn l-small">{blocked(f)}</div> : <div className="l-quiet l-small">{meta(f, mixed)}</div>}</> },
              { title: '', key: 'act', align: 'right', render: (_, f) => <div className="clb-form-end">
                {!phone && allWait && (f.wording_pending && build ? <span className="pg-line-do"><Button onClick={(e) => { e.stopPropagation(); setWording(f); }}>Load wording</Button></span> : f.license_confirm_needed && can('forms.publish') ? <span className="pg-line-do"><Button onClick={(e) => { e.stopPropagation(); setLicense(f); }}>Confirm license</Button></span> : <Status tone="warn">{blocked(f)}</Status>)}
                {!phone && !allWait && (blocked(f) ? <Status tone="warn">{blocked(f)}</Status> : <span className="l-quiet l-small">{f.status === 'published' ? `Version ${f.published_version}` : f.status === 'retired' ? 'Retired' : 'Draft'}</span>)}
                <MoreActions items={[
                ...(f.status !== 'draft' && can('form_response.view') ? [{ key: 'responses', label: 'Responses', onClick: () => navigate(`/forms?tab=responses&form=${f.id}`) }] : []),
                ...(build && f.license_status !== 'not_recorded' ? [{ key: 'copy', label: 'Clone', onClick: () => { setImporting(false); setCopyFrom(f); setNewOpen(true); } }] : []),
                ...(can('forms.publish') && f.license_confirm_needed && !f.license_confirmed_at ? [{ key: 'license', label: 'Confirm license', onClick: () => setLicense(f) }] : []),
                ...(build && f.wording_pending ? [{ key: 'wording', label: 'Load wording', onClick: () => setWording(f) }] : []),
                ...(can('forms.publish') && f.published_version ? [{ key: 'retire', label: f.status === 'retired' ? 'Reactivate' : 'Retire', danger: f.status !== 'retired', onClick: () => retire(f, f.status !== 'retired') }] : []),
              ]} />
              </div> },
            ]} />
        ))}
      </Loadable>
      </>}
      </section>
      <NewFormModal open={newOpen} importing={importing} copyFrom={copyFrom} onClose={() => setNewOpen(false)} onCreated={(d) => { setNewOpen(false); refresh(); open(d); }} />
      <LicenseModal form={license ?? askedFor} onClose={closeLicense} onDone={() => { closeLicense(); refresh(); }} />
      <LoadWordingModal form={wording} onClose={() => setWording(null)} onDone={() => { setWording(null); refresh(); }} />
      <SettingsDrawer open={settingsOpen} onClose={() => setSettingsOpen(false)} />
    </PartsFrame>
  );
}

interface Settings { theme: { accent: string; background: string; logo?: string | null }; requireApproval: boolean; sendOnBooking: boolean; chartPlaces: Record<string, string> }
const PLACES = [{ value: 'assessments', label: 'Assessments' }, { value: 'consents', label: 'Consents' }, { value: 'health', label: 'Health record' }, { value: 'documents', label: 'Documents' }];

/** What every form of the agency shares. */
function SettingsDrawer({ open, onClose }: { open: boolean; onClose: () => void }) {
  const q = useQuery({ queryKey: ['clinical', 'form-settings'], queryFn: () => api<Settings>('/api/forms/settings'), enabled: open });
  return (
    <>{open && (q.data ? <SettingsForm initial={q.data} onClose={onClose} /> : <Drawer title="Form settings" open onClose={onClose} size={640} className="ss-form-drawer"><Skeleton active /></Drawer>)}</>
  );
}
function SettingsForm({ initial, onClose }: { initial: Settings; onClose: () => void }) {
  const { message } = App.useApp();
  const { picklist } = useMeta();
  const client = useQueryClient();
  const [value, setValue] = useState(initial);
  const [busy, setBusy] = useState(false);
  const theme = (patch: Partial<Settings['theme']>) => setValue((v) => ({ ...v, theme: { ...v.theme, ...patch } }));
  const logo = (file: File) => {
    if (!/^image\/(png|jpeg)$/.test(file.type) || file.size > 200_000) { void message.error('Logo: use a PNG or JPG picture under 200 KB.'); return; }
    const reader = new FileReader(); reader.onload = () => theme({ logo: String(reader.result) }); reader.readAsDataURL(file);
  };
  const save = async () => {
    setBusy(true);
    try { await act('save_form_settings', value); message.success('Form settings saved'); void client.invalidateQueries({ queryKey: ['clinical', 'form-settings'] }); onClose(); }
    catch (e) { message.error(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Drawer title="Form settings" open onClose={onClose} size={640} destroyOnHidden className="ss-form-drawer"
      footer={<div className="cl-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save settings</Button></div>}>
    <Form layout="vertical" component="div" requiredMark={false}>
      <h3 className="clb-subhead is-first">Appearance</h3>
      <Form.Item label="Accent color"><Select aria-label="Accent color" value={value.theme.accent} options={ACCENT_OPTIONS} onChange={(accent: string) => theme({ accent })} showSearch={searchBox(ACCENT_OPTIONS.length)} /></Form.Item>
      <Form.Item label="Background"><Choose label="Background" value={value.theme.background} onChange={(background) => theme({ background })} options={[{ value: 'plain', label: 'Plain' }, { value: 'tint', label: 'Tinted' }]} /></Form.Item>
      <Form.Item label="Logo on forms and PDFs">
        <div className="clb-picture">
          {value.theme.logo && <img src={value.theme.logo} alt="Agency logo" />}
          <Upload showUploadList={false} accept="image/png,image/jpeg" beforeUpload={(f) => { logo(f); return false; }}><Button className="clb-first">Choose logo</Button></Upload>
          {value.theme.logo && <Button type="text" onClick={() => theme({ logo: null })}>Remove logo</Button>}
        </div>
      </Form.Item>
      <h3 className="clb-subhead">Publishing and booking</h3>
      <div className="clb-switches">
        <Checkbox checked={value.requireApproval} onChange={(e) => setValue({ ...value, requireApproval: e.target.checked })}>Require a second person’s approval to publish forms</Checkbox>
        <Checkbox checked={value.sendOnBooking} onChange={(e) => setValue({ ...value, sendOnBooking: e.target.checked })}>Booking asks the member for items the appointment type requires</Checkbox>
      </div>
      <h3 className="clb-subhead">Where completed forms appear in the member’s record</h3>
      <div className="clb-grid2">{(picklist('form_category')?.options ?? []).filter((o) => o.value !== 'note_template').map((o) => (
        <Form.Item key={o.value} label={o.label}><Select aria-label={o.label} value={value.chartPlaces[o.value] ?? 'assessments'} onChange={(place: string) => setValue({ ...value, chartPlaces: { ...value.chartPlaces, [o.value]: place } })} options={PLACES} /></Form.Item>
      ))}</div>
    </Form>
    </Drawer>
  );
}
