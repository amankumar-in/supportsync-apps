// The reference of the API with requests that can be tried. It shows the OpenAPI description the server makes for this agency, so it always has its own record types, fields and choices.
// Precedent: Stripe's API reference (what it does and its fields on the left, the request and the answer on the right) with its shell, and Postman for the live request.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Select, Skeleton } from 'antd';
import { useMemo, useState } from 'react';
import { formatClock } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Fold, Folds, Notice, Nothing, Section, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText } from '../visits/Ask';
import type { Api } from './data';
import { Code } from './parts';

interface Schema { $ref?: string; title?: string; description?: string; type?: string | string[]; format?: string; enum?: unknown[]; const?: unknown; items?: Schema; properties?: Record<string, Schema>; required?: string[]; allOf?: Schema[]; default?: unknown; readOnly?: boolean; maxLength?: number; 'x-labels'?: Record<string, string>; 'x-record-type'?: unknown; 'x-custom'?: boolean }
interface Param { name: string; in: 'path' | 'query' | 'header'; required?: boolean; description?: string; schema?: Schema; example?: unknown }
interface Media { schema?: Schema; example?: unknown }
interface Operation { tags: string[]; operationId: string; summary: string; description?: string; parameters?: Param[]; requestBody?: { content: Record<string, Media> }; responses: Record<string, { $ref?: string; description?: string; content?: Record<string, Media> }> }
interface Doc { info: { title: string; description: string }; servers: Array<{ url: string }>; paths: Record<string, Record<string, Operation>>; webhooks?: Record<string, Record<string, Operation>>; components: { schemas: Record<string, Schema>; responses: Record<string, { description?: string; content?: Record<string, Media> }> } }
type Language = 'curl' | 'javascript' | 'python';
interface Session { secret: string; ends: number }

const at = <T,>(doc: Doc, ref: string): T | undefined => ref.replace('#/', '').split('/').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], doc) as T | undefined;
const solved = (doc: Doc, s: Schema | undefined): Schema => {
  if (!s) return {}; if (s.$ref) return solved(doc, at<Schema>(doc, s.$ref)); if (!s.allOf) return s;
  return [...s.allOf.map((x) => solved(doc, x)), { ...s, allOf: undefined }].reduce<Schema>((a, b) => ({ ...a, ...b, properties: { ...a.properties, ...b.properties } }), {});
};
const TYPE: Record<string, string> = { string: 'text', number: 'number', integer: 'whole number', boolean: 'true or false', object: 'object', array: 'list' };
const typeOf = (s: Schema): string => { const t = (Array.isArray(s.type) ? s.type.find((x) => x !== 'null') : s.type) ?? ''; return s.format === 'date' ? 'date' : s.format === 'date-time' ? 'date and time' : s.format === 'uuid' ? 'ID' : t === 'array' && s.items ? `list of ${s.items.enum ? 'choices' : TYPE[String(Array.isArray(s.items.type) ? s.items.type[0] : s.items.type)] ?? 'objects'}` : s.enum ? 'choice' : TYPE[t] ?? 'any'; };

/** The request in the words of a developer's own language. */
function written(language: Language, method: string, url: string, headers: Record<string, string>, body: string | null): string {
  const h = { Authorization: 'Bearer $SUPPORTSYNC_KEY', ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) }; const M = method.toUpperCase();
  if (language === 'curl') return [`curl${M === 'GET' ? '' : ` -X ${M}`} '${url.replaceAll("'", '%27')}'`, ...Object.entries(h).map(([k, v]) => `  -H "${k}: ${v}"`), ...(body ? [`  -d '${body.replaceAll("'", "'\\''")}'`] : [])].join(' \\\n');
  if (language === 'javascript') return `const response = await fetch('${url}', {\n  method: '${M}',\n  headers: {\n${Object.entries(h).map(([k, v]) => `    '${k}': ${v.includes('$SUPPORTSYNC_KEY') ? '`Bearer ${process.env.SUPPORTSYNC_KEY}`' : `'${v}'`},`).join('\n')}\n  },${body ? `\n  body: JSON.stringify(${body.replaceAll('\n', '\n  ')}),` : ''}\n});\nconst result = await response.json();`;
  return `import json, os, requests\n\nresponse = requests.request(\n    "${M}", "${url}",\n    headers={${Object.entries(h).filter(([k]) => k !== 'Content-Type').map(([k, v]) => `"${k}": ${v.includes('$SUPPORTSYNC_KEY') ? 'f"Bearer {os.environ[\'SUPPORTSYNC_KEY\']}"' : `"${v}"`}`).join(', ')}},${body ? `\n    json=json.loads(r"""${body}"""),` : ''}\n    timeout=30,\n)\nresponse.raise_for_status()\nresult = response.json()`;
}

