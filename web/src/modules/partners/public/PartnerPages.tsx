// The pages of a receiving organization, without a staff account: one referral behind a secure link, and the partner page with the referrals of the organization. A code by email opens both.
// Precedents: Unite Us (receiver without an account), DocuSign (one task on the page, the answer at its foot). Nothing about a member stands here before the code.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Result, Select, Skeleton, Tabs } from 'antd';
import { useState, type ReactNode } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { formatDate, formatPhone } from '../../../lib/format';
import { DayInput } from '../../../console/DayInput';
import { DataTable } from '../../../platform/DataTable';
import { Choose } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Facts, Nothing, Notice, Section, Status } from '../../../ui/Page';
import { PublicFrame } from '../../calendar/public/PublicFrame';
import { FormDialog, FormError, placeError, required } from '../../billing/shared';
import { searchBox } from '../../../ui/Choose';
import '../../../styles/partners.css';
import '../../../styles/billing.css';

interface Agency { name: string; phone: string | null; branding: { logoUrl: string | null; logoNamed: boolean } }
type State = 'new' | 'accepted' | 'declined' | 'returned' | 'closed';
interface Referral {
  id: string; number: string; sent_on: string; state: State; can: Array<'accept' | 'decline' | 'forward' | 'outcome'>; outcome: string | null; shown: boolean; service?: string | null; service_detail?: string | null; priority?: string | null; reason?: string; screening?: string | null; sent_with?: string | null;
  person?: { name: string; date_of_birth: string | null; phone: string | null; language: string | null }; call_agency?: boolean; notice?: string | null; answers?: Array<{ status: string | null; on: string; by: string; note: string | null }>;
}
interface Home { agency: Agency; me: { name: string; organization: string }; received: Array<{ id: string; number: string; sent_on: string; state: State; service: string | null; person: string | null }>; sent: Sent[]; takes: boolean }
type SentState = 'received' | 'in_review' | 'accepted' | 'declined' | 'closed';
interface Sent { id: string; number: string | null; person: string | null; sent_on: string; by: string; state: SentState; call: boolean }
const SENT: Record<SentState, { tone: 'info' | 'good' | 'warn' | 'none'; words: string }> = { received: { tone: 'info', words: 'Received' }, in_review: { tone: 'info', words: 'In review' }, accepted: { tone: 'good', words: 'Accepted' }, declined: { tone: 'warn', words: 'Declined' }, closed: { tone: 'none', words: 'Closed' } };
const STATE: Record<State, { tone: 'info' | 'good' | 'warn' | 'none'; words: string }> = { new: { tone: 'info', words: 'New' }, accepted: { tone: 'good', words: 'Accepted' }, declined: { tone: 'warn', words: 'Declined' }, returned: { tone: 'warn', words: 'Sent back' }, closed: { tone: 'none', words: 'Closed' } };
const said = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Try again.');
// Kept for this browser tab only, so that a reload does not ask for a code again.
const kept = (key: string) => { try { return sessionStorage.getItem(`partner:${key}`); } catch { return null; } };
const keep = (key: string, token: string | null) => { try { if (token) sessionStorage.setItem(`partner:${key}`, token); else sessionStorage.removeItem(`partner:${key}`); } catch { /* A private window asks again. */ } };
const ask = <T,>(path: string, session: string | null, json?: unknown) => api<T>(`/api/public/partner/${path}`, { ...(json === undefined ? {} : { json }), ...(session ? { headers: { 'x-partner-session': session } } : {}) });

const Frame = ({ agency, tools, children }: { agency?: Agency; tools?: ReactNode; children: ReactNode }) => <PublicFrame agency={agency ?? { name: '' }} tools={tools}>{children}</PublicFrame>;
const Gone = ({ e }: { e: unknown }) => <Result status="warning" title={e instanceof ApiError && e.status === 404 ? 'This link does not work anymore' : 'The page could not load'} subTitle={e instanceof ApiError && e.status === 404 ? 'Ask the agency for a new one.' : said(e)} />;

