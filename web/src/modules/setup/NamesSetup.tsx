// Names: what this agency calls the four nouns that stand on every page, with sample screens beside them before they are saved. Other record types keep their names in the Object manager.
// Precedent: Salesforce Setup, "Rename tabs and labels".
// @standard-words: the samples start from the standard words, so the build leaves this file as it is.
import { useQuery } from '@tanstack/react-query';
import { App, AutoComplete, Button, Form, Skeleton } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { act } from '../../lib/act';
import { ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { withOwnWords, type Noun, type NounKey, type OwnWords } from '../../lib/nouns';
import { DataTable } from '../../platform/DataTable';
import '../../styles/setup.css';
import { Columns, Head, MoreActions, Notice, Page, Section, Side } from '../../ui/Page';

interface Row { key: NounKey; standard: Noun; now: Noun }
interface Data { names: Row[]; others: Array<{ key: string; standard: string; now: string }> }
type Values = Record<NounKey, Noun>;
const OFFERED: Record<NounKey, Array<[string, string]>> = {
  member: [['Client', 'Clients'], ['Patient', 'Patients'], ['Participant', 'Participants'], ['Resident', 'Residents'], ['Person served', 'People served']],
  care_manager: [['Case manager', 'Case managers'], ['Navigator', 'Navigators'], ['Care coordinator', 'Care coordinators'], ['Advocate', 'Advocates']],
  episode: [['Case', 'Cases'], ['Enrollment', 'Enrollments'], ['Service period', 'Service periods']],
  site: [['Location', 'Locations'], ['Office', 'Offices'], ['Clinic', 'Clinics'], ['Center', 'Centers']],
};
const up = (t: string) => t.charAt(0).toUpperCase() + t.slice(1);

export function NamesSetup() {
  const q = useQuery({ queryKey: ['agency-names'], queryFn: () => act<Data>('get_names', {}), gcTime: 0 });
  if (q.error) return <Page cards parts><Head title="Names" tab="Names" /><Notice of={[{ tone: 'bad', title: (q.error as Error).message }]} /></Page>;
  if (!q.data) return <Page cards parts><Head title="Names" tab="Names" /><Skeleton active /></Page>;
  return <Names data={q.data} />;
}

function Names({ data }: { data: Data }) {
  const { modal } = App.useApp(); const { refresh } = useMeta(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const now = Object.fromEntries(data.names.map((n) => [n.key, n.now])) as Values; const values = { ...now, ...(Form.useWatch([], form) as Values | undefined) }; const dirty = data.names.some((n) => values[n.key]?.one !== n.now.one || values[n.key]?.many !== n.now.many);
  const own = data.names.some((n) => n.now.one !== n.standard.one || n.now.many !== n.standard.many);
  const save = async (names: Values) => {
    setBusy(true); setProblem(null);
    // Every page is written with these words, so the app opens again with the new ones.
    try { await act('save_names', { names, seen: Object.fromEntries(data.names.map((n) => [n.key, n.now.one])) }); await refresh(); window.location.reload(); }
    catch (e) { const at = e instanceof ApiError ? e.fields.filter((f) => f.path.startsWith('names.')) : []; if (at.length) form.setFields(at.map((f) => ({ name: f.path.split('.').slice(1) as never, errors: [f.message] }))); else setProblem(e instanceof Error ? e.message : 'Could not save.'); setBusy(false); }
  };
  return <Page cards parts className="ap">
    <Head title="Names" tab="Names" actions={<><MoreActions items={[]}><Link to="/setup/history?q=name"><Button>History</Button></Link></MoreActions>{own && !dirty && <Button onClick={() => modal.confirm({ title: 'Reset to the standard names?', okText: 'Reset names', onOk: () => save(Object.fromEntries(data.names.map((n) => [n.key, n.standard])) as Values) })}>Reset to standard</Button>}{dirty && <Button onClick={() => { form.resetFields(); setProblem(null); }}>Discard changes</Button>}{dirty && <Button type="primary" loading={busy} onClick={() => form.submit()}>Save names</Button>}</>} />
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    <Columns side={<Samples names={data.names} values={values} />}>
      <Form form={form} layout="vertical" initialValues={now} onFinish={(v) => void save(v)} scrollToFirstError={{ block: 'center' }}>
        {data.names.map((n) => <Section key={n.key} title={n.standard.one}><div className="fs-two is-short">
          {(['one', 'many'] as const).map((f) => <Form.Item key={f} name={[n.key, f]} label={f === 'one' ? 'Singular' : 'Plural'} normalize={(v: string) => v?.trimStart()} rules={[{ required: true, whitespace: true, message: `${f === 'one' ? 'Singular' : 'Plural'} name is required.` }]}>
            <AutoComplete maxLength={40} options={f === 'one' ? [[n.standard.one, n.standard.many] as [string, string], ...OFFERED[n.key]].map(([one, many]) => ({ value: one, many })) : []} onSelect={(_, o) => { if ('many' in o) form.setFieldValue([n.key, 'many'], (o as { many: string }).many); }}
              // A singular typed by hand brings its plural along until the plural was typed itself.
              onChange={f === 'one' ? (v: string) => { const one = v.trim(); if (one && !form.isFieldTouched([n.key, 'many'])) form.setFieldValue([n.key, 'many'], [[n.standard.one, n.standard.many], ...OFFERED[n.key]].find(([x]) => x!.toLowerCase() === one.toLowerCase())?.[1] ?? `${one}s`); } : undefined} />
          </Form.Item>)}
        </div></Section>)}
      </Form>
      <Section title="Other record types" extra={<Link to="/setup/objects">Object manager</Link>}>
        <DataTable<Data['others'][number]> className="pg-rows" opens={{ to: (o) => `/setup/objects/${o.key}?tab=names` }} rowKey="key" size="small" pagination={false} dataSource={data.others} locale={{ emptyText: 'No renamed record types' }} columns={[{ title: 'Name', key: 'now', render: (_, o) => <b>{o.now}</b> }, { title: 'Standard name', key: 'standard', render: (_, o) => o.standard }]} />
      </Section>
    </Columns>
  </Page>;
}

/** Real texts of the app with the words as typed now. */
function Samples({ names, values }: { names: Row[]; values: Values }) {
  const words: OwnWords = { nouns: Object.fromEntries(names.filter((n) => values[n.key]?.one?.trim() && values[n.key]?.many?.trim()).map((n) => [n.key, { one: up(values[n.key].one.trim()), many: up(values[n.key].many.trim()) }])) }; const t = (text: string) => withOwnWords(words, text);
  return <Side title="Preview"><div className="nm-samples">
    <div><small>Menu</small><nav aria-label="Sample menu"><span className="is-on">{t('Members')}</span><span>{t('Episodes')}</span><span>Authorizations</span><span>Referrals</span></nav></div>
    <div><small>Page</small><p className="nm-title"><b>{t('Members')}</b><Button type="primary" size="small" tabIndex={-1}>{t('New member')}</Button></p><p className="nm-cells"><span>{t('Member')}</span><span>{t('Care manager')}</span><span>{t('Site')}</span></p></div>
    <div><small>Task</small><p>{t('Assign a care manager to this episode')}</p></div>
    <div><small>Error</small><p>{t('Choose a member first.')}</p></div>
    <div><small>Copy of a record</small><p>{t('Member number')}: <b>ZZTEST-1001</b></p></div>
  </div></Side>;
}
