// The letterhead a site or a program has of its own, beside a real letter made from what is typed (CUST-162). Off, the place uses the agency's letterhead.
// Precedent: the brands of Docusign (one per group, the account's as the fallback) and the letterheads of Salesforce.
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Skeleton, Switch, Upload } from 'antd';
import { useEffect, useState } from 'react';
import { act } from '../../lib/act';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { LookupInput } from '../../platform/FieldInput';
import '../../styles/setup.css';
import { Choose } from '../../ui/Choose';
import { Columns, Facts, Nothing, Notice, Section, Side } from '../../ui/Page';
import { PdfPages } from '../documents/PdfPages';
import { Ask } from '../programs/Ask';

interface Own { name: string | null; logo_url: string | null; line: string | null; footer: string | null; site_id: string | null }
interface Data { letterhead: Own | null; restricted: boolean; agency_logo: string | null }
const EMPTY: Own = { name: null, logo_url: null, line: null, footer: null, site_id: null };
const said = (e: unknown) => (e instanceof Error ? e.message : 'Could not save.');

export function PlaceLetterhead({ place, id }: { place: 'site' | 'program'; id: string }) {
  const q = useQuery({ queryKey: ['place-letterhead', place, id], queryFn: () => act<Data>('get_place_letterhead', { place, place_id: id }), staleTime: 0, gcTime: 0 });
  if (q.error) return <Nothing title="Could not load the letterhead" action={<Button onClick={() => void q.refetch()}>Try again</Button>} />;
  if (!q.data) return <Skeleton active />;
  if (q.data.restricted) return <Nothing title="Uses the agency’s letterhead">Papers of a restricted program do not name it.</Nothing>;
  return <Editor key={JSON.stringify(q.data.letterhead)} place={place} id={id} data={q.data} reload={() => q.refetch()} />;
}

function Editor({ place, id, data, reload }: { place: 'site' | 'program'; id: string; data: Data; reload: () => Promise<unknown> }) {
  const { message } = App.useApp(); const [form] = Form.useForm<Own>(); const [on, setOn] = useState(data.letterhead !== null); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const first = data.letterhead ?? EMPTY; const values: Own = { ...first, ...(Form.useWatch([], form) ?? {}) }; const logo = values.logo_url;
  const upload = async (file: File) => { setBusy(true); try { const body = new FormData(); body.append('file', file); const done = await api<{ url: string }>('/api/setup/agency/logo', { method: 'POST', body }); form.setFields([{ name: 'logo_url', value: done.url, errors: [] }]); setDirty(true); } catch (e) { form.setFields([{ name: 'logo_url', errors: [said(e)] }]); } finally { setBusy(false); } };
  const save = async (letterhead: Own | null) => {
    setBusy(true); setProblem(null);
    try { await act('save_place_letterhead', { place, place_id: id, letterhead }); setDirty(false); message.success('Letterhead saved'); await reload(); }
    catch (e) { const at = e instanceof ApiError ? e.fields.map((f) => ({ name: f.path.replace(/^letterhead\./, ''), message: f.message })) : []; if (at.length) form.setFields(at.map((f) => ({ name: f.name as keyof Own, errors: [f.message] }))); else setProblem(said(e)); } finally { setBusy(false); }
  };
  const changed = dirty || on !== (data.letterhead !== null);
  return <Form form={form} layout="vertical" initialValues={first} onValuesChange={() => setDirty(true)} onFinish={() => void save(on ? { ...EMPTY, ...form.getFieldsValue() } : null)}>
    <Notice of={[problem && { tone: 'bad', title: problem }]} />
    <Columns side={<Letter place={place} id={id} values={on ? values : null} />}>
      <Section title="Letterhead" extra={changed && <Button type="primary" htmlType="submit" loading={busy}>Save letterhead</Button>}>
        <Form.Item label={`Use a separate letterhead for this ${place}`} extra={on ? 'Blank fields use the agency’s letterhead.' : undefined}><Switch checked={on} onChange={setOn} aria-label={`Use a separate letterhead for this ${place}`} /></Form.Item>
        {on && <>
          <Form.Item name="name" label="Letterhead name"><Input maxLength={120} /></Form.Item>
          <Form.Item name="logo_url" label="Logo"><div className="ap-logo">{logo && <span className="ss-own-logo"><img src={logo} alt="" /></span>}<Upload accept=".png,.jpg,.jpeg,.webp" showUploadList={false} disabled={busy} beforeUpload={(f) => { void upload(f as unknown as File); return false; }}><Button loading={busy}>{logo ? 'Replace logo' : 'Upload logo'}</Button></Upload>{logo && <Button type="text" onClick={() => { form.setFieldValue('logo_url', null); setDirty(true); }}>Remove</Button>}</div></Form.Item>
          {place === 'program' && <Form.Item name="site_id" label="Address of"><LookupInput object="site" placeholder="The agency" /></Form.Item>}
          <Form.Item name="line" label="Line under the name"><Input maxLength={200} placeholder="Address, phone and fax" /></Form.Item>
          <Form.Item name="footer" label="Footer"><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={300} showCount /></Form.Item>
        </>}
      </Section>
    </Columns>
  </Form>;
}