/** Two steps: where the code goes, then the code. `who` asks for the name behind a shared address. */
function CodeForm({ title, address, who, send, open }: { title: string; address?: string; who?: boolean; send: (email?: string) => Promise<{ sent_to: string }>; open: (v: { code: string; name: string; email: string }) => Promise<void> }) {
  const [form] = Form.useForm<{ code: string; name: string; email: string }>(); const [sent, setSent] = useState<string | null>(null); const [busy, setBusy] = useState<'send' | 'open' | null>(null); const [problem, setProblem] = useState<string | null>(null); const [again, setAgain] = useState(false);
  const run = async (what: 'send' | 'open', work: () => Promise<void>) => { setBusy(what); setProblem(null); try { await work(); } catch (e) { setProblem(said(e)); } finally { setBusy(null); } };
  const mail = (repeat = false) => run('send', async () => { const r = await send(form.getFieldValue('email')); setSent(r.sent_to); setAgain(repeat); form.resetFields(['code']); });
  const finish = () => (sent ? run('open', () => open(form.getFieldsValue(true) as { code: string; name: string; email: string })) : mail());
  return (
    <div className="calb-checkin calb-intro pn-gate">
      <h1>{title}</h1><p>{sent ? address ? <>We sent a code to <strong>{sent}</strong>.</> : <>If <strong>{sent}</strong> is registered, a code is on its way.</> : address ? <>We will email a code to <strong>{address}</strong>.</> : 'We will email you a code.'}</p>
      <Notice of={[problem ? { tone: 'bad', title: problem } : again && { tone: 'info', title: 'A new code is on its way' }]} />
      <Form form={form} layout="vertical" size="large" requiredMark={false} onFinish={() => void finish()} className="pn-form">
        {!address && !sent && <Form.Item name="email" label="Email" rules={[required('Email'), { type: 'email', message: 'Enter an email address.' }]}><Input type="email" autoComplete="email" maxLength={254} /></Form.Item>}
        {sent && <Form.Item name="code" label="Verification code" rules={[required('Verification code')]}><Input inputMode="numeric" autoComplete="one-time-code" maxLength={7} autoFocus /></Form.Item>}
        {sent && who && <Form.Item name="name" label="Your full name" rules={[required('Your full name')]}><Input autoComplete="name" maxLength={120} /></Form.Item>}
        <Button type="primary" htmlType="submit" block loading={busy === (sent ? 'open' : 'send')}>{sent ? address ? 'View referral' : 'Sign in' : 'Send code'}</Button>
        {sent && <Button type="link" block loading={busy === 'send'} onClick={() => void mail(true)}>Send a new code</Button>}
        {sent && !address && <Button type="link" block onClick={() => { setSent(null); setProblem(null); setAgain(false); }}>Use another email</Button>}
      </Form>
    </div>
  );
}

type Ask = 'accept' | 'decline' | 'forward' | 'outcome';
function Answer({ kind, onClose, onSave }: { kind: Ask; onClose: () => void; onSave: (v: Record<string, unknown>) => Promise<void> }) {
  const say = <Form.Item name="reason" label="Reason" rules={[required('Reason')]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={500} /></Form.Item>; const save = async (v: Record<string, unknown>) => onSave({ kind, ...v });
  if (kind === 'accept') return <FormDialog<Record<string, unknown>> title="Accept referral" ok="Accept referral" onClose={onClose} onSave={save}><Form.Item name="note" label="Comments for the agency"><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={1000} /></Form.Item></FormDialog>;
  if (kind === 'decline') return <FormDialog<Record<string, unknown>> title="Decline referral" ok="Decline referral" onClose={onClose} onSave={save}>{say}</FormDialog>;
  if (kind === 'forward') return <FormDialog<Record<string, unknown>> title="Suggest another organization" ok="Send to agency" about="The referral goes back to the agency. Nothing is sent to the other organization." onClose={onClose} onSave={save}><Form.Item name="organization" label="Organization" rules={[required('Organization')]}><Input maxLength={200} /></Form.Item><Form.Item name="phone" label="Phone"><Input type="tel" maxLength={40} /></Form.Item>{say}</FormDialog>;
  return <FormDialog<Record<string, unknown>> title="Record outcome" ok="Record outcome" about="This closes the referral." onClose={onClose} onSave={save}>
    <Form.Item name="outcome" label="Outcome" rules={[required('Outcome')]}><Choose options={[{ value: 'connected', label: 'Service received' }, { value: 'declined_by_member', label: 'Person declined' }, { value: 'unable_to_reach', label: 'Couldn’t contact' }, { value: 'no_longer_needed', label: 'No longer needed' }]} /></Form.Item>
    <Form.Item name="on" label="Date" rules={[required('Date')]}><DayInput /></Form.Item><Form.Item name="note" label="Comments"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} maxLength={1000} /></Form.Item></FormDialog>;
}

