// Languages: the agency's own labels, help texts and values in the languages its members read, with what still needs a translation first. Precedent: Salesforce Translation Workbench.
import { Narrow } from '../../platform/Views';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Input, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { act } from '../../lib/act';
import { count, formatDate } from '../../lib/format';

import { DataTable } from '../../platform/DataTable';
import { Head, MoreActions, Nothing, Notice, Page } from '../../ui/Page';
import { Choose } from '../../ui/Choose';
import '../../styles/setup.css';

interface Line { item: string; kind: 'name' | 'label' | 'help' | 'value'; place: string; english: string; members: boolean; text: string | null; state: 'missing' | 'changed' | 'done'; was: string | null; by: string | null; at: string | null }
interface Data { unnamed: number; languages: Array<{ value: string; label: string; missing: number }>; choices: Array<{ value: string; label: string }>; language: string | null; lines: Line[] }
const KIND: Record<Line['kind'], string> = { name: 'Name', label: 'Field label', help: 'Help text', value: 'Picklist value' };

export function LanguagesPage() {
  const { message, modal } = App.useApp(); const client = useQueryClient(); const [params, setParams] = useSearchParams(); const chosen = params.get('language') ?? undefined;
  const q = useQuery({ queryKey: ['translations', chosen ?? null], queryFn: () => act<Data>('list_translations', { language: chosen }), gcTime: 0 });
  const [typed, setTyped] = useState<Record<string, string>>({}); const [show, setShow] = useState<'open' | 'all'>('open'); const [find, setFind] = useState(''); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const dirty = Object.keys(typed).length > 0; const data = q.data; const now = data?.languages.find((l) => l.value === data.language);
  const go = (language: string | undefined) => { const open = () => { setTyped({}); setProblem(null); setParams(language ? { language } : {}, { replace: true }); }; if (dirty) modal.confirm({ title: 'Leave without saving?', content: 'The translations you typed are not saved.', okText: 'Leave', onOk: open }); else open(); };
  const run = async (work: () => Promise<unknown>, said: string, then?: () => void) => { setBusy(true); setProblem(null); try { await work(); then?.(); await client.invalidateQueries({ queryKey: ['translations'] }); void message.success(said); } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); } };
  const words = find.trim().toLowerCase(); const lines = (data?.lines ?? []).filter((l) => (show === 'all' || l.state !== 'done' || l.item in typed) && (!words || `${l.english} ${l.place} ${l.text ?? ''}`.toLowerCase().includes(words)));
  const actions = <>
    {now && <MoreActions items={[{ key: 'off', label: `Remove ${now.label}`, onClick: () => modal.confirm({ title: `Remove ${now.label}?`, content: 'Members see these words in English again. The translations stay on file, and return when you add the language again.', okText: 'Remove', okButtonProps: { danger: true }, onOk: () => run(() => act('choose_translation_language', { language: now.value, on: false }), `${now.label} removed`, () => { setTyped({}); setParams({}, { replace: true }); }) }) }]}><Link to="/setup/history?kind=translation"><Button>History</Button></Link></MoreActions>}
    <Button type="primary" disabled={!dirty} loading={busy} onClick={() => void run(() => act('save_translations', { language: data!.language, texts: typed }), 'Translations saved', () => setTyped({}))}>Save translations</Button>
  </>;
  return <Page>
    <Head title="Languages" tab="Languages" actions={actions} />
    <Notice of={[(problem || q.error) && { tone: 'bad', title: problem ?? (q.error as Error).message },
      data?.unnamed ? { tone: 'warn', title: `${count(data.unnamed, 'appointment type')} without a Spanish name: members who read Spanish see English`, action: <Link to="/o/appointment_type">Open appointment types</Link> } : null]} />
    {!data ? !q.error && <Skeleton active /> : <>
      <div className="ss-list-toolbar">
        {data.languages.length > 0 && <Choose view label="Language" value={data.language ?? ''} onChange={go} options={data.languages.map((l) => ({ value: l.value, label: l.missing ? `${l.label} (${l.missing} to translate)` : l.label }))} />}
        {data.choices.length > 0 && <Select aria-label="Add a language" placeholder="Add a language" value={null} popupMatchSelectWidth={false} showSearch={{ optionFilterProp: 'label' }} options={data.choices} onChange={(v: string | null) => { if (v) void run(() => act('choose_translation_language', { language: v, on: true }), 'Language added', () => { setTyped({}); setParams({ language: v }, { replace: true }); }); }} />}
        <span className="ss-toolbar-spacer" />
        {now && <><Narrow label="Show" value={show} onChange={(v) => setShow(v)} options={[{ value: 'open', label: 'Needs translation' }, { value: 'all', label: 'All texts' }]} /><Input.Search allowClear placeholder="Search" aria-label="Search" className="fs-show" value={find} onChange={(e) => setFind(e.target.value)} /></>}
      </div>
      {!now ? <Nothing title="No languages" /> : <DataTable<Line> opens={null} rowKey="item" dataSource={lines} pagination={lines.length > 50 ? { pageSize: 50 } : false} cards={['Translation', 'Type']}
        locale={{ emptyText: words ? 'No matches' : show === 'open' ? 'Everything is translated' : 'No labels or values of your own' }} columns={[
          { title: 'English', key: 'english', render: (_, l) => <><b>{l.english}</b>{l.state === 'changed' && <small className="l-faint l-block l-small">Was “{l.was}” when it was translated</small>}</> },
          { title: 'Translation', key: 'text', width: '40%', render: (_, l) => <Input.TextArea aria-label={`${now.label} for ${l.english}`} autoSize={{ minRows: 1, maxRows: 6 }} maxLength={2000} disabled={busy} value={typed[l.item] ?? l.text ?? ''} onChange={(e) => { const v = e.target.value; setTyped((all) => { const { [l.item]: _was, ...rest } = all; return v === (l.text ?? '') && l.state !== 'changed' ? rest : { ...rest, [l.item]: v }; }); }} /> },
          { title: 'Used in', key: 'place', render: (_, l) => <>{l.place}{l.members && ' '}{l.members && <small className="l-faint l-block l-small">Visible to members</small>}</> },
          { title: 'Type', key: 'kind', render: (_, l) => KIND[l.kind] },
          { title: 'Date translated', key: 'at', render: (_, l) => (l.at ? <>{formatDate(l.at)}<small className="l-faint l-block l-small">{l.by}</small></> : null) },
        ]} />}
    </>}
  </Page>;
}
