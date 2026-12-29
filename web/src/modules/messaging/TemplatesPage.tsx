// Message templates: saved replies, and the words of messages that go out by themselves. Precedent: the message templates of a business texting console (one list, status of the approval in each row).
import { App, Button, Dropdown, Input, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { useMeta } from '../../lib/meta';
import { usePhone } from '../billing/shared';
import { useOrigin } from '../../platform/origin';
import { useSaveRecord } from '../../lib/records';
import { DataTable } from '../../platform/DataTable';
import { MoreFilters, States } from '../../platform/Views';
import { Icon } from '../../ui/Icon';
import { Head, Nothing, Notice, Page, Status } from '../../ui/Page';
import { errorText, useBootstrap, useRefreshMessaging } from './data';
import { StandardWords, type Automatic } from './StandardWords';
import { TemplateForm, type FormStart } from './TemplateForm';
import { CHANNEL_NAME, standing, type TemplateRow, useTemplateOverview, useTemplates } from './templates';
import { plainWords } from './Words';
import '../../styles/messaging.css';

type Tab = 'all' | 'waiting' | 'sms' | 'email' | 'secure' | 'appointments' | 'todo';

export function TemplatesPage() {
  const origin = useOrigin<TemplateRow>('message_templates', (t) => t.name);
  const { can, option, picklist } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const mayView = can('message_template.view');
  const list = useTemplates(mayView); const overview = useTemplateOverview(mayView); const { data: boot } = useBootstrap(can('conversation.view')); const refresh = useRefreshMessaging(); const save = useSaveRecord('message_template');
  const [q, setQ] = useState(''); const phone = usePhone(); const [from, setFrom] = useState<string>(); const [form, setForm] = useState<FormStart | null>(null); const [standard, setStandard] = useState<Automatic | null>(null); const tab = (params.get('tab') as Tab | null) ?? 'all'; const fields = boot?.mergeFields ?? [];
  const old = params.get('t'); if (old) return <Navigate to={`/messages/templates/${old}`} replace />;
  if (!mayView) return <Page cards parts className="msg-ground"><Nothing title="Your role cannot see message templates" /></Page>;
  if (list.error || overview.error) return <Page cards parts className="msg-ground"><Nothing title="Message templates could not load" action={<Button onClick={() => { void list.refetch(); void overview.refetch(); }}>Try again</Button>}>{errorText(list.error ?? overview.error)}</Nothing></Page>;
  if (!list.data || !overview.data) return <Page cards parts className="msg-ground"><Skeleton active paragraph={{ rows: 10 }} /></Page>;

  const all = list.data; const roots = all.filter((t) => !t.variant_of_id); const versions = (t: TemplateRow) => [t, ...all.filter((v) => v.variant_of_id === t.id)]; const word = q.trim().toLowerCase();
  const waits = (t: TemplateRow) => versions(t).some((v) => v.active !== false && overview.data.last.some((x) => x.template_id === v.id && x.state === 'waiting'));
  const own = roots.filter((t) => !t.used_for); const inTab: Record<Exclude<Tab, 'appointments'>, TemplateRow[]> = { all: own, waiting: roots.filter(waits), sms: own.filter((t) => ['sms', 'any'].includes(t.channel)), email: own.filter((t) => ['email', 'any'].includes(t.channel)), secure: own.filter((t) => ['secure', 'any'].includes(t.channel)), todo: own.filter((t) => t.channel === 'todo') };
  const automatic: Automatic[] = (picklist('template_use')?.options ?? []).flatMap((o) => (o.value === 'text_warning' ? ['sms' as const] : o.value.startsWith('push_') ? ['push' as const] : ['sms' as const, 'email' as const]).map((channel) => ({
    key: `${o.value}:${channel}`, used_for: o.value, label: o.label, channel, own: roots.find((t) => t.used_for === o.value && t.active !== false && (t.channel === channel || (o.value === 'text_warning'))) ?? null, words: overview.data.standard.find((s) => s.used_for === o.value) ?? null,
  })));
  const messages = [...new Set(automatic.map((a) => a.used_for))].map((use) => automatic.filter((a) => a.used_for === use)); const channelOf = (a: Automatic) => (a.used_for === 'text_warning' ? 'Read to the member' : CHANNEL_NAME[a.channel]!);
  const language = (v: string | null) => option('language', v ?? 'english')?.label ?? 'English';
  const openAutomatic = (a: Automatic) => { if (a.own) navigate(`/messages/templates/${a.own.id}`); else if (a.words) setStandard(a); else if (can('message_template.create')) setForm({ values: { name: a.label, channel: a.channel, purpose: 'operational', used_for: a.used_for } }); };
  const setActive = async (t: TemplateRow, active: boolean) => { try { await save.mutateAsync({ id: t.id, values: { active } }); message.success(active ? 'Template in use' : 'Template retired'); await list.refetch(); void refresh(); } catch (e) { message.error(errorText(e)); } };
  const rows = tab === 'appointments' ? [] : inTab[tab].filter((t) => (!phone || !from || !origin[0] || origin[0].onFilter(from, t)) && (!word || versions(t).some((v) => `${v.name} ${v.subject ?? ''} ${v.body} ${v.shortcut ?? ''}`.toLowerCase().includes(word))));
  const status = (t: TemplateRow) => { const s = standing(t, overview.data); return <Status tone={s.tone}>{t.variant_of_id ? `${language(t.language)}: ${s.label.toLowerCase()}` : s.label}</Status>; };
  // One status for all languages: the one that needs the most attention.
  const worst = (t: TemplateRow) => versions(t).find((v) => ['Waiting for approval', 'Returned', 'Not approved'].includes(standing(v, overview.data).label)) ?? t;

  // When every template waits for the same thing, it is said once over the list and not in each row.
  const said = new Set(own.map((t) => { const w = worst(t); const s = standing(w, overview.data).label; return ['In use', 'Approved', 'Not in use'].includes(s) ? '' : w.variant_of_id ? `${language(w.language)}: ${s}` : s; })); const same = own.length > 2 && said.size === 1 && !said.has('') && tab !== 'waiting' ? worst(own[0]!) : null;
  return (
    <Page cards parts className="msg-ground">
      <Head title="Message templates" tab="Message templates" actions={can('message_template.create') && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setForm({ values: { channel: tab === 'todo' ? 'todo' : tab === 'email' ? 'email' : tab === 'secure' ? 'secure' : 'sms', purpose: 'operational' } })}>New template</Button>} />
      <States value={tab} go={(key) => setParams(key === 'all' ? {} : { tab: key }, { replace: true })} options={([['all', 'All', own.length], ['waiting', 'Waiting for approval', inTab.waiting.length], ['sms', 'Texts', inTab.sms.length], ['email', 'Email', inTab.email.length], ['secure', 'Secure messages', inTab.secure.length], ['appointments', 'Automatic messages', messages.length], ['todo', 'Member to-dos', inTab.todo.length]] as Array<[Tab, string, number | null]>).map(([value, label, n]) => ({ value, label, count: n ?? undefined }))} />
      <Notice of={[same && tab !== 'appointments' && { tone: 'warn', title: `${same.variant_of_id ? `${language(same.language)} wording` : 'Wording'} of all ${own.length} templates is ${standing(same, overview.data).label.toLowerCase()}`, why: 'Each one is approved on its own page.' }]} />
      {tab === 'appointments' ? (
        <DataTable<Automatic[]> opens={{ run: (m) => openAutomatic(m.find((a) => !a.own) ?? m[0]!) }} rowKey={(m) => m[0]!.used_for} dataSource={messages} pagination={false} scroll={{ x: 'max-content' }} cards={['Goes by', 'Wording']} columns={[
          { title: 'Message', render: (_, m) => <strong>{m[0]!.label}</strong> },
          { title: 'Goes by', render: (_, m) => <span className={phone ? undefined : 'l-flex l-g12'}>{phone ? m.map(channelOf).join(', ').replace(', E', ' and e') : m.map((a) => (m.length === 1 ? <span key={a.key}>{channelOf(a)}</span> : <button key={a.key} type="button" className="msg-link-button" aria-label={`${a.label}, ${channelOf(a).toLowerCase()}`} onClick={() => openAutomatic(a)}>{channelOf(a)}</button>))}</span> },
          // Only what differs from the wording that comes with SupportSync is said.
          { title: 'Wording', render: (_, m) => { const told = m.filter((a) => a.own || !a.words); return told.length ? told.map((a) => <div key={a.key}>{m.length > 1 && `${channelOf(a)}: `}{a.own ? <>your own wording {standing(worst(a.own), overview.data).label !== 'In use' && status(worst(a.own))}</> : <Status tone="warn">Not written</Status>}</div>) : phone ? null : <span className="l-quiet">Standard</span>; } },
        ]} />
      ) : (
        <section className="pg-sheet">
          <div className="ss-list-toolbar"><Input allowClear prefix={<Icon name="search" />} placeholder="Search templates" aria-label="Search templates" value={q} onChange={(e) => setQ(e.target.value)} className="ss-list-search" />{phone && origin[0] && <MoreFilters active={from ? 1 : 0}><Select allowClear placeholder="Origin" aria-label="Origin" value={from} onChange={setFrom} options={origin[0].filters.map((f) => ({ value: f.value, label: f.text }))} /></MoreFilters>}</div>
          <DataTable<TemplateRow> opens={{ to: (t) => `/messages/templates/${t.id}` }} rowKey="id" dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} cards={['Status', 'Channel', 'Message', 'Languages']} locale={{ emptyText: <Nothing sign={word ? 'search' : tab === 'waiting' ? 'check' : 'inbox'} title={word ? 'No templates found' : tab === 'waiting' ? 'No templates pending approval' : 'No templates'} /> }} columns={[
            { title: 'Name', dataIndex: 'name', render: (name: string, t) => <><strong>{name}</strong>{t.shortcut && <div className="msg-quiet">/{t.shortcut}</div>}</> },
            ...(tab === 'todo' ? [{ title: 'Type', dataIndex: 'todo_kind', render: (v: string | null) => option('todo_kind', v ?? '')?.label ?? 'Not set' }] : ['all', 'waiting'].includes(tab) ? [{ title: 'Channel', dataIndex: 'channel', render: (v: string) => CHANNEL_NAME[v] }] : []),
            { title: 'Message', dataIndex: 'body', render: (v: string) => <span className="msg-cell-body">{plainWords(v, fields)}</span> },
            { title: 'Languages', render: (_, t) => versions(t).map((v) => language(v.language)).join(', ') },
            ...(same ? [] : [{ title: 'Status', render: (_: unknown, t: TemplateRow) => status(worst(t)) }]),
            ...(phone ? [] : origin),
            { title: 'Used', dataIndex: 'use_count', align: 'right', render: (v: number | null) => v ?? 0 },
            ...(can('message_template.edit') ? [{ title: '', key: 'more', width: 48, render: (_: unknown, t: TemplateRow) => <Dropdown trigger={['click']} menu={{ items: [t.active === false ? { key: 'on', label: 'Put in use', onClick: () => void setActive(t, true) } : { key: 'off', label: 'Retire', onClick: () => void setActive(t, false) }] }}><Button type="text" icon={<Icon name="more" />} aria-label={`More actions for ${t.name}`} /></Dropdown> }] : []),
          ]} />
        </section>
      )}
      {standard && <StandardWords of={standard} all={automatic.filter((a) => a.used_for === standard.used_for)} onChannel={(a) => { if (a.own) setStandard(null); openAutomatic(a); }} fields={fields} onClose={() => setStandard(null)} onOwn={can('message_template.create') ? (start) => { setStandard(null); setForm(start); } : undefined} />}
      {form && <TemplateForm start={form} fields={fields} onClose={() => setForm(null)} onSaved={async (id) => { await list.refetch(); void refresh(); navigate(`/messages/templates/${id}`); }} />}
    </Page>
  );
}