function ReferralView({ session, id, onOver, back }: { session: string; id: string; onOver: () => void; back?: () => void }) {
  const client = useQueryClient(); const { message } = App.useApp(); const [asking, setAsking] = useState<Ask | null>(null);
  const q = useQuery({ queryKey: ['partner', 'referral', id, session], queryFn: () => ask<{ agency: Agency; referral: Referral }>(`referrals/${id}`, session), retry: false, refetchOnWindowFocus: false, staleTime: Infinity, gcTime: 0 });
  if (q.isPending) return <Skeleton active />; if (!q.data) return q.error instanceof ApiError && q.error.status === 401 ? <Over onOver={onOver} /> : <Gone e={q.error} />;
  const { referral: r, agency } = q.data; const s = STATE[r.state]; const call = agency.phone ? `Call ${agency.name} at ${formatPhone(agency.phone)}.` : `Call ${agency.name}.`; const has = (k: Ask) => r.can.includes(k);
  const save = async (v: Record<string, unknown>) => { await ask(`referrals/${id}/answer`, session, v); message.success('Sent to the agency'); await client.invalidateQueries({ queryKey: ['partner'] }); };
  return (
    <article className="pn-referral">
      {back && <Button type="text" icon={<Icon name="back" />} className="pn-back" onClick={back}>All referrals</Button>}
      <header><div><h1>{r.shown ? r.person!.name : `Referral ${r.number}`}</h1><p>{[r.shown && r.service, r.shown && `Referral ${r.number}`, `sent ${formatDate(r.sent_on)}`].filter(Boolean).join(', ')}</p></div><Status tone={s.tone}>{s.words}</Status></header>
      {r.shown && r.can.length > 0 && <div className="pn-answers">{has('forward') && <Button onClick={() => setAsking('forward')}>Suggest another organization</Button>}{has('decline') && <Button onClick={() => setAsking('decline')}>Decline</Button>}{has('accept') && <Button type="primary" onClick={() => setAsking('accept')}>Accept</Button>}{has('outcome') && <Button type="primary" onClick={() => setAsking('outcome')}>Record outcome</Button>}</div>}
      <Notice of={[r.state === 'closed' ? { tone: 'info', title: r.outcome ? `This referral is closed: ${r.outcome.toLowerCase()}` : 'This referral is closed' } : !r.shown ? { tone: 'warn', title: 'This referral cannot be shown right now', why: call } : r.state === 'returned' ? { tone: 'info', title: 'You sent this referral back to the agency' } : r.state === 'declined' && { tone: 'info', title: 'You declined this referral' }]} />
      {r.shown && <>
        <Section title="Person"><Facts items={[['Name', r.person!.name], r.person!.date_of_birth && ['Date of birth', formatDate(r.person!.date_of_birth)], ['Phone', r.person!.phone ? <a key="p" href={`tel:${r.person!.phone}`}>{formatPhone(r.person!.phone)}</a> : `Ask ${agency.name}`], r.person!.language && ['Language', r.person!.language]]} /></Section>
        <Section title="Request"><Facts items={[['Service', [r.service, r.service_detail].filter(Boolean).join(', ')], r.priority && ['Priority', r.priority], ['Reason', <span key="r" className="l-any l-pre">{r.reason}</span>], r.screening && ['Screening result', <span key="s" className="l-any l-pre">{r.screening}</span>], r.sent_with && ['Shared information', <span key="w" className="l-any l-pre">{r.sent_with}</span>], agency.phone && ['Questions', <a key="q" href={`tel:${agency.phone}`}>{`${agency.name}, ${formatPhone(agency.phone)}`}</a>]]} /></Section>
        {(r.answers?.length ?? 0) > 0 && <Section title="Your answers"><ul className="pn-lines l-list">{r.answers!.map((a, i) => <li key={i}><div><b>{a.status}</b>{a.note && <p className="l-any l-pre">{a.note}</p>}<small>{a.by}</small></div><span>{formatDate(a.on)}</span></li>)}</ul></Section>}
        {r.notice && <Section title="Notice about these records"><p className="l-any l-pre l-quiet l-m0">{r.notice}</p></Section>}
      </>}
      {asking && <Answer kind={asking} onClose={() => setAsking(null)} onSave={save} />}
    </article>
  );
}
const Over = ({ onOver }: { onOver: () => void }) => <Result status="info" title="You were signed out" extra={<Button type="primary" onClick={onOver}>Get a new code</Button>} />;

