// Where a doctor or other person types the one-time code a member gave them. Precedent: MyChart Share Everywhere.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Dropdown, Form, Input, Result, Skeleton } from 'antd';
import { useState } from 'react';
import { useParams } from 'react-router';
import { API_URL } from '../config';
import { ApiError } from '../lib/api';
import { LinkStopped } from '../ui/heading';
import { formatDate, formatPhone } from '../lib/format';
import { setPageTitle } from '../lib/title';
import { PublicFrame } from '../modules/calendar/public/PublicFrame';
import '../styles/health-exchange.css';

interface View { agency: string; phone: string | null; closes_at: string; person: { name: string; date_of_birth: string | null; number: string | null }; groups: Array<{ kind: string; label: string; entries: Array<{ name: string; detail: string; date: string | null }> }> }
interface Entry { code: string; dob: string; name: string; organization: string }

async function ask(path: string, init: { json?: unknown; token?: string } = {}): Promise<Response> {
  let r: Response; try { r = await fetch(`${API_URL}/api/public/shared-record/${path}`, { method: init.json ? 'POST' : 'GET', headers: { ...(init.json ? { 'content-type': 'application/json' } : {}), ...(init.token ? { 'x-share-view': init.token } : {}) }, ...(init.json ? { body: JSON.stringify(init.json) } : {}) }); } catch { throw new ApiError(0, 'offline', 'Could not reach the server. Check your connection and try again.'); }
  if (!r.ok) { const b = await r.json().catch(() => null) as { code?: string; message?: string } | null; throw new ApiError(r.status, b?.code ?? 'error', b?.message ?? 'Something went wrong. Please try again.'); } return r;
}
const said = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
/** MM/DD/YYYY as typed, to the form the server takes; null when it is not a day. */
const dayOf = (v: string): string | null => { const m = /^\s*(\d{1,2})[/-](\d{1,2})[/-](\d{4})\s*$/.exec(v); if (!m) return null; const iso = `${m[3]}-${m[1]!.padStart(2, '0')}-${m[2]!.padStart(2, '0')}`; const d = new Date(`${iso}T00:00:00Z`); return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso ? null : iso; };

export function SharedRecordPage() {
  const params = useParams(); const slug = params.slug ?? params.token ?? ''; setPageTitle('Shared health summary'); const [token, setToken] = useState<string | null>(null); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const place = useQuery({ queryKey: ['shared-record', slug], queryFn: async () => (await ask(encodeURIComponent(slug))).json() as Promise<{ agency: { name: string; branding?: { logoUrl?: string | null } | null } | string }>, retry: false });
  const view = useQuery({ queryKey: ['shared-record-view', slug, token], queryFn: async () => (await ask(`${encodeURIComponent(slug)}/view`, { token: token! })).json() as Promise<View>, enabled: Boolean(token), retry: false, gcTime: 0, refetchOnWindowFocus: false });
  if (place.isLoading) return <main className="hx-gate"><div className="hx-gate-card"><Skeleton active /></div></main>;
  if (!place.data) return <main className="hx-gate"><div className="hx-gate-card"><LinkStopped title="This link does not work" why="Ask the person who sent it for a new one." /></div></main>;
  const agency = typeof place.data.agency === 'string' ? { name: place.data.agency } : place.data.agency;
  const open = async (v: Entry) => { setBusy(true); setProblem(null); try { const r = await (await ask(`${encodeURIComponent(slug)}/open`, { json: { code: v.code, date_of_birth: dayOf(v.dob), name: v.name.trim(), organization: v.organization.trim() } })).json() as { token: string }; setToken(r.token); } catch (e) { setProblem(said(e)); } finally { setBusy(false); } };
  const save = async (format: string) => { try { const r = await ask(`${encodeURIComponent(slug)}/file?format=${format}`, { token: token! }); const url = URL.createObjectURL(await r.blob()); const a = document.createElement('a'); a.href = url; a.download = /filename\*=UTF-8''([^;]+)/.exec(r.headers.get('content-disposition') ?? '')?.[1] ?? `health-summary.${format === 'pdf' ? 'pdf' : format === 'fhir' ? 'json' : 'xml'}`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 5000); } catch (e) { setProblem(said(e)); } };
  const d = view.data;
  return (
    <PublicFrame agency={agency} sheet="narrow">
      <div className={`hx-gate-card${d ? ' is-wide' : ''}`}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        {token ? view.isLoading ? <Skeleton active /> : !d ? <Result status="info" title={said(view.error)} /> : <>
          <div className="hx-gate-top"><h1>{d.person.name}</h1><Dropdown trigger={['click']} menu={{ items: [{ key: 'pdf', label: 'PDF' }, { key: 'ccda', label: 'C-CDA' }, { key: 'fhir', label: 'FHIR' }], onClick: ({ key }) => void save(key) }}><Button>Download</Button></Dropdown></div>
          <p>Date of birth {formatDate(d.person.date_of_birth)}{d.person.number ? ` · ${d.person.number}` : ''}</p><p className="hx-quiet">{d.agency}{d.phone ? <>, <a href={`tel:${d.phone.replace(/[^+\d]/g, '')}`}>{formatPhone(d.phone)}</a></> : ''}. This page closes at {new Date(d.closes_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}. Some protected records may not be included.</p>
          {d.groups.map((g) => <section key={g.kind}><h2>{g.label}</h2><ul className="hx-list l-list">{g.entries.map((e, i) => <li key={`${e.name}-${i}`}><strong>{e.name}</strong><span className="hx-quiet l-block">{[e.detail, formatDate(e.date)].filter(Boolean).join(' · ')}</span></li>)}</ul></section>)}
          {!d.groups.length && <p>No entries</p>}
        </> : <>
          <h1>Open a shared health summary</h1>
          <Form<Entry> layout="vertical" size="large" requiredMark={false} onFinish={(v) => void open(v)}>
            <Form.Item name="code" label="Code" rules={[{ required: true, message: 'Code is required.' }]}><Input autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={12} placeholder="XXXX-XXXX" /></Form.Item>
            <Form.Item name="dob" label="Member’s date of birth" rules={[{ required: true, message: 'Date of birth is required.' }, { validator: (_, v: string) => (!v || dayOf(v) ? Promise.resolve() : Promise.reject(new Error('Enter the date as MM/DD/YYYY.'))) }]}><Input inputMode="numeric" autoComplete="off" placeholder="MM/DD/YYYY" /></Form.Item>
            <Form.Item name="name" label="Your name" rules={[{ required: true, whitespace: true, message: 'Your name is required.' }]}><Input autoComplete="name" maxLength={120} /></Form.Item><Form.Item name="organization" label="Your organization" rules={[{ required: true, whitespace: true, message: 'Your organization is required.' }]}><Input autoComplete="organization" maxLength={160} /></Form.Item>
            <Button type="primary" htmlType="submit" block loading={busy}>Open summary</Button>
          </Form><p className="hx-quiet ss-gap-top">The member sees your name and organization.</p></>}
      </div>
    </PublicFrame>
  );
}