function Letter({ place, id, values }: { place: 'site' | 'program'; id: string; values: Own | null }) {
  const text = JSON.stringify(values); const [still, setStill] = useState(text); useEffect(() => { const t = setTimeout(() => setStill(text), 600); return () => clearTimeout(t); }, [text]);
  const q = useQuery({ queryKey: ['place-letter', place, id, still], enabled: still !== 'null', retry: false, placeholderData: keepPreviousData, queryFn: async () => Uint8Array.from(atob((await act<{ pdf: string }>('preview_place_letterhead', { place, place_id: id, letterhead: JSON.parse(still) })).pdf), (c) => c.charCodeAt(0)).buffer });
  return values && <Side title="Preview"><div className="ap-preview">{q.error ? <p className="ap-note">{said(q.error)}</p> : <PdfPages data={q.data ?? null} pageLabel={() => 'Sample letter'} />}</div></Side>;
}

type Which = 'place' | 'street' | 'mailing';
interface Papers { papers: Array<{ key: string; label: string; address: Which }>; places: Array<{ place: string; id: string; name: string; kind: string }> }
const WHICH: Array<{ value: Which; label: string }> = [{ value: 'place', label: 'Site or program' }, { value: 'street', label: 'Agency’s street address' }, { value: 'mailing', label: 'Agency’s mailing address' }];
/** On the agency profile: which address each kind of document prints. */
export function PaperAddresses() {
  const { can } = useMeta(); const [edit, setEdit] = useState(false); const q = useQuery({ queryKey: ['paper-addresses'], queryFn: () => act<Papers>('get_paper_addresses', {}) });
  if (q.error) return <Section title="Addresses on documents"><Nothing title="Could not load the addresses" action={<Button onClick={() => void q.refetch()}>Try again</Button>} /></Section>;
  const papers = q.data?.papers ?? [];
  return <Section title="Addresses on documents" extra={can('setup.agency') && <Button size="small" aria-label="Edit addresses on documents" disabled={!q.data} onClick={() => setEdit(true)}>Edit</Button>}>
    <Facts items={papers.map((p) => [p.label, WHICH.find((w) => w.value === p.address)!.label])} />
    {(q.data?.places.length ?? 0) > 0 && <p className="ap-note">Separate letterheads: {q.data!.places.map((p) => p.name).join(', ')}</p>}
    {edit && <Ask title="Addresses on documents" ok="Save addresses" done="Addresses saved" initial={Object.fromEntries(papers.map((p) => [p.key, p.address]))} onClose={() => setEdit(false)} run={(v) => act('save_paper_addresses', { addresses: v })}>
      {papers.map((p) => <Form.Item key={p.key} name={p.key} label={p.label}><Choose options={WHICH} label={p.label} /></Form.Item>)}
    </Ask>}
  </Section>;
}