export function ReferralLinkPage() { const { token = '' } = useParams(); return <LinkPage key={token} token={token} />; }
function LinkPage({ token }: { token: string }) {
  const key = `link:${token}`; const [at, setAt] = useState<{ session: string; id: string } | null>(() => { const [session, id] = (kept(key) ?? '').split(' '); return session && id ? { session, id } : null; });
  const q = useQuery({ queryKey: ['partner', 'link', token], queryFn: () => ask<{ agency: Agency; sent_to: string }>(`link/${encodeURIComponent(token)}`, null), retry: false, refetchOnWindowFocus: false });
  const over = () => { keep(key, null); setAt(null); };
  return <Frame agency={q.data?.agency}>{q.isPending ? <Skeleton active /> : !q.data ? <Gone e={q.error} /> : at ? <ReferralView session={at.session} id={at.id} onOver={over} />
    : <CodeForm title="View referral" address={q.data.sent_to} who send={() => ask(`link/${encodeURIComponent(token)}/code`, null, {})} open={async (v) => { const r = await ask<{ token: string; referral_id: string }>(`link/${encodeURIComponent(token)}/open`, null, { code: v.code, name: v.name.trim() }); keep(key, `${r.token} ${r.referral_id}`); setAt({ session: r.token, id: r.referral_id }); }} />}</Frame>;
}