export function Reference({ api, part, onPart }: { api: Api; part: string | null; onPart: (part: string | null) => void }) {
  const [language, setLanguage] = useState<Language>('curl'); const [session, setSession] = useState<Session | null>(null); const [busy, setBusy] = useState(false); const { message } = App.useApp(); const type = api.record_types.find((t) => t.key === part);
  const q = useQuery({ queryKey: ['api-reference', type?.key ?? null], queryFn: () => act<Doc>('show_api_reference', { record_type: type?.key ?? null }) }); const doc = q.data;
  const general = useMemo(() => { const m = new Map<string, Array<{ path: string; method: string; op: Operation }>>(); for (const [path, all] of Object.entries(doc?.paths ?? {})) for (const [method, op] of Object.entries(all)) { const t = op.tags[0]!; m.set(t, [...(m.get(t) ?? []), { path, method, op }]); } return m; }, [doc]);
  const areas = ['Your key', 'Record types', 'Jobs', 'Events', 'Versions']; const where = type ? type.plural : areas.includes(part ?? '') ? part! : null;
  const download = async () => { setBusy(true); try { const whole = await act<Doc>('show_api_reference', { whole: true }); const link = document.createElement('a'); link.href = URL.createObjectURL(new Blob([JSON.stringify(whole, null, 2)], { type: 'application/json' })); link.download = `supportsync-api-${api.version}.json`; link.click(); URL.revokeObjectURL(link.href); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  /** The key for an hour of trying. It lives only in this tab's memory. */
  const key = async (): Promise<string> => { if (session && session.ends - Date.now() > 60_000) return session.secret; const k = await act<{ secret: string; ends_at: string }>('open_api_explorer', {}); setSession({ secret: k.secret, ends: Date.parse(k.ends_at) }); return k.secret; };
  return (
    <div className="dv-reference">
      <div className="dv-filters">
        <Select aria-label="Part of the reference" className="dv-part" value={part && where ? part : 'start'} onChange={(v) => onPart(v === 'start' ? null : v)} showSearch={{ optionFilterProp: 'label' }} options={[{ label: 'General', options: [{ value: 'start', label: 'Start here' }, ...areas.map((a) => ({ value: a, label: a }))] }, { label: 'Records', options: api.record_types.map((t) => ({ value: t.key, label: t.plural })) }]} />
        <Choose<Language> label="Language of the examples" value={language} onChange={setLanguage} options={[{ value: 'curl', label: 'cURL' }, { value: 'javascript', label: 'JavaScript' }, { value: 'python', label: 'Python' }]} />
        <Button loading={busy} onClick={() => void download()}>Download OpenAPI file</Button>
      </div>
      {q.error ? <Nothing title="The reference could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing> : !doc ? <Skeleton active /> : !where ? <Start api={api} doc={doc} language={language} onPart={onPart} /> : <>
        {type?.why && <Notice of={[{ tone: 'info', title: `${type.plural} can only be read`, why: type.why }]} />}
        <Section key={where} title={where}><Folds>{(general.get(where) ?? []).map((x, i) => <Fold key={`${x.method}${x.path}`} open={i === 0} title={<em className="dv-op"><code className={`dv-method is-${x.method}`}>{x.method.toUpperCase()}</code>{x.op.summary}</em>} summary={<span className="dv-mono l-any">{x.path}</span>}><Endpoint {...x} doc={doc} language={language} live={api.practice && api.can_manage ? key : null} /></Fold>)}</Folds></Section>
        {where === 'Events' && doc.webhooks && <Section title="Receive events with a webhook"><Received doc={doc} op={Object.values(Object.values(doc.webhooks)[0]!)[0]!} /></Section>}
        {type && <Section title="Fields"><Fields doc={doc} of={solved(doc, solved(doc, doc.components.schemas[type.key]).properties?.fields)} required={solved(doc, doc.components.schemas[`${type.key}_fields_to_send`]).required ?? []} /></Section>}
      </>}
    </div>
  );
}

function Start({ api, doc, language, onPart }: { api: Api; doc: Doc; language: Language; onPart: (p: string) => void }) {
  return (
    <div className="dv-read">
      <Section title="Base URL"><Code label="URL" what="URL copied">{api.base}</Code></Section>
      <Section title="First request"><p>Create a key on the Keys tab, store its secret in SUPPORTSYNC_KEY, and check what the key can do.</p><Code label="Request">{written(language, 'get', `${api.base}/me`, {}, null)}</Code></Section>
      <Section title="How it works">{doc.info.description.split('\n\n').map((p) => <p key={p}>{p}</p>)}</Section>
      <Section title="Errors"><DataTable className="pg-rows" rowKey="0" opens={null} pagination={false} cards={['Code']} dataSource={Object.entries(doc.components.responses).map(([status, r]) => [status, (Object.values(r.content ?? {})[0]?.example as { error?: { code?: string } } | undefined)?.error?.code ?? '', r.description ?? ''])} columns={[{ title: 'Status', key: 's', width: 90, render: (_: unknown, r: string[]) => <b>{r[0]}</b> }, { title: 'Code', key: 'c', width: 200, render: (_: unknown, r: string[]) => <span className="dv-mono l-any">{r[1]}</span> }, { title: 'Meaning', key: 'm', render: (_: unknown, r: string[]) => r[2] }]} /></Section>
      <Section title="Record types" count={api.record_types.length}><ul className="dv-types">{api.record_types.map((t) => <li key={t.key}><Button type="link" onClick={() => onPart(t.key)}>{t.plural}</Button></li>)}</ul></Section>
      {api.not_offered.length > 0 && <Folds><Fold title="Not in the API" summary={`${api.not_offered.length} record types`}><ul className="dv-list">{api.not_offered.map((x) => <li key={x.plural}><b>{x.plural}</b>: {x.reason}</li>)}</ul></Fold></Folds>}
    </div>
  );
}

function Fields({ doc, of, required }: { doc: Doc; of: Schema; required: string[] }) {
  const [find, setFind] = useState(''); const words = find.trim().toLowerCase(); const rows = Object.entries(of.properties ?? {}).map(([name, s]) => ({ name, s: solved(doc, s) })).filter((f) => `${f.name} ${f.s.title ?? ''}`.toLowerCase().includes(words));
  return (
    <><Input className="ss-gap-bottom dv-find" allowClear placeholder="Search fields" aria-label="Search fields" value={find} onChange={(e) => setFind(e.target.value)} />
      <DataTable<{ name: string; s: Schema }> className="pg-rows" rowKey="name" opens={null} dataSource={rows} pagination={rows.length > 25 ? { pageSize: 25, showSizeChanger: false } : false} cards={['Type']} locale={{ emptyText: 'No fields match your search' }}
        columns={[{ title: 'Field', key: 'n', width: 300, render: (_, f) => <><span className="dv-mono l-any"><b>{f.name}</b></span>{required.includes(f.name) && <> <Status tone="warn">Required</Status></>}{f.s.readOnly && <> <Status tone="none">Read only</Status></>}{f.s['x-custom'] && <> <Status tone="info">Your field</Status></>}<div className="dv-small l-quiet l-small l-any">{f.s.title}</div></> }, { title: 'Type', key: 't', width: 150, render: (_, f) => typeOf(f.s) }, { title: 'Details', key: 'd', render: (_, f) => <Details s={f.s} /> }]} /></>
  );
}
function Details({ s }: { s: Schema }) {
  const labels = s['x-labels'] ?? s.items?.['x-labels']; const choices = labels ? Object.entries(labels) : []; const [all, setAll] = useState(false); const shown = all ? choices : choices.slice(0, 6);
  return <>{s.description}{typeof s['x-record-type'] === 'string' && <>ID of a record of the type <span className="dv-mono l-any">{s['x-record-type']}</span></>}{choices.length > 0 && <div className="dv-choices">{shown.map(([v, l]) => <span key={v}><code>{v}</code> {l}</span>)}{choices.length > shown.length && <Button type="link" size="small" onClick={() => setAll(true)}>{`${choices.length - shown.length} more`}</Button>}</div>}</>;
}
const Received = ({ doc, op }: { doc: Doc; op: Operation }) => { const m = op.requestBody?.content['application/json']; return <div className="dv-two"><div><p>{op.description}</p><Params list={(op.parameters ?? [])} /></div><Code label="What arrives">{JSON.stringify(m?.example ?? solved(doc, m?.schema), null, 2)}</Code></div>; };
const Params = ({ list }: { list: Param[] }) => (list.length ? <dl className="dv-params l-m0">{list.map((p) => <div key={p.name}><dt><span className="dv-mono l-any">{p.name}</span>{p.required && <> <Status tone="warn">Required</Status></>}<small>{p.in === 'header' ? 'Header' : typeOf(p.schema ?? {})}</small></dt><dd>{p.description}</dd></div>)}</dl> : null);

function Endpoint({ path, method, op, doc, language, live }: { path: string; method: string; op: Operation; doc: Doc; language: Language; live: (() => Promise<string>) | null }) {
  const media = op.requestBody?.content['application/json']; const example = media?.example !== undefined ? JSON.stringify(media.example, null, 2) : null; const [values, setValues] = useState<Record<string, string>>({}); const [body, setBody] = useState(example ?? ''); const [trying, setTrying] = useState(false); const [busy, setBusy] = useState(false); const { message } = App.useApp();
  const [got, setGot] = useState<{ status: number; ms: number; left: string | null; id: string | null; text: string } | null>(null); const params = op.parameters ?? []; const base = doc.servers[0]!.url; const inputs = trying ? values : {};
  const url = base + path.replace(/\{(\w+)\}/g, (_, n: string) => (inputs[n] ? encodeURIComponent(inputs[n]) : `{${n}}`)) + (() => { const s = new URLSearchParams(params.filter((p) => p.in === 'query' && inputs[p.name]).map((p) => [p.name, inputs[p.name]!])).toString(); return s ? `?${s}` : ''; })(); const headers = Object.fromEntries(params.filter((p) => p.in === 'header' && inputs[p.name]).map((p) => [p.name, inputs[p.name]!]));
  const ok = Object.entries(op.responses).find(([s]) => s.startsWith('2'))?.[1]; const answer = Object.values(ok?.content ?? {})[0]?.example; const missing = params.find((p) => p.required && !values[p.name]);
  const send = async () => {
    if (missing) { void message.error(`Fill in ${missing.name}.`); return; } if (media) try { JSON.parse(body); } catch { void message.error('The body is not valid JSON.'); return; }
    setBusy(true);
    try { const secret = await live!(); const from = performance.now(); const r = await fetch(url, { method: method.toUpperCase(), credentials: 'omit', headers: { Authorization: `Bearer ${secret}`, ...headers, ...(media ? { 'Content-Type': 'application/json' } : {}) }, ...(media ? { body } : {}) }); const raw = await r.text(); let text = raw; try { text = JSON.stringify(JSON.parse(raw), null, 2); } catch { /* lines of an extract are shown as they are */ }
      setGot({ status: r.status, ms: Math.round(performance.now() - from), left: r.headers.get('RateLimit-Remaining'), id: r.headers.get('X-Request-Id'), text: text.length > 60_000 ? `${text.slice(0, 60_000)}\n…` : text }); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="dv-two">
      <div>
        {op.description && <p>{op.description}</p>}
        {!trying ? <Params list={params} /> : <div className="dv-form l-grid l-g12">{params.map((p) => { const id = `${op.operationId}-${p.name}`; return <div key={p.name}><label htmlFor={id}><span className="dv-mono l-any">{p.name}</span>{p.required && <small>Required</small>}</label><Input id={id} value={values[p.name] ?? ''} spellCheck={false} onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))} />{p.description && <span className="dv-small l-quiet l-small l-any">{p.description}</span>}</div>; })}
          {media && <div><label htmlFor={`${op.operationId}-body`}>Body</label><Input.TextArea id={`${op.operationId}-body`} className="dv-body" autoSize={{ minRows: 6, maxRows: 20 }} spellCheck={false} value={body} onChange={(e) => setBody(e.target.value)} /></div>}</div>}
        <div className="dv-try">{trying ? <>{live && <Button type="primary" loading={busy} onClick={() => void send()}>Send request</Button>}<Button onClick={() => { setTrying(false); setGot(null); }}>Close</Button></> : <Button onClick={() => setTrying(true)}>{live ? 'Try it' : 'Build a request'}</Button>}{trying && live && method !== 'get' && <span className="dv-small l-quiet l-small l-any">This changes the demo records of your agency</span>}</div>
      </div>
      <div>
        <Code label="Request">{written(language, method, url, headers, media ? (trying ? body : example) : null)}</Code>
        {got ? <><div className="dv-got" role="status"><Status tone={got.status < 400 ? 'good' : got.status < 500 ? 'warn' : 'bad'}>{got.status}</Status><span className="dv-small l-quiet l-small l-any">{got.ms} ms{got.left !== null && `, ${got.left} calls left this minute`}, {formatClock(new Date().toISOString())}</span></div><Code label="Response">{got.text || '(empty)'}</Code></> : answer !== undefined && <Code label="Example response">{JSON.stringify(answer, null, 2)}</Code>}
      </div>
    </div>
  );
}