export function PartnerSitePage() { const { slug = '' } = useParams(); return <SitePage key={slug} slug={slug} />; }
function SitePage({ slug }: { slug: string }) {
  const key = `site:${slug}`; const client = useQueryClient(); const [session, setSession] = useState(() => kept(key)); const [params] = useSearchParams(); const navigate = useNavigate(); const id = params.get('referral');
  const place = useQuery({ queryKey: ['partner', 'site', slug], queryFn: () => ask<{ agency: Agency }>(`site/${encodeURIComponent(slug)}`, null), retry: false, refetchOnWindowFocus: false }); const over = () => { keep(key, null); setSession(null); client.removeQueries({ queryKey: ['partner', 'home'] }); void navigate(`/partner/${slug}`); };
  const leave = () => { const s = session; over(); void ask('leave', s, {}).catch(() => undefined); };
  return <Frame agency={place.data?.agency} tools={session ? <Button type="text" onClick={leave}>Sign out</Button> : undefined}>{place.isPending ? <Skeleton active /> : !place.data ? <Result status="warning" title="Page not found" /> : !session
    ? <CodeForm title="Partner sign-in" send={(email) => ask(`site/${encodeURIComponent(slug)}/code`, null, { email })} open={async (v) => { const r = await ask<{ token: string }>(`site/${encodeURIComponent(slug)}/open`, null, { email: v.email, code: v.code }); keep(key, r.token); setSession(r.token); }} />
    : params.has('new') ? <NewReferral session={session} agency={place.data.agency} onOver={over} back={(sent) => void navigate(`/partner/${slug}${sent ? '?tab=sent' : ''}`)} /> : id ? <ReferralView session={session} id={id} onOver={over} back={() => void navigate(`/partner/${slug}`)} /> : <PartnerHome session={session} onOver={over} onOpen={(x) => void navigate(`/partner/${slug}?referral=${x}`)} onNew={() => void navigate(`/partner/${slug}?new=1`)} />}</Frame>;
}
function PartnerHome({ session, onOver, onOpen, onNew }: { session: string; onOver: () => void; onOpen: (id: string) => void; onNew: () => void }) {
  const [params, setParams] = useSearchParams(); const picked = params.get('tab'); const setTab = (k: string) => setParams({ tab: k }, { replace: true }); const q = useQuery({ queryKey: ['partner', 'home', session], queryFn: () => ask<Home>('home', session), retry: false, refetchOnWindowFocus: false });
  if (q.isPending) return <Skeleton active />; if (!q.data) return q.error instanceof ApiError && q.error.status === 401 ? <Over onOver={onOver} /> : <Gone e={q.error} />;
  const { sent, takes } = q.data; const parts = { open: q.data.received.filter((r) => r.state === 'new'), accepted: q.data.received.filter((r) => r.state === 'accepted'), done: q.data.received.filter((r) => !['new', 'accepted'].includes(r.state)) }; const outgoing = takes || sent.length > 0;
  const known = [...Object.keys(parts), ...(outgoing ? ['sent'] : [])]; const tab = picked && known.includes(picked) ? picked : parts.open.length > 0 ? 'open' : parts.accepted.length > 0 ? 'accepted' : outgoing ? 'sent' : 'open'; const rows = parts[tab as keyof typeof parts] ?? [];
  return (
    <div className="pn-home"><header><div><h1>{q.data.me.organization}</h1><p>{q.data.me.name}</p></div>{takes && <Button type="primary" onClick={onNew}>New referral</Button>}</header>
      <Tabs activeKey={tab} onChange={setTab} items={[{ key: 'open', label: `New (${parts.open.length})` }, { key: 'accepted', label: `Accepted (${parts.accepted.length})` }, { key: 'done', label: `Closed (${parts.done.length})` }, ...(outgoing ? [{ key: 'sent', label: `Sent (${sent.length})` }] : [])]} />
      {tab === 'sent' ? sent.length === 0 ? <Nothing title="No referrals sent" /> : <DataTable<Sent> rowKey="id" pagination={false} dataSource={sent} opens={null} cards={['d', 't']} columns={[{ title: 'Person', key: 'p', render: (_, r) => <b>{r.person ?? `Referral ${r.number ?? ''}`}</b> }, { title: 'Referral', key: 'n', render: (_, r) => r.number }, { title: 'Sent', key: 'd', render: (_, r) => formatDate(r.sent_on) }, { title: 'Sent by', key: 'b', render: (_, r) => r.by }, { title: 'Status', key: 't', render: (_, r) => <><Status tone={SENT[r.state].tone}>{SENT[r.state].words}</Status>{r.call && <span className="l-quiet l-block l-small l-any">Call {q.data.agency.name} for updates</span>}</> }]} />
        : rows.length === 0 ? <Nothing title="No referrals" /> : <DataTable rowKey="id" pagination={false} dataSource={rows} opens={{ run: (r) => onOpen(r.id) }} cards={['s', 'd']} columns={[{ title: 'Person', key: 'p', render: (_, r) => <b>{r.person ?? `Referral ${r.number}`}</b> }, { title: 'Service', key: 's', render: (_, r) => r.service ?? 'Not shown' }, { title: 'Referral', key: 'n', render: (_, r) => r.number }, { title: 'Sent', key: 'd', render: (_, r) => formatDate(r.sent_on) }, { title: 'Status', key: 't', render: (_, r) => <Status tone={STATE[r.state].tone}>{STATE[r.state].words}</Status> }]} />}
    </div>
  );
}

interface NewForm { person_first_name: string; person_last_name: string; person_dob: string; person_cin?: string; person_phone?: string; person_language?: string; member_aware: string; program_id: string; reason: string; referrer_phone: string; consent: boolean }
/** One page, the questions of the referral inbox. Precedent: a county "no wrong door" referral form: who needs help, what for, who asks. */
function NewReferral({ session, agency, onOver, back }: { session: string; agency: Agency; onOver: () => void; back: (sent: boolean) => void }) {
  const client = useQueryClient(); const { message, modal } = App.useApp(); const [form] = Form.useForm<NewForm>(); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['partner', 'new', session], queryFn: () => ask<{ programs: Array<{ id: string; name: string }>; languages: Array<{ value: string; label: string }>; consent: string }>('new', session), retry: false, refetchOnWindowFocus: false });
  if (q.isPending) return <Skeleton active />; if (!q.data) return q.error instanceof ApiError && q.error.status === 401 ? <Over onOver={onOver} /> : <Gone e={q.error} />;
  const leave = () => { if (form.isFieldsTouched()) modal.confirm({ title: 'Discard this referral?', okText: 'Discard', cancelText: 'Keep editing', onOk: () => back(false) }); else back(false); }; const { programs, languages, consent } = q.data;
  const send = async (v: NewForm) => {
    setBusy(true); setError(null);
    try { const r = await ask<{ reference: string | null }>('referrals', session, v); await client.invalidateQueries({ queryKey: ['partner', 'home'] }); message.success(r.reference ? `Referral ${r.reference} sent` : 'Referral sent'); back(true); }
    catch (e) { if (e instanceof ApiError && e.status === 401) onOver(); else setError(placeError(form as never, e)); } finally { setBusy(false); }
  };
  return (
    <div className="pn-home pn-new">
      <Button type="text" icon={<Icon name="back" />} className="pn-back" onClick={leave}>All referrals</Button>
      <header><div><h1>New referral</h1><p>To {agency.name}</p></div></header>
      <Form<NewForm> form={form} layout="vertical" initialValues={{ program_id: programs.length === 1 ? programs[0]!.id : undefined }} onFinish={(v) => void send(v)} scrollToFirstError>
        <Section title="Person">
          <div className="bl-form-row"><Form.Item name="person_first_name" label="First name" rules={[required('First name')]}><Input maxLength={100} autoComplete="off" /></Form.Item><Form.Item name="person_last_name" label="Last name" rules={[required('Last name')]}><Input maxLength={100} autoComplete="off" /></Form.Item></div>
          <div className="bl-form-row"><Form.Item name="person_dob" label="Date of birth" rules={[required('Date of birth')]}><DayInput /></Form.Item><Form.Item name="person_cin" label="Medi-Cal ID (CIN)"><Input maxLength={20} autoComplete="off" /></Form.Item></div>
          <div className="bl-form-row"><Form.Item name="person_phone" label="Phone"><Input type="tel" maxLength={40} autoComplete="off" /></Form.Item><Form.Item name="person_language" label="Preferred language"><Select allowClear placeholder="Select" showSearch={searchBox(languages.length)} options={languages} /></Form.Item></div>
          <Form.Item name="member_aware" label="Does the person know about this referral?" rules={[{ required: true, message: 'This answer is required.' }]}><Choose options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'unsure', label: 'Not sure' }]} /></Form.Item>
        </Section>
        <Section title="Request">
          <Form.Item name="program_id" label="Program" rules={[required('Program')]}><Select placeholder="Select" showSearch={searchBox(programs.length)} options={programs.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
          <Form.Item name="reason" label="Reason for referral" rules={[required('Reason for referral')]}><Input.TextArea autoSize={{ minRows: 4, maxRows: 12 }} maxLength={4000} /></Form.Item>
          <Form.Item name="referrer_phone" label="Your phone" rules={[required('Your phone')]}><Input type="tel" autoComplete="tel" maxLength={40} /></Form.Item>
        </Section>
        <Form.Item name="consent" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Confirm that you have permission to share.'))) }]}><Checkbox>{consent}</Checkbox></Form.Item>
        <FormError>{error}</FormError>
        <div className="pn-send l-flex l-g8 l-end"><Button onClick={leave}>Cancel</Button><Button type="primary" htmlType="submit" loading={busy}>Send referral</Button></div>
      </Form>
    </div>
  );
}
