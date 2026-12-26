// The page a signer opens from their private link (or is handed on a staff device). No account.
// Everything the signer does here is their own action: nothing is typed, drawn or ticked for them.
import { handedBack } from '../../../lib/handed';
import { tappable } from '../../../lib/tel';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, Checkbox, ConfigProvider, Grid, Input, type InputRef, Modal, Radio, Result, Segmented, Spin, Tabs, Typography } from 'antd';
import { BrandLogo } from '../../../shell/Brand';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { API_URL } from '../../../config';
import { buildTheme } from '../../../theme';
import { useDark } from '../../../lib/appearance';
import { FormText } from '../../../platform/FormText';
import { ReadAloud } from '../../../platform/ReadAloud';
import '@fontsource/dancing-script/latin-400.css'; import '@fontsource/dancing-script/latin-ext-400.css'; import '@fontsource/caveat/latin-400.css'; import '@fontsource/caveat/latin-ext-400.css'; import '@fontsource/great-vibes/latin-400.css'; import '@fontsource/great-vibes/latin-ext-400.css';
import { printBytes, saveBytes } from '../api';
import { api } from '../../../lib/api';
import { formatPhone } from '../../../lib/format';
import { Icon } from '../../../ui/Icon';
import { Notice } from '../../../ui/Page';
import { Choose } from '../../../ui/Choose';
import { PdfPages, type PageInfo } from '../PdfPages';
import { imageFileToPng, SignaturePad } from './SignaturePad';
import { Miss } from './Miss';
import { STRINGS, type Lang, type Strings } from './strings';
import '../../../styles/documents.css';
import '../../../styles/documents-sign.css';
import { hearSpanish, useSpanish } from '../../../lib/spanish';

interface SignField {
  id: string; type: 'signature' | 'initials' | 'date' | 'name' | 'email' | 'company' | 'title' | 'text' | 'number' | 'checkbox' | 'radio' | 'dropdown' | 'attachment' | 'formula' | 'approval' | 'note' | 'drawing' | 'payment'; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string | null; choice: string | null;
  name: string | null; value: string | null; read_only: boolean; options: string[] | null; tooltip: string | null; show_when: { field: string; value: string } | null; max_length: number | null; note: string | null; /** What a payment box asks for, in dollars. */ amount?: number | null;
}
export interface Words { body: string; closing: string | null; questions: Array<{ text: string; answers: string[]; /** Printed, and not asked of this signer. */ read_only?: boolean }> }
/** What someone who signed before marked or wrote: read, never pressed. */
interface Marked { type: SignField['type']; page: number; x: number; y: number; w: number; h: number; value: string; /** What they drew. */ image?: string | null; label: string | null; choice: string | null; by: string }
/** Someone who has signed already. `first` marks one line per person, where a person has several boxes. */
interface Signed { by: string; on: string; how: 'signed' | 'approved' | 'verbal' | 'paper'; first: boolean; page: number; x: number; y: number; w: number; h: number }
const signedWords = (s: Signed, t: Strings) => t.signedByOn[s.how](s.by, new Intl.DateTimeFormat(t.lang === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${s.on}T12:00:00Z`)));
interface PublicState {
  agency: { name: string; phone: string | null; color: string | null; logo: string | null; logo_named?: boolean; /** Free language help, in the agency's own words. */ language_help?: string | null };
  /** What earlier signers marked or wrote. */ marked?: Marked[]; signed_before?: Signed[]; /** A helper is told whom they sign for. */ signing_for?: string | null; /** The type size the form was made at, in points. */ font_size?: number | null;
  signer: { name: string; kind: string; language: string };
  in_person: boolean;
  /** The agency's own words for its signers. */ own_words?: Record<Lang, { welcome: string; thanks: string }>;
  role?: 'signer' | 'in_person' | 'approver' | 'copy' | 'viewer' | 'witness'; questions?: Array<{ id: string; question: string; answer: string | null; answered_name: string | null }>;
  wants?: Array<{ key: string; label: string; required: boolean }>; attached?: Array<{ key: string; name: string }>; meaning_required?: boolean; saved_signature?: string | null; may_pass_on?: boolean; others_values?: Array<{ name: string; value: string }>;
  step: 'problem' | 'done' | 'identity' | 'consent' | 'explain' | 'sign';
  problem?: string; message?: string | null;
  completed?: boolean; title?: string; can_download?: boolean; /** Signed on paper: the scan can be opened. */ scan?: boolean; /** The link lasts as long as the video visit. */ visit?: boolean;
  identity?: { method: string; /** The outside service that checks. */ by?: string | null; sent_to: string | null; attempts_left: number };
  explanation?: { summary: string | null; what_it_means: string | null } | null;
  fields?: SignField[]; /** The words of the page, when this signer is the only one. */ words?: Words | null; other_signers?: Array<{ name: string; status: string }>;
  /** The agency's own approved agreement text, by language. Null shows the six points. */ terms?: { en: Terms | null; es: Terms | null } | null;
  /** The agreement holds for every document until it is taken back (members), not only for this request. */ lasting?: 'member' | 'staff' | null; sample_opened?: boolean;
  document_language?: 'english' | 'spanish' | null; reading?: string | null; wants_paper?: boolean; packet?: { position: number; of: number } | null;
}
interface Terms { title: string; body: string }
interface Adopted { method: 'draw' | 'type' | 'upload' | 'tap' | 'saved'; image: string | null; typed: string | null; style: number; secret?: string }

class PublicError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) { super(message); }
}

/** A link that was stopped after the page was opened: what is on the screen is taken away, not only the next step. */
function refusal(status: number, body: { code?: string; message?: string } | null): PublicError {
  if (body?.code === 'signing_call') window.setTimeout(() => window.location.reload(), 0);
  return new PublicError(status, body?.code ?? 'error', body?.message ?? '');
}

async function call<T>(token: string, path: string, lang: Lang, json?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/public/sign/${encodeURIComponent(token)}${path}`, json === undefined ? { headers: { 'x-language': lang } } : { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-language': lang }, body: JSON.stringify(json) });
  } catch { throw new PublicError(0, 'offline', ''); }
  hearSpanish(response); const body = await response.json().catch(() => null);
  if (!response.ok) throw refusal(response.status, body);
  return body as T;
}
async function bytes(token: string, path: string, lang: Lang): Promise<ArrayBuffer> {
  let response: Response;
  try { response = await fetch(`${API_URL}/api/public/sign/${encodeURIComponent(token)}${path}`, { headers: { 'x-language': lang } }); } catch { throw new PublicError(0, 'offline', ''); }
  if (!response.ok) throw refusal(response.status, await response.json().catch(() => null));
  return response.arrayBuffer();
}
const documentLanguage = (state: PublicState, t: Strings): Lang => (state.document_language ? (state.document_language === 'spanish' ? 'es' : 'en') : t.lang);
const say = (error: unknown, t: Strings) => (error instanceof PublicError && error.message ? error.message : t.offline);

function Frame({ agency, lang, setLang, t, wide, at, inside, greeting, children }: { agency?: PublicState['agency']; lang: Lang; setLang: (l: Lang) => void; t: Strings; wide?: boolean; /** The step on the screen. */ at?: string; /** Shown on a staff screen, which has its own head. */ inside?: boolean; /** The agency's own words above the first step. */ greeting?: string; children: ReactNode }) {
  // At each new step a screen reader and the keyboard start at its beginning, and not where a button was that is gone.
  const main = useRef<HTMLElement | null>(null); const was = useRef(at);
  useEffect(() => { if (at && at !== was.current) { if (was.current) { main.current?.focus({ preventScroll: true }); window.scrollTo(0, 0); } was.current = at; } }, [at]);
  if (inside) return <div className="ss-sign is-inside" lang={lang}><section ref={main} tabIndex={-1} aria-label={t.readAndSign} className={wide ? 'ss-sign-main ss-sign-main-wide' : 'ss-sign-main'}>{children}</section></div>;
  return (
    <div className="ss-sign" lang={lang}>
      <header className="ss-sign-head">
        <div className="ss-sign-agency">
          {agency?.logo && <img src={agency.logo} alt={agency.logo_named ? agency.name : ''} className="ss-sign-logo" />}
          {agency?.name ? !(agency.logo && agency.logo_named) && <Typography.Text strong>{agency.name}</Typography.Text> : <BrandLogo tone="auto" className="ss-sign-brand" />}
        </div>
        <Segmented<Lang> size="middle" value={lang} onChange={setLang} aria-label={t.language} options={[{ value: 'en', label: t.english }, { value: 'es', label: t.spanish }]} />
      </header>
      <main ref={main} tabIndex={-1} className={wide ? 'ss-sign-main ss-sign-main-wide' : 'ss-sign-main'}>{greeting && <p className="ss-sign-greeting">{greeting}</p>}{children}</main>
      {agency?.language_help && <p className="ss-sign-help">{agency.language_help}</p>}
      <footer className="ss-sign-foot"><span>{lang === 'es' ? 'Enviado de forma segura con' : 'Sent securely with'}</span><BrandLogo tone="auto" className="ss-sign-foot-logo" /></footer>
    </div>
  );
}

/** Where the browser remembers which document it left to prove who the signer is. Gone when the tab closes. */
const RETURN_KEY = 'ss-sign-identity';

function Identity({ token, state, t, onDone }: { token: string; state: PublicState; t: Strings; onDone: () => void }) {
  const method = state.identity?.method;
  const [month, setMonth] = useState('');
  const [day, setDay] = useState('');
  const [year, setYear] = useState('');
  const [last4, setLast4] = useState('');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [testCode, setTestCode] = useState<string | null>(null);
  const [access, setAccess] = useState('');
  const outside = method === 'sso' || method === 'id_check'; const coded = method === 'code' || method === 'phone_code';
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const digits = (value: string, max: number) => value.replace(/\D/g, '').slice(0, max);
  const send = async () => {
    setBusy(true); setProblem(null);
    try { const result = await call<{ sent_to: string | null; simulated_code?: string }>(token, '/code', t.lang, {}); setTestCode(result.simulated_code ?? null); setSentTo(result.sent_to ?? state.identity?.sent_to ?? ''); }
    catch (e) { setProblem(say(e, t)); } finally { setBusy(false); }
  };
  // Comes back here from the outside service, on /sign/identity.
  const leave = async () => {
    setBusy(true); setProblem(null);
    try { const go = await call<{ url: string; state: string }>(token, '/identity/start', t.lang, {}); window.sessionStorage.setItem(RETURN_KEY, JSON.stringify({ state: go.state, token, path: window.location.pathname, lang: t.lang })); window.location.assign(go.url); }
    catch (e) { setProblem(say(e, t)); setBusy(false); }
  };
  const submit = async () => {
    setBusy(true); setProblem(null);
    try {
      await call(token, '/identity', t.lang, method === 'password' ? { password } : method === 'access_code' ? { access_code: access } : coded ? { code } : { date_of_birth: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`, phone_last4: last4 });
      onDone();
    } catch (e) { setProblem(say(e, t)); if (e instanceof PublicError && e.status === 409) onDone(); } finally { setBusy(false); }
  };
  const ready = method === 'password' ? password.length > 0 : method === 'access_code' ? access.trim().length >= 6 : coded ? code.length === 6 : month.length >= 1 && day.length >= 1 && year.length === 4 && last4.length === 4;
  const [tried, setTried] = useState(false);
  const short = (value: string, length: number) => tried && value.length < length;
  const mark = (value: string, length: number) => (short(value, length) ? ('error' as const) : undefined);
  const press = () => { if (ready) void submit(); else setTried(true); };
  return (
    <Card className="ss-sign-card">
      <h1 className="ss-page-name">{method === 'password' ? t.passwordTitle : t.identityTitle}</h1>
      <Typography.Paragraph>{method === 'password' ? t.passwordHelp : method === 'access_code' ? t.accessHelp(state.agency.name) : method === 'phone_code' ? t.phoneCodeHelp(state.identity?.sent_to ?? '') : method === 'sso' ? t.ssoHelp(state.identity?.by ?? '') : method === 'id_check' ? t.idHelp(state.identity?.by ?? '') : method === 'code' ? t.identityCode : t.identityDob}</Typography.Paragraph>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      {method === 'password' ? (
        <label className="ss-sign-label">{t.password}<Input.Password size="large" autoComplete="current-password" status={mark(password, 1)} value={password} onChange={(e) => setPassword(e.target.value)} onPressEnter={press} /><Miss on={short(password, 1)} text={t.need(t.password)} /></label>
      ) : outside ? (
        <Button type="primary" size="large" block loading={busy} onClick={() => void leave()}>{t.goTo(state.identity?.by ?? '')}</Button>
      ) : method === 'access_code' ? (
        <label className="ss-sign-label">{t.accessCode}<Input size="large" autoComplete="off" autoCapitalize="characters" maxLength={24} status={mark(access, 6)} value={access} onChange={(e) => setAccess(e.target.value)} onPressEnter={press} /><Miss on={short(access, 6)} text={t.need(t.accessCode)} /></label>
      ) : coded ? (
        <>
          {sentTo !== null && <Typography.Paragraph role="status">{method === 'phone_code' ? t.calledTo(sentTo || state.identity?.sent_to || '') : t.codeSentTo(sentTo || state.identity?.sent_to || '')}{testCode && <><br />{`Test: no call was placed. The code is ${testCode}.`}</>}</Typography.Paragraph>}
          <Button size="large" block type={sentTo === null ? 'primary' : 'default'} onClick={() => void send()} loading={busy && sentTo === null}>{method === 'phone_code' ? (sentTo === null ? t.callWithCode : t.callAgain) : sentTo === null ? t.sendCode : t.sendAgain}</Button>
          {sentTo !== null && (
            <label className="ss-sign-label">{t.code}
              <Input size="large" inputMode="numeric" autoComplete="one-time-code" maxLength={6} status={mark(code, 6)} value={code} onChange={(e) => setCode(digits(e.target.value, 6))} onPressEnter={press} />
              <Miss on={short(code, 6)} text={t.need(t.code)} />
            </label>
          )}
        </>
      ) : (
        <>
          <fieldset className="ss-sign-fieldset">
            <legend>{t.dob}</legend>
            <div className="ss-sign-dob">
              <label>{t.month}<Input size="large" inputMode="numeric" placeholder="MM" autoComplete="bday-month" status={mark(month, 1)} value={month} onChange={(e) => setMonth(digits(e.target.value, 2))} /></label>
              <label>{t.day}<Input size="large" inputMode="numeric" placeholder="DD" autoComplete="bday-day" status={mark(day, 1)} value={day} onChange={(e) => setDay(digits(e.target.value, 2))} /></label>
              <label>{t.year}<Input size="large" inputMode="numeric" placeholder="YYYY" autoComplete="bday-year" status={mark(year, 4)} value={year} onChange={(e) => setYear(digits(e.target.value, 4))} /></label>
            </div>
            <Miss on={short(month, 1) || short(day, 1) || short(year, 4)} text={t.need(t.dob)} />
          </fieldset>
          <label className="ss-sign-label">{t.last4}
            <Input size="large" inputMode="numeric" maxLength={4} status={mark(last4, 4)} value={last4} onChange={(e) => setLast4(digits(e.target.value, 4))} onPressEnter={press} />
            <Miss on={short(last4, 4)} text={t.need(t.last4)} />
          </label>
        </>
      )}
      {!outside && (!coded || sentTo !== null) && <Button type="primary" size="large" block className="ss-gap-top" loading={busy} onClick={press}>{t.continue}</Button>}
      {state.identity && state.identity.attempts_left < 5 && <Typography.Paragraph type="secondary" className="ss-gap-top">{t.triesLeft(state.identity.attempts_left)}</Typography.Paragraph>}
    </Card>
  );
}

/** Asks staff to call, for someone whose device cannot read the words aloud in their language. */
function CallMe({ token, t }: { token: string; t: Strings }) {
  const [busy, setBusy] = useState(false);
  const [called, setCalled] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const call_ = async () => { setBusy(true); setProblem(null); try { await call(token, '/ask', t.lang, { ask: 'call', language: t.lang }); setCalled(true); } catch (e) { setProblem(say(e, t)); } finally { setBusy(false); } };
  if (called) return <Typography.Paragraph role="status">{t.willCall}</Typography.Paragraph>;
  return <><Button size="large" loading={busy} onClick={() => void call_()}>{t.callMyLanguage}</Button><Miss on={Boolean(problem)} text={problem ?? ''} /></>;
}

/** "I'd rather sign on paper", on every screen before the signature. */
function PaperChoice({ token, t, onPaper }: { token: string; t: Strings; onPaper: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const ask = async () => { setBusy(true); setProblem(null); try { await call(token, '/ask', t.lang, { ask: 'paper', language: t.lang }); onPaper(); } catch (e) { setProblem(say(e, t)); setBusy(false); } };
  return <><Button size="large" block className="ss-gap-top" loading={busy} onClick={() => void ask()}>{t.consentPaper}</Button><Miss on={Boolean(problem)} text={problem ?? ''} /></>;
}

const SigningFor = ({ state, t }: { state: PublicState; t: Strings }) => (state.signing_for ? <Typography.Paragraph strong>{t.signingFor(state.signing_for)}</Typography.Paragraph> : null);
/** The form's own type size: never smaller than it was made, on any screen (PORT-106). */
const sizeOfForm = (state: PublicState) => { const pt = state.font_size; return pt ? (el: HTMLElement | null) => el?.style.setProperty('font-size', `${pt}pt`) : undefined; };

function Consent({ token, state, t, onDone, onPaper }: { token: string; state: PublicState; t: Strings; onDone: () => void; onPaper: () => void }) {
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState<'agree' | 'paper' | 'sample' | null>(null);
  const [tried, setTried] = useState(false);
  // The person opens a sample first, to show this device can read a PDF.
  const [sample, setSample] = useState(Boolean(state.sample_opened));
  const openSample = async () => {
    setBusy('sample'); setProblem(null);
    try { saveBytes(await bytes(token, '/sample', t.lang), 'application/pdf', t.sampleName); setSample(true); } catch (e) { setProblem(say(e, t)); } finally { setBusy(null); }
  };
  const [problem, setProblem] = useState<string | null>(null);
  const terms = state.terms?.[t.lang] ?? null;
  const topics = t.consentTopics(state.lasting ?? null);
  const run = async (which: 'agree' | 'paper', work: () => Promise<unknown>, done: () => void) => {
    setBusy(which); setProblem(null);
    try { await work(); done(); } catch (e) { setProblem(say(e, t)); } finally { setBusy(null); }
  };
  return (
    <Card className="ss-sign-card">
      <Typography.Text type="secondary">{t.askedBy(state.agency.name)}</Typography.Text>
      <h1 className="ss-page-name">{terms?.title ?? t.consentTitle}</h1>
      <SigningFor state={state} t={t} />
      {state.message && <blockquote className="ss-sign-message"><b>{t.message}</b>{state.message}</blockquote>}
      <div className="ss-gap-bottom"><ReadAloud key={t.lang} fallback={state.lasting === 'staff' ? null : <CallMe token={token} t={t} />} language={t.lang} start={t.readAloud} stop={t.stopReading} text={terms ? `${terms.title}\n${terms.body}` : [t.consentTitle, ...topics.flat()].join('\n')} /></div>
      {terms ? <FormText text={terms.body} className="ss-sign-terms" /> : (
        <>
          <Typography.Paragraph>{t.consentIntro}</Typography.Paragraph>
          <ol className="ss-sign-topics">{topics.map(([title, text]) => <li key={title}><strong>{title}.</strong> {text}</li>)}</ol>
        </>
      )}
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Button size="large" block className="ss-gap-bottom" icon={sample ? <Icon name="ok" /> : <Icon name="file" />} loading={busy === 'sample'} onClick={() => void openSample()}>{t.openSample}</Button>
      <Miss on={tried && !sample} text={t.sampleFirst} />
      <Checkbox className={tried && !agree ? 'ss-sign-check is-missing' : 'ss-sign-check'} checked={agree} onChange={(e) => setAgree(e.target.checked)}>{t.consentAgree(Boolean(state.lasting))}</Checkbox>
      <Miss on={tried && !agree} text={t.tickAgree} />
      <Button type="primary" size="large" block className="ss-gap-top" loading={busy === 'agree'} onClick={() => { if (!agree || !sample) { setTried(true); return; } void run('agree', () => call(token, '/consent', t.lang, { agree: true, language: t.lang }), onDone); }}>{t.continue}</Button>
      <Button size="large" block className="ss-gap-top" loading={busy === 'paper'} onClick={() => void run('paper', () => call(token, '/ask', t.lang, { ask: 'paper', language: t.lang }), onPaper)}>{t.consentPaper}</Button>
    </Card>
  );
}

/** What the document is about, in plain words, before any signature control. Nothing is asked. */
function Explain({ token, state, t, onDone, onPaper }: { token: string; state: PublicState; t: Strings; onDone: () => void; onPaper: () => void }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const explanation = state.explanation!;
  const goOn = async () => {
    setBusy(true); setProblem(null);
    try { await call(token, '/explain', t.lang, {}); onDone(); } catch (e) { setProblem(say(e, t)); } finally { setBusy(false); }
  };
  return (
    <Card className="ss-sign-card">
      <h1 className="ss-page-name">{t.explainTitle}</h1>
      {state.title && <Typography.Paragraph type="secondary">{state.title}</Typography.Paragraph>}
      <SigningFor state={state} t={t} />
      <div className="ss-gap-bottom"><ReadAloud fallback={state.lasting === 'staff' ? null : <CallMe token={token} t={t} />} language={documentLanguage(state, t)} start={t.readAloud} stop={t.stopReading} text={[explanation.summary, explanation.what_it_means].filter(Boolean).join('\n')} /></div>
      {explanation.summary && <Typography.Paragraph className="ss-sign-lead">{explanation.summary}</Typography.Paragraph>}
      {explanation.what_it_means && <><Typography.Title level={5}>{t.whatItMeans}</Typography.Title><Typography.Paragraph className="ss-sign-lead">{explanation.what_it_means}</Typography.Paragraph></>}
      <FullForm token={token} state={state} t={t} />
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Button type="primary" size="large" block className="ss-gap-top" loading={busy} onClick={() => void goOn()}>{t.continueToSign}</Button>
      <PaperChoice token={token} t={t} onPaper={onPaper} />
    </Card>
  );
}

/** "Read the full form": the words at the form's own size, or its pages where the words cannot be laid out. */
function FullForm({ token, state, t }: { token: string; state: PublicState; t: Strings }) {
  const [open, setOpen] = useState(false);
  const words = state.words;
  const pages = useQuery({ queryKey: ['public-sign-doc', token], enabled: open && !words, retry: false, staleTime: Infinity, gcTime: 0, queryFn: () => bytes(token, '/document', t.lang) });
  return (
    <div className="ss-gap-bottom">
      <Button size="large" block icon={<Icon name="file" />} aria-expanded={open} onClick={() => setOpen(!open)}>{open ? t.closeForm : t.readForm}</Button>
      {open && (words ? <div className="ss-sign-full" ref={sizeOfForm(state)}><FormText text={words.body} />{words.closing && <FormText text={words.closing} />}</div>
        : pages.error ? <Miss on text={say(pages.error, t)} /> : pages.data ? <PdfPages data={pages.data} pageLabel={t.pageOf} /> : <Spin />)}
    </div>
  );
}

function AdoptSignature({ open, t, state, current, onClose, onUse }: { open: boolean; t: Strings; state: PublicState; current: Adopted | null; onClose: () => void; onUse: (value: Adopted) => void }) {
  const [tab, setTab] = useState<Adopted['method']>(current?.method ?? (state.saved_signature ? 'saved' : 'type'));
  const nameBox = useRef<InputRef>(null);
  const [drawn, setDrawn] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [style, setStyle] = useState(1);
  const [uploaded, setUploaded] = useState<string | null>(null);
  const [secret, setSecret] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const name = typed.replace(/\s+/g, ' ').trim();
  const ready = tab === 'draw' ? Boolean(drawn) : tab === 'type' ? name.length >= 2 && /\p{L}/u.test(name) : tab === 'upload' ? Boolean(uploaded) : tab === 'saved' ? Boolean(secret) : true;
  const [tried, setTried] = useState(false);
  const missing = tried && !ready;
  const use = () => !ready ? (setTried(true), tab === 'type' && nameBox.current?.focus()) : onUse({ method: tab, style: tab === 'tap' ? 0 : style, image: tab === 'draw' ? drawn : tab === 'upload' ? uploaded : tab === 'saved' ? state.saved_signature ?? null : null, typed: tab === 'type' ? name : null, secret: tab === 'saved' ? secret : undefined });
  const choose = async (file: File | undefined) => {
    setProblem(null);
    if (!file) return;
    try { setUploaded(await imageFileToPng(file)); } catch { setUploaded(null); setProblem(t.uploadBad); }
  };
  return (
    <Modal open={open} title={t.adoptTitle} onCancel={onClose} destroyOnHidden className="ss-sign-modal" footer={<div className="ss-sign-modal-foot"><Button size="large" onClick={onClose}>{t.cancel}</Button><Button size="large" type="primary" onClick={use}>{tab === 'tap' ? t.tapAgree : t.useThis}</Button></div>}>
      <Tabs activeKey={tab} onChange={(key) => { setTab(key as Adopted['method']); setTried(false); }} items={[
        ...(state.saved_signature ? [{ key: 'saved', label: t.saved, children: <><div className="ss-sign-upload-preview"><img src={state.saved_signature} alt={t.saved} /></div><label className="ss-sign-label">{t.secret}<Input.Password size="large" autoComplete="current-password" status={missing ? 'error' : undefined} value={secret} onChange={(e) => setSecret(e.target.value)} onPressEnter={use} /><Miss on={missing} text={t.need(t.secret)} /></label><Typography.Paragraph type="secondary" className="ss-gap-top">{t.savedHelp}</Typography.Paragraph></> }] : []),
        { key: 'type', label: t.type, children: (
          <>
            <label className="ss-sign-label">{t.fullName}<Input size="large" ref={nameBox} autoFocus status={missing ? 'error' : undefined} value={typed} maxLength={120} autoComplete="off" onChange={(e) => setTyped(e.target.value)} onPressEnter={use} /><Miss on={missing} text={t.need(t.fullName)} /></label>
            {name && (
              <Radio.Group className="ss-sign-styles" aria-label={t.styleLabel} value={style} onChange={(e) => setStyle(e.target.value as number)}>
                {[1, 2, 3].map((n) => <Radio key={n} value={n}><span className={`ss-sign-typed ss-sign-font-${n}`}>{name}</span></Radio>)}
              </Radio.Group>
            )}
          </>
        ) },
        { key: 'tap', label: t.tap, children: <Typography.Paragraph>{t.tapHelp}</Typography.Paragraph> },
        { key: 'draw', label: t.draw, children: <><Typography.Paragraph type="secondary">{t.drawHelp}</Typography.Paragraph><div className={missing ? 'is-missing' : undefined}><SignaturePad onChange={setDrawn} clearLabel={t.clear} label={t.padLabel} /></div><Miss on={missing} text={t.drawFirst} /></> },
        { key: 'upload', label: t.upload, children: (
          <>
            <Typography.Paragraph type="secondary">{t.uploadHelp}</Typography.Paragraph>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="ss-sr-only" aria-label={t.chooseFile} onChange={(e) => void choose(e.target.files?.[0])} />
            <Button size="large" block danger={missing} onClick={() => fileRef.current?.click()}>{t.chooseFile}</Button>
            <Miss on={missing} text={t.need(t.upload)} />
            <Notice of={[problem && { tone: 'bad', title: problem }]} />
            {uploaded && <div className="ss-sign-upload-preview"><img src={uploaded} alt="" /></div>}
          </>
        ) },
      ]} />
    </Modal>
  );
}

const DEFAULT_LABEL = (t: Strings, type: SignField['type']) => (type === 'signature' ? t.signHere : type === 'initials' ? t.initialsHere : type === 'date' ? t.dateAuto : type === 'checkbox' ? t.tickHere : type === 'attachment' ? t.attach : type === 'radio' || type === 'dropdown' || type === 'approval' ? t.choose : type === 'formula' ? t.calculated : type === 'drawing' ? t.drawHere : type === 'payment' ? t.payHere : t.typeHere);
const dollars = (n: number | null | undefined) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(Number(n ?? 0));
/** Boxes the signer fills in or presses; the rest the product fills. */
const answers = (f: SignField) => !f.read_only && f.type !== 'date';
const readFile = (file: File) => new Promise<string>((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result).split(',')[1] ?? ''); r.onerror = reject; r.readAsDataURL(file); });

/** One file the sender asked for. */
function FileAsked({ token, t, item, have, onAdded, missing }: { token: string; t: Strings; item: { key: string; label: string; required: boolean }; have: string | undefined; onAdded: (name: string) => void; missing?: boolean }) {
  const ref = useRef<HTMLInputElement | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const add = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true); setProblem(null);
    try { const done = await call<{ name: string }>(token, '/attach', t.lang, { key: item.key, name: file.name, data: await readFile(file) }); onAdded(done.name); }
    catch (e) { setProblem(say(e, t)); } finally { setBusy(false); }
  };
  return (
    <li>
      <div><b>{item.label}</b>{!item.required && <span> {t.optionalMark}</span>}{have && <small><Icon name="ok" /> {have}</small>}{problem && <small role="alert" className="ss-sign-wrong">{problem}</small>}<Miss on={Boolean(missing) && !have} text={t.need(item.label)} /></div>
      <input ref={ref} type="file" accept="application/pdf,image/png,image/jpeg" className="ss-sr-only" aria-label={item.label} onChange={(e) => void add(e.target.files?.[0])} />
      <Button size="large" danger={missing && !have} icon={<Icon name="attach" />} loading={busy} onClick={() => ref.current?.click()}>{have ? t.replace : t.attach}</Button>
    </li>
  );
}



/** A payment box: the money is paid on the payment page in another tab, and this page waits until it is done. */
function PayBox({ token, t, field, onClose, onPaid }: { token: string; t: Strings; field: SignField; onClose: () => void; onPaid: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const start = async () => {
    setBusy(true); setProblem(null);
    // Opened at the press itself, or the browser stops the new tab.
    const tab = window.open('', '_blank');
    try { const out = await call<{ url: string | null; paid: boolean }>(token, `/pay/${field.id}`, t.lang, {}); if (out.paid) { tab?.close(); onPaid(); onClose(); } else if (out.url) { if (tab) tab.location.href = out.url; setUrl(out.url); } }
    catch (e) { tab?.close(); setProblem(say(e, t)); } finally { setBusy(false); }
  };
  const state = useQuery({ queryKey: ['sign-paid', token, field.id], enabled: Boolean(url), refetchInterval: 4000, retry: false, queryFn: () => call<{ paid: boolean }>(token, `/pay/${field.id}`, t.lang) });
  const paid = state.data?.paid === true;
  const told = useRef(false);
  useEffect(() => { if (paid && !told.current) { told.current = true; onPaid(); } }, [paid, onPaid]);
  return (
    <Modal open title={field.label || t.payHere} onCancel={onClose} className="ss-sign-modal" footer={<div className="ss-sign-modal-foot">{paid ? <Button size="large" type="primary" onClick={onClose}>{t.continue}</Button> : <><Button size="large" onClick={onClose}>{t.cancel}</Button><Button size="large" type="primary" loading={busy} onClick={() => void start()}>{url ? t.openPayment : t.pay(dollars(field.amount))}</Button></>}</div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Typography.Paragraph role="status">{paid ? t.paid : url ? t.payWaiting : t.payHelp(dollars(field.amount))}</Typography.Paragraph>
    </Modal>
  );
}

function SignStep({ token, state, t, onFinished, onDeclined, onPaper, onChanged, onPassed }: { token: string; state: PublicState; t: Strings; onFinished: (result: { completed: boolean; next: string | null }) => void; onDeclined: (next: string | null) => void; onPaper: () => void; onChanged: () => void; onPassed: () => void }) {
  const fields = useMemo(() => [...(state.fields ?? [])].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x), [state.fields]);
  const { data: pdf, error: pdfError, refetch } = useQuery({ queryKey: ['public-sign-doc', token], queryFn: () => bytes(token, '/document', t.lang), retry: false, staleTime: Infinity, gcTime: 0 });
  // Boxes the sender or the record filled start with that value; the signer may change the ones that are not read-only.
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries((state.fields ?? []).flatMap((f) => (f.value ? [[f.id, f.value]] : []))));
  const [files, setFiles] = useState<Record<string, string>>(() => Object.fromEntries((state.attached ?? []).map((a) => [a.key, a.name])));
  const [adopted, setAdopted] = useState<Adopted | null>(null);
  const [drawings, setDrawings] = useState<Record<string, string>>({});
  const [adoptOpen, setAdoptOpen] = useState(false);
  const [editing, setEditing] = useState<SignField | null>(null);
  const [draft, setDraft] = useState('');
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [asked, setAsked] = useState<'decline' | 'question' | 'passon' | null>(null);
  const [reason, setReason] = useState('');
  const [other, setOther] = useState({ name: '', email: '' });
  const [meaning, setMeaning] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [asking, setAsking] = useState<'paper' | 'call' | null>(null);
  const [called, setCalled] = useState(false);
  // Set when something was sent while empty: the empty places are then marked in red until they are filled.
  const [finishTried, setFinishTried] = useState(false);
  const [sendTried, setSendTried] = useState(false);
  const [boxTried, setBoxTried] = useState(false);
  const wide = Grid.useBreakpoint().md !== false;
  const [view, setView] = useState<'text' | 'page' | null>(null);
  const written = documentLanguage(state, t);
  // On a phone the printed page is too small to read, so the same words are laid out for the screen.
  const words = state.words && (view ?? (wide ? 'page' : 'text')) === 'text' ? state.words : null;
  const canCall = !state.in_person && state.signer.kind !== 'staff';
  const role = state.role ?? 'signer';
  const marks = role !== 'approver' && role !== 'viewer';

  const byName: Record<string, string> = Object.fromEntries([...(state.others_values ?? []).map((v) => [v.name, v.value] as const), ...fields.flatMap((f) => (f.name ? [[f.name, values[f.id] ?? ''] as const] : []))]);
  const shown = (f: SignField) => !f.show_when || byName[f.show_when.field] === f.show_when.value;
  const isDone = (f: SignField) => (f.type === 'signature' ? Boolean(adopted) : f.type === 'checkbox' ? (f.choice ? fields.some((o) => o.choice === f.choice && values[o.id] === 'true') : values[f.id] === 'true') : f.type === 'attachment' ? Boolean(files[f.id]) : f.type === 'drawing' ? Boolean(drawings[f.id]) : Boolean(values[f.id]?.trim()));
  const todo = fields.filter((f, i) => answers(f) && shown(f) && f.required && (!f.choice || fields.findIndex((o) => o.choice === f.choice) === i));
  const extraTodo = (state.wants ?? []).filter((w) => w.required && !files[w.key]);
  const doneCount = todo.filter(isDone).length;
  const nextField = todo.find((f) => !isDone(f)) ?? null;
  const missingIds = new Set(finishTried ? todo.filter((f) => !isDone(f)).map((f) => f.id) : []);
  const blank = boxTried && !draft.trim();

  const open = (f: SignField) => {
    setFocus(f.id);
    if (f.type === 'signature') setAdoptOpen(true);
    else if (f.type === 'checkbox') setValues((v) => ({ ...v, ...Object.fromEntries(f.choice ? fields.filter((o) => o.choice === f.choice).map((o) => [o.id, '']) : []), [f.id]: v[f.id] === 'true' ? '' : 'true' }));
    else if (answers(f)) { setDraft(f.type === 'drawing' ? drawings[f.id] ?? '' : values[f.id] ?? ''); setBoxTried(false); setEditing(f); }
  };
  const goTo = (f: SignField, andOpen: boolean) => {
    setFocus(f.id);
    const place = document.querySelector<HTMLElement>(`[data-field="${f.id}"]`);
    // The keyboard goes along: closing the box that opens next leads back to this place and not to the button below.
    (place?.matches('[tabindex]') ? place : place?.querySelector<HTMLElement>('button, input'))?.focus({ preventScroll: true });
    place?.scrollIntoView({ block: 'center', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    if (andOpen && f.type !== 'checkbox') setTimeout(() => open(f), 350);
  };
  const finish = async () => {
    setFinishTried(true);
    if (marks && nextField) { setProblem(t.missing); goTo(nextField, false); return; }
    if (extraTodo.length) { setProblem(`${t.attachments}: ${extraTodo.map((w) => w.label).join(', ')}`); return; }
    if (marks && !adopted) { setProblem(t.needSignature); return; }
    if (state.meaning_required && !meaning) { setProblem(t.meaning); return; }
    setBusy(true); setProblem(null);
    try {
      const how = role === 'approver' ? { method: 'approve' } : role === 'viewer' ? { method: 'seen' } : { method: adopted!.method, image: adopted!.method === 'draw' || adopted!.method === 'upload' ? adopted!.image : null, typed: adopted!.typed, style: adopted!.typed ? adopted!.style : undefined, secret: adopted!.secret };
      const send = (more?: { other_name: true }) => call<{ completed: boolean; next: string | null }>(token, '/sign', t.lang, { ...how, ...more, values, ...(Object.keys(drawings).length ? { drawings } : {}), language: t.lang, ...(meaning ? { meaning } : {}) });
      try { onFinished(await send()); }
      catch (e) {
        // A typed name that is another person's is asked about once, never refused.
        if (!(e instanceof PublicError && e.code === 'other_name')) throw e;
        const keep = await new Promise<boolean>((answer) => { Modal.confirm({ title: t.otherName(adopted!.typed ?? '', state.signer.name), content: t.otherNameWhy, okText: t.keepName, cancelText: t.fixName, onOk: () => answer(true), onCancel: () => answer(false) }); });
        if (keep) onFinished(await send({ other_name: true })); else { setAdopted(null); setAdoptOpen(true); }
      }
    } catch (e) { setProblem(say(e, t)); if (adopted?.method === 'saved') setAdopted(null); } finally { setBusy(false); }
  };
  const ask = async (what: 'paper' | 'call') => {
    setAsking(what); setProblem(null);
    try { await call(token, '/ask', t.lang, { ask: what, language: t.lang }); if (what === 'call') setCalled(true); else onPaper(); } catch (e) { setProblem(say(e, t)); } finally { setAsking(null); }
  };
  const nothing = asked === 'passon' ? !other.name.trim() || !other.email.trim() : !reason.trim();
  const submitAsked = async () => {
    if (nothing) { setSendTried(true); return; }
    setBusy(true); setProblem(null);
    try {
      if (asked === 'decline') { const result = await call<{ next: string | null }>(token, '/decline', t.lang, { reason }); onDeclined(result.next ?? null); }
      else if (asked === 'question') { await call(token, '/question', t.lang, { question: reason }); onChanged(); }
      else { await call(token, '/pass-on', t.lang, other); onPassed(); }
      setAsked(null); setReason('');
    } catch (e) { setProblem(say(e, t)); setAsked(null); } finally { setBusy(false); }
  };

  /** What was marked and who signed before this signer: read, not changed. */
  const before = (page: PageInfo) => [
    ...(state.marked ?? []).filter((f) => f.page === page.number).map((f, i) => {
      const x = f.x * page.width, y = f.y * page.height, w = f.w * page.width, h = f.h * page.height;
      return f.type === 'checkbox'
        ? f.value === 'true' && <path key={`marked-${i}`} className="ss-sign-field-tick" d={`M ${x + w * 0.15} ${y + h * 0.5} L ${x + w * 0.4} ${y + h * 0.8} L ${x + w * 0.85} ${y + h * 0.15}`} />
        : f.image ? <image key={`marked-${i}`} href={f.image} x={x} y={y} width={w} height={h} preserveAspectRatio="xMinYMid meet" />
        : <text key={`marked-${i}`} className="ss-sign-field-value" x={x + 2} y={y + h * 0.7} fontSize={Math.max(5, Math.min(h * 0.55, 11))}>{f.value}</text>;
    }),
    ...(state.signed_before ?? []).filter((s) => s.page === page.number).map((s, i) => <text key={`signed-${i}`} className="ss-sign-field-value" x={s.x * page.width + 2} y={s.y * page.height + s.h * page.height * 0.62} fontSize={Math.max(5, Math.min(s.h * page.height * 0.34, 10))}>{signedWords(s, t)}</text>),
  ];
  const own = (page: PageInfo) => fields.filter((f) => f.page === page.number && shown(f)).map((f) => {
    const x = f.x * page.width, y = f.y * page.height, w = f.w * page.width, h = f.h * page.height;
    const interactive = answers(f);
    const done = interactive && isDone(f);
    const label = f.type === 'date' && !f.label && w < 130 ? t.date : f.type === 'note' ? f.note ?? '' : f.type === 'payment' ? `${f.label || t.payHere} · ${dollars(f.amount)}` : f.label || DEFAULT_LABEL(t, f.type);
    const size = Math.max(5, Math.min(h * 0.55, 11));
    const value = f.type === 'attachment' ? files[f.id] : values[f.id];
    const written = f.type !== 'signature' && f.type !== 'checkbox' && f.type !== 'date' && f.type !== 'drawing' && value;
    return (
      <g key={f.id} data-field={f.id} className={`ss-sign-field ${done ? 'ss-sign-field-done' : f.required && interactive ? 'ss-sign-field-todo' : 'ss-sign-field-idle'} ${focus === f.id ? 'ss-sign-field-focus' : ''} ${missingIds.has(f.id) ? 'ss-sign-field-missing' : ''}`}
        {...(interactive ? { role: f.type === 'checkbox' ? (f.choice ? 'radio' : 'checkbox') : 'button', 'aria-checked': f.type === 'checkbox' ? values[f.id] === 'true' : undefined, tabIndex: 0, 'aria-label': `${label}${f.required ? '' : ` (${t.optional})`}${written ? `: ${value}` : f.type === 'signature' && adopted ? `: ${adopted.typed ?? (adopted.image ? t.boxDone : t.agreedBy(state.signer.name))}` : ''}`, onClick: () => open(f), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(f); } } } : { 'aria-label': written ? `${label}: ${value}` : label })}>
        {f.tooltip && <title>{f.tooltip}</title>}
        {/* A larger invisible target so small boxes are easy to tap. */}
        {interactive && <rect className="ss-sign-field-hit" x={x - 4} y={y - 4} width={w + 8} height={h + 8} />}
        <rect className="ss-sign-field-box" x={x} y={y} width={w} height={h} rx={2} />
        {f.type === 'signature' && adopted?.image && <image href={adopted.image} x={x} y={y} width={w} height={h} preserveAspectRatio="xMinYMid meet" />}
        {f.type === 'signature' && adopted && !adopted.image && <text className={`ss-sign-field-value ss-sign-font-${adopted.style}`} x={x + 2} y={y + h * 0.72} fontSize={Math.min(h * 0.62, 24)}>{adopted.typed ?? t.agreedBy(state.signer.name)}</text>}
        {f.type === 'drawing' && drawings[f.id] && <image href={drawings[f.id]} x={x} y={y} width={w} height={h} preserveAspectRatio="xMinYMid meet" />}
        {f.type === 'checkbox' && values[f.id] === 'true' && <path className="ss-sign-field-tick" d={`M ${x + w * 0.15} ${y + h * 0.5} L ${x + w * 0.4} ${y + h * 0.8} L ${x + w * 0.85} ${y + h * 0.15}`} />}
        {written && <text className="ss-sign-field-value" x={x + 2} y={y + h / 2 + size * 0.35} fontSize={size}>{value}</text>}
        {!done && !written && f.type !== 'checkbox' && !(f.type === 'signature' && adopted) && <text className="ss-sign-field-hint" x={x + 3} y={y + h / 2 + size * 0.35} fontSize={size}>{label}</text>}
      </g>
    );
  });
  const overlay = (page: PageInfo) => <>{before(page)}{own(page)}</>;

  if (pdfError) return <Card className="ss-sign-card"><Result status="warning" title={say(pdfError, t)} extra={<Button size="large" type="primary" onClick={() => void refetch()}>{t.tryAgain}</Button>} /></Card>;
  const otherLanguage = Boolean(state.document_language && written !== t.lang && !called);
  const saveBox = () => { if (editing?.required && editing.type !== 'attachment' && !draft.trim()) { setBoxTried(true); return; } if (editing?.type === 'drawing') setDrawings((d) => ({ ...d, [editing.id]: draft })); else if (editing) setValues((v) => ({ ...v, [editing.id]: draft.trim() })); setEditing(null); };
  const barMain = !marks
    ? <Button type="primary" size="large" className="ss-sign-bar-main" loading={busy} disabled={!pdf} onClick={() => void finish()}>{role === 'approver' ? t.approve : t.seen}</Button>
    : nextField
      ? <Button type="primary" size="large" className="ss-sign-bar-main" disabled={!pdf} onClick={() => goTo(nextField, true)}>{doneCount === 0 ? t.start : t.next}</Button>
      : <Button type="primary" size="large" className="ss-sign-bar-main" loading={busy} disabled={!pdf} onClick={() => void finish()}>{t.finish}</Button>;
  return (
    <>
      <div className="ss-sign-doc-head">
        <div className="ss-sign-doc-title l-min0">{state.packet && <Typography.Text strong>{t.packet(state.packet.position, state.packet.of)}</Typography.Text>}<h1>{state.title}</h1>{state.signing_for && <div><Typography.Text strong>{t.signingFor(state.signing_for)}</Typography.Text></div>}<Typography.Text type="secondary">{role === 'approver' ? t.approveHelp : role === 'viewer' ? t.seenHelp : t.readAndSign}</Typography.Text></div>
        {!words && <div className="ss-sign-zoom l-flex l-fixed l-g6">
          <Button aria-label={t.zoomOut} disabled={zoom <= 1} onClick={() => setZoom((z) => (z === 2 ? 1.5 : 1))}>−</Button>
          <Button aria-label={t.zoomIn} disabled={zoom >= 2} onClick={() => setZoom((z) => (z === 1 ? 1.5 : 2))}>+</Button>
        </div>}
      </div>
      {state.message && <blockquote className="ss-sign-message"><b>{t.message}</b>{state.message}</blockquote>}
      <Notice of={[
        problem && { tone: 'bad', title: problem },
        otherLanguage && { tone: 'info', title: t.otherLanguage, action: canCall ? <Button loading={asking === 'call'} onClick={() => void ask('call')}>{t.callInMine}</Button> : undefined },
        called && { tone: 'info', title: t.callAsked(state.agency.name) },
      ]} />
      <div className="l-flex l-wrap l-g8 ss-gap-bottom">
        {state.reading && <ReadAloud language={written} start={t.readAloud} stop={t.stopReading} text={state.reading} />}
        {state.words && <Button size={wide ? 'middle' : 'large'} onClick={() => setView(words ? 'page' : 'text')}>{words ? t.viewPage : t.viewText}</Button>}
      </div>
      <div className="ss-sign-doc">
        {words ? <DocumentWords lang={written} marked={state.marked ?? []} signed={(state.signed_before ?? []).filter((s) => s.first)} size={sizeOfForm(state)} title={state.title ?? ''} words={words} fields={fields.filter(shown)} values={values} files={files} drawings={drawings} adopted={adopted} focus={focus} missing={missingIds} onOpen={open} t={t} name={state.signer.name} />
          : pdf ? <PdfPages data={pdf} overlay={overlay} zoom={zoom} onZoom={setZoom} pageLabel={t.pageOf} /> : <div className="ss-center-block"><Spin /></div>}
      </div>
      {(state.wants ?? []).length > 0 && (
        <section className="ss-sign-block"><h2>{t.attachments}</h2><ul className="ss-sign-files">{state.wants!.map((w) => <FileAsked key={w.key} token={token} t={t} item={w} have={files[w.key]} missing={finishTried && w.required} onAdded={(name) => { setFiles((f) => ({ ...f, [w.key]: name })); setProblem(null); }} />)}</ul><Typography.Text type="secondary">{t.attachHelp}</Typography.Text></section>
      )}
      {(state.questions ?? []).length > 0 && (
        <section className="ss-sign-block"><h2>{t.questions}</h2><ul className="ss-sign-asked">{state.questions!.map((q) => <li key={q.id}><b>{q.question}</b><span>{q.answer ? `${q.answered_name ?? state.agency.name}: ${q.answer}` : t.noAnswer}</span></li>)}</ul></section>
      )}
      {state.meaning_required && <section className="ss-sign-block"><h2>{t.meaning}</h2><div className={finishTried && !meaning ? 'is-missing' : undefined}><Choose label={t.meaning} value={meaning} onChange={setMeaning} options={['author', 'reviewer', 'approver'].map((v) => ({ value: v, label: t.meanings[v]! }))} /></div><Miss on={finishTried && !meaning} text={t.need(t.meaning)} /></section>}
      <div className="ss-sign-after">
        {canCall && <Button size="large" onClick={() => { setReason(''); setSendTried(false); setAsked('question'); }}>{t.ask}</Button>}
        {canCall && !called && <Button size="large" loading={asking === 'call'} onClick={() => void ask('call')}>{t.callMe}</Button>}
        {state.signer.kind !== 'staff' && marks && <Button size="large" loading={asking === 'paper'} onClick={() => void ask('paper')}>{t.consentPaper}</Button>}
        {state.may_pass_on && <Button size="large" onClick={() => { setSendTried(false); setAsked('passon'); }}>{t.passOn}</Button>}
        {role !== 'viewer' && <Button size="large" type="text" danger onClick={() => { setReason(''); setSendTried(false); setAsked('decline'); }}>{t.decline}</Button>}
      </div>
      <div className="ss-sign-bar" role="region" aria-label={t.readAndSign}>
        <div className="ss-sign-bar-inner">
          <Typography.Text className="l-grow l-min0" aria-live="polite">{marks && <>{doneCount === todo.length && <Icon name="ok" className="ss-sign-ok" />} {t.required(doneCount, todo.length)}</>}</Typography.Text>
          {adopted && <Button size="large" icon={<Icon name="edit" />} onClick={() => setAdoptOpen(true)} aria-label={`${t.change}: ${t.adoptTitle}`} />}
          {barMain}
        </div>
        {marks && !nextField && <Typography.Text type="secondary" className="ss-sign-bar-help">{t.finishHelp}</Typography.Text>}
      </div>
      {adoptOpen && <AdoptSignature open t={t} state={state} current={adopted} onClose={() => setAdoptOpen(false)} onUse={(value) => { setAdopted(value); setAdoptOpen(false); setProblem(null); const at = fields.find((f) => f.type === 'signature'); if (at) setTimeout(() => document.querySelector<HTMLElement>(`[data-field="${at.id}"]`)?.focus(), 350); }} />}
      {editing?.type === 'payment' && <PayBox token={token} t={t} field={editing} onClose={() => setEditing(null)} onPaid={() => { setValues((v) => ({ ...v, [editing.id]: t.paid })); setProblem(null); }} />}
      <Modal open={Boolean(editing) && editing?.type !== 'payment'} title={editing?.label || (editing?.type === 'initials' ? t.initialsTitle : t.textTitle)} onCancel={() => setEditing(null)} destroyOnHidden className="ss-sign-modal"
        footer={<div className="ss-sign-modal-foot"><Button size="large" onClick={() => setEditing(null)}>{t.cancel}</Button><Button size="large" type="primary" onClick={saveBox}>{t.save}</Button></div>}>
        {editing?.tooltip && <Typography.Paragraph type="secondary">{editing.tooltip}</Typography.Paragraph>}
        {!editing ? null : editing.type === 'radio' || editing.type === 'dropdown'
          ? <Radio.Group className={blank ? 'ss-sign-options is-missing' : 'ss-sign-options'} aria-label={editing.label ?? t.choose} value={draft || undefined} onChange={(e) => setDraft(e.target.value as string)} options={(editing.options ?? []).map((o) => ({ value: o, label: o }))} />
          : editing.type === 'approval' ? <Radio.Group className={blank ? 'ss-sign-options is-missing' : 'ss-sign-options'} aria-label={editing.label ?? t.choose} value={draft || undefined} onChange={(e) => setDraft(e.target.value as string)} options={[{ value: 'Approved', label: t.approveValues[0] }, { value: 'Not approved', label: t.approveValues[1] }]} />
            : editing.type === 'attachment' ? <ul className="ss-sign-files"><FileAsked token={token} t={t} item={{ key: editing.id, label: editing.label ?? t.attach, required: editing.required }} have={files[editing.id]} onAdded={(name) => { setFiles((f) => ({ ...f, [editing.id]: name })); setEditing(null); }} /></ul>
              : editing.type === 'drawing' ? <><Typography.Paragraph type="secondary">{t.drawAnyHelp}</Typography.Paragraph><div className={blank ? 'is-missing' : undefined}><SignaturePad onChange={(png) => setDraft(png ?? '')} clearLabel={t.clear} label={editing.label || t.drawHere} /></div></>
              : editing.type === 'initials' ? <Input size="large" status={blank ? 'error' : undefined} autoFocus maxLength={6} value={draft} aria-label={t.initialsTitle} autoComplete="off" onChange={(e) => setDraft(e.target.value.toUpperCase())} onPressEnter={saveBox} />
                : editing.type === 'text' && !editing.max_length && editing.h > 0.06 ? <Input.TextArea size="large" status={blank ? 'error' : undefined} autoFocus maxLength={500} autoSize={{ minRows: 2, maxRows: 5 }} value={draft} aria-label={editing.label || t.textTitle} onChange={(e) => setDraft(e.target.value)} />
                  : <Input size="large" status={blank ? 'error' : undefined} autoFocus inputMode={editing.type === 'number' ? 'decimal' : editing.type === 'email' ? 'email' : 'text'} maxLength={editing.max_length ?? 500} value={draft} aria-label={editing.label || t.textTitle} autoComplete="off" onChange={(e) => setDraft(e.target.value)} onPressEnter={saveBox} />}
        <Miss on={blank} text={editing?.type === 'radio' || editing?.type === 'dropdown' || editing?.type === 'approval' ? t.pickAnswer : t.need(editing?.label || (editing?.type === 'initials' ? t.initialsTitle : t.textTitle))} />
      </Modal>
      <Modal open={Boolean(asked)} title={asked === 'decline' ? t.declineTitle : asked === 'question' ? t.askTitle : t.passOnTitle} onCancel={() => setAsked(null)} destroyOnHidden className="ss-sign-modal"
        footer={<div className="ss-sign-modal-foot"><Button size="large" onClick={() => setAsked(null)}>{t.cancel}</Button><Button size="large" type="primary" danger={asked === 'decline'} loading={busy} onClick={() => void submitAsked()}>{asked === 'decline' ? t.declineConfirm : t.send}</Button></div>}>
        <Typography.Paragraph>{asked === 'decline' ? t.declineHelp : asked === 'question' ? t.askHelp : t.passOnHelp}</Typography.Paragraph>
        {asked === 'passon' ? (
          <>
            <label className="ss-sign-label">{t.theirName}<Input size="large" autoFocus maxLength={160} status={sendTried && !other.name.trim() ? 'error' : undefined} value={other.name} onChange={(e) => setOther((o) => ({ ...o, name: e.target.value }))} /><Miss on={sendTried && !other.name.trim()} text={t.need(t.theirName)} /></label>
            <label className="ss-sign-label">{t.theirEmail}<Input size="large" type="email" maxLength={200} status={sendTried && !other.email.trim() ? 'error' : undefined} value={other.email} onChange={(e) => setOther((o) => ({ ...o, email: e.target.value }))} /><Miss on={sendTried && !other.email.trim()} text={t.need(t.theirEmail)} /></label>
          </>
        ) : <Input.TextArea size="large" autoFocus maxLength={1000} status={sendTried && nothing ? 'error' : undefined} autoSize={{ minRows: 3, maxRows: 6 }} value={reason} aria-label={asked === 'decline' ? t.declineReason : t.yourQuestion} placeholder={asked === 'decline' ? t.declineReason : t.yourQuestion} onChange={(e) => setReason(e.target.value)} />}
        {asked !== 'passon' && <Miss on={sendTried && nothing} text={t.need(asked === 'decline' ? t.declineReason : t.yourQuestion)} />}
      </Modal>
    </>
  );
}

/** The words of the document laid out for a phone, with each question as a list of answers to tap. */
function DocumentWords({ lang, title, words, fields, values, files, drawings, adopted, focus, missing, onOpen, t, name, size, marked, signed }: { lang: Lang; marked: Marked[]; signed: Signed[]; size?: (el: HTMLElement | null) => void; title: string; words: Words; fields: SignField[]; values: Record<string, string>; files: Record<string, string>; drawings: Record<string, string>; adopted: Adopted | null; focus: string | null; missing: Set<string>; onOpen: (f: SignField) => void; t: Strings; name: string }) {
  const inQuestions = new Set(words.questions.map((q) => q.text));
  const others = fields.filter((f) => f.type !== 'date' && !(f.choice && inQuestions.has(f.choice)));
  return (
    <article className="ss-sign-words" lang={lang} ref={size}>
      <h2>{title}</h2>
      <FormText text={words.body} />
      {words.questions.map((q) => {
        const boxes = fields.filter((f) => f.choice === q.text);
        // Printed on the form and not asked of this signer.
        if (!boxes.length && q.read_only) return <div key={q.text} className="ss-sign-marked"><p>{q.text}</p><small>{q.answers.join(' · ')}</small></div>;
        // Not theirs to answer: what the person before them chose, as words.
        if (!boxes.length) {
          const chosen = marked.find((m) => m.choice === q.text && m.value === 'true');
          return (
            <div key={q.text} className="ss-sign-marked">
              <p>{q.text}</p>
              {chosen ? <><strong><Icon name="ok" /> {chosen.label}</strong><small>{t.markedBy(chosen.by)}</small></> : <small>{t.notMarked}</small>}
            </div>
          );
        }
        return (
          <fieldset key={q.text} data-field={boxes[0]?.id} className={[boxes.some((f) => f.id === focus) && 'is-focus', boxes.some((f) => missing.has(f.id)) && 'is-missing'].filter(Boolean).join(' ') || undefined}>
            <legend>{q.text}</legend>
            <Radio.Group value={boxes.find((f) => values[f.id] === 'true')?.id} onChange={(e) => { const f = boxes.find((b) => b.id === e.target.value); if (f) onOpen(f); }}>
              {boxes.map((f) => <Radio key={f.id} value={f.id}>{f.label}</Radio>)}
            </Radio.Group>
            <Miss on={boxes.some((f) => missing.has(f.id))} text={t.pickAnswer} />
          </fieldset>
        );
      })}
      {words.closing && <FormText text={words.closing} />}
      {marked.filter((m) => !m.choice && m.type !== 'date' && m.value !== 'false').map((m, i) => <div key={`filled-${i}`} className="ss-sign-marked"><p>{m.label || DEFAULT_LABEL(t, m.type)}</p><strong>{m.type === 'checkbox' ? <Icon name="ok" /> : m.image ? <img src={m.image} alt={m.label || t.drawHere} /> : m.value}</strong><small>{t.markedBy(m.by)}</small></div>)}
      {signed.map((s) => <p key={`${s.by}-${s.on}`} className="ss-sign-signed"><Icon name="ok" /> {signedWords(s, t)}</p>)}
      {others.map((f) => (
        <div key={f.id} data-field={f.id} className={`ss-sign-words-field ${focus === f.id ? 'is-focus' : ''} ${missing.has(f.id) ? 'is-missing' : ''}`}>
          {f.type === 'note' ? <p>{f.note}</p> : f.type === 'checkbox' ? <Checkbox checked={values[f.id] === 'true'} disabled={f.read_only} onChange={() => onOpen(f)}>{f.label || t.tickHere}</Checkbox> : (
            <>
              {f.label && f.type !== 'signature' && <span className="l-block l-strong">{f.label}{!f.required && ` ${t.optionalMark}`}</span>}
              <button type="button" aria-label={f.label && f.type !== 'signature' ? `${f.label}: ${f.type === 'attachment' ? files[f.id] ?? t.attach : f.type === 'drawing' ? (drawings[f.id] ? t.boxDone : t.drawHere) : f.type === 'payment' && !values[f.id] ? t.pay(dollars(f.amount)) : values[f.id] || DEFAULT_LABEL(t, f.type)}` : undefined} disabled={f.read_only} className={f.read_only || f.type === 'formula' || (f.type === 'signature' ? adopted : f.type === 'attachment' ? files[f.id] : f.type === 'drawing' ? drawings[f.id] : values[f.id]) ? 'is-done' : undefined} onClick={() => onOpen(f)}>
                {f.type === 'signature' && adopted?.image ? <img src={adopted.image} alt={t.signHere} />
                  : f.type === 'drawing' && drawings[f.id] ? <img src={drawings[f.id]} alt={f.label || t.drawHere} />
                  : f.type === 'payment' && !values[f.id] ? t.pay(dollars(f.amount))
                  : f.type === 'signature' && adopted ? <span className={`ss-sign-font-${adopted.style}`}>{adopted.typed ?? t.agreedBy(name)}</span>
                    : f.type === 'attachment' && files[f.id] ? files[f.id] : f.type !== 'signature' && values[f.id] ? values[f.id] : DEFAULT_LABEL(t, f.type)}
              </button>
            </>
          )}
        </div>
      ))}
      {fields.some((f) => f.type === 'date') && <p className="ss-sign-words-date">{t.dateAuto}</p>}
    </article>
  );
}

/** Carried from one document of a set to the next, so nobody chooses their language or takes the device twice. */
interface Carried { lang?: Lang; handed?: boolean; /** Where in the member website to go back to. */ back?: string }

/** Gives the device back to staff: their password or signing PIN ends the lock. */
function Unlock({ t }: { t: Strings }) {
  const [open, setOpen] = useState(false);
  const [secret, setSecret] = useState('');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const go = async () => {
    setBusy(true); setProblem(null);
    try { await api('/api/esign/unlock', { json: { secret } }); handedBack(); window.location.assign('/documents/signing'); }
    catch (e) { setProblem(e instanceof Error ? e.message : t.offline); setBusy(false); }
  };
  if (!open) return <Button size="large" block className="ss-gap-top" icon={<Icon name="lock" />} onClick={() => setOpen(true)}>{t.staffUnlock}</Button>;
  return (
    <form className="ss-gap-top" noValidate onSubmit={(e) => { e.preventDefault(); if (secret) void go(); else setTried(true); }}>
      <label className="ss-sign-label">{t.secret}<Input.Password size="large" autoFocus autoComplete="current-password" status={tried && !secret ? 'error' : undefined} value={secret} onChange={(e) => setSecret(e.target.value)} /><Miss on={tried && !secret} text={t.need(t.secret)} /></label>
      {problem && <p role="alert" className="ss-sign-wrong">{problem}</p>}
      <Button size="large" block htmlType="submit" className="ss-gap-top" loading={busy}>{t.unlock}</Button>
    </form>
  );
}

/** The page behind a template's open link: the person gives their name and goes on to read and sign. */
function LinkStart({ token }: { token: string }) {
  const navigate = useNavigate();
  const dark = useDark();
  const { data, error, isLoading } = useQuery({ queryKey: ['sign-link', token], retry: false, queryFn: () => api<{ agency: NonNullable<PublicState['agency']>; title: string; language: Lang }>(`/api/public/sign-link/${encodeURIComponent(token)}`) });
  const [chosen, setChosen] = useState<Lang | null>(null);
  const [who, setWho] = useState({ name: '', email: '' });
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const lang: Lang = chosen ?? data?.language ?? 'en'; const t = STRINGS[lang];
  const start = async () => {
    setBusy(true); setProblem(null);
    try { const out = await api<{ token: string }>(`/api/public/sign-link/${encodeURIComponent(token)}`, { json: { name: who.name, email: who.email || null, language: lang } }); void navigate(`/sign/${out.token}`, { replace: true, state: { lang } satisfies Carried }); }
    catch (e) { setProblem(e instanceof Error ? e.message : t.offline); setBusy(false); }
  };
  return (
    <ConfigProvider theme={buildTheme(data?.agency.color ?? undefined, dark, false)}>
      <Frame agency={data?.agency} lang={lang} setLang={setChosen} t={t}>
        {isLoading ? <div className="ss-center-screen"><Spin size="large" /></div> : error || !data ? <Card className="ss-sign-card"><Result status="warning" title={t.linkDead} /></Card> : (
          <Card className="ss-sign-card">
            <h1 className="ss-page-name">{data.title}</h1>
            <Typography.Paragraph>{t.linkHelp}</Typography.Paragraph>
            <Notice of={[problem && { tone: 'bad', title: problem }]} />
            <form noValidate onSubmit={(e) => { e.preventDefault(); if (who.name.trim().length >= 2) void start(); else setTried(true); }}>
              <label className="ss-sign-label">{t.fullName}<Input size="large" autoComplete="name" maxLength={160} status={tried && who.name.trim().length < 2 ? 'error' : undefined} value={who.name} onChange={(e) => setWho((w) => ({ ...w, name: e.target.value }))} /><Miss on={tried && who.name.trim().length < 2} text={t.need(t.fullName)} /></label>
              <label className="ss-sign-label">{t.yourEmail}<Input size="large" type="email" autoComplete="email" maxLength={200} value={who.email} onChange={(e) => setWho((w) => ({ ...w, email: e.target.value }))} /></label>
              <Button type="primary" size="large" block htmlType="submit" className="ss-gap-top" loading={busy}>{t.linkStart}</Button>
            </form>
          </Card>
        )}
      </Frame>
    </ConfigProvider>
  );
}

/** A device that was handed to a signer and left: staff unlock it here. */
function Locked() {
  const [lang, setLang] = useState<Lang>('en'); const t = STRINGS[lang];
  return <Frame lang={lang} setLang={setLang} t={t}><Card className="ss-sign-card"><Result status="info" title={t.lockedTitle} subTitle={t.lockedHelp} /><Unlock t={t} /></Card></Frame>;
}

/** Whether another site holds this page in a frame. Reading the address of a frame of another site is refused by the browser. */
function framedByOthers(): boolean {
  if (window.self === window.top) return false;
  try { return window.top!.location.origin !== window.location.origin; } catch { return true; }
}

const FRAMED = { en: 'Open this page in your browser', es: 'Abra esta página en su navegador' };
export function PublicSignPage() {
  const { token = '' } = useParams();
  if (framedByOthers()) return <p className="ss-center-screen"><a href={window.location.href} target="_top" rel="noreferrer">{FRAMED[navigator.language?.toLowerCase().startsWith('es') ? 'es' : 'en']}</a></p>;
  if (token === 'unlock') return <Locked />;
  if (token.startsWith('link-')) return <LinkStart token={token.slice(5)} />;
  return <SignSession key={token} token={token} />;
}

/** Signing on a staff screen, without leaving it. A device that is handed to somebody else opens the page of its own instead. */
export function SignInside({ token, onEnd }: { token: string; onEnd: () => void }) { return <SignSession key={token} token={token} onEnd={onEnd} />; }

function SignSession({ token, onEnd }: { token: string; onEnd?: () => void }) {
  const navigate = useNavigate();
  const dark = useDark();
  const location = useLocation();
  const carried = (location.state ?? {}) as Carried;
  const client = useQueryClient();
  const [chosen, setChosen] = useState<Lang | null>(carried.lang ?? (new URLSearchParams(window.location.search).get('lang') === 'es' ? 'es' : null));
  const { data, error, isLoading, refetch, isFetching } = useQuery({ queryKey: ['public-sign', token], queryFn: () => call<PublicState>(token, '', chosen ?? 'en'), retry: false, refetchOnWindowFocus: false });
  const [handed, setHanded] = useState(carried.handed === true);
  const [finished, setFinished] = useState<{ completed: boolean; next: string | null; inPerson: boolean; staff: boolean; agency: PublicState['agency'] } | null>(null);
  const [declined, setDeclined] = useState<{ next: string | null } | null>(null);
  const [onScreen, setOnScreen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [passed, setPassed] = useState(false);
  const lang: Lang = useSpanish('consents', chosen ?? (data?.signer.language === 'es' ? 'es' : 'en'));
  const t = STRINGS[lang];
  useEffect(() => { if (!onEnd) document.title = data?.agency.name ? `${data.agency.name}` : 'SupportSync'; }, [data?.agency.name, onEnd]);
  // Their greeting stands on the first step that is shown, and once.
  const [greeted, setGreeted] = useState<string | null>(null);
  const greets = data && ['identity', 'consent', 'explain', 'sign'].includes(data.step) && !(data.in_person && !handed);
  useEffect(() => { if (greets && !greeted) setGreeted(data.step); }, [greets, greeted, data?.step]);
  const reload = () => { void client.invalidateQueries({ queryKey: ['public-sign', token] }); };
  const frame = (children: ReactNode, wide = false, agency = data?.agency ?? finished?.agency) => (
    <ConfigProvider theme={buildTheme(agency?.color ?? undefined, dark, false)}>
      <Frame agency={agency} lang={lang} setLang={setChosen} t={t} wide={wide} inside={Boolean(onEnd)} greeting={data && greets && (!greeted || greeted === data.step) && data.signer.kind !== 'staff' && !finished && !declined && !passed ? data.own_words?.[lang].welcome : undefined} at={passed ? 'passed' : declined ? 'declined' : finished ? 'finished' : isLoading ? undefined : `${data?.step ?? 'error'}${handed ? '' : data?.in_person ? '-hand' : ''}${data?.wants_paper && !onScreen ? '-paper' : ''}`}>{children}</Frame>
    </ConfigProvider>
  );
  const [returning, setReturning] = useState(false);
  // The server is told too, so that staff's paper task closes and reminders start again (PORT-118).
  const signHere = async () => {
    setReturning(true); setProblem(null);
    try { await call(token, '/ask', lang, { ask: 'screen', language: lang }); setOnScreen(true); reload(); }
    catch (e) { setProblem(say(e, t)); } finally { setReturning(false); }
  };
  const openScan = async () => {
    setProblem(null);
    try { const response = await fetch(`${API_URL}/api/public/sign/${encodeURIComponent(token)}/scan`); if (!response.ok) throw refusal(response.status, await response.json().catch(() => null)); saveBytes(await response.arrayBuffer(), response.headers.get('content-type') ?? 'application/pdf', t.scanName); }
    catch (e) { setProblem(say(e, t)); }
  };
  const download = async (print = false) => {
    setDownloading(true); setProblem(null);
    try { const copy = await bytes(token, '/copy', lang); if (print) printBytes(copy, 'application/pdf'); else saveBytes(copy, 'application/pdf', t.copyName((data?.title ?? t.documentWord).replace(/[\\/:*?"<>|]/g, '').slice(0, 80))); }
    catch (e) { setProblem(say(e, t)); } finally { setDownloading(false); }
  };

  const openNext = (next: string) => { void navigate(location.pathname.replace(/[^/]+$/, encodeURIComponent(next)), { replace: true, state: { lang, handed: true, back: carried.back } satisfies Carried }); };
  // Opened from the member website: every end of the way leads back to it.
  const back = location.pathname.startsWith('/my/') ? <Button key="back" size="large" block onClick={() => void navigate(carried.back ?? '/my')}>{t.backToApp}</Button> : null;
  const nextButton = (next: string) => <Button type="primary" size="large" block onClick={() => openNext(next)}>{t.nextDocument}</Button>;
  if (passed) return frame(<Card className="ss-sign-card"><Result status="success" title={t.passOnDone} /></Card>);
  if (declined) return frame(<Card className="ss-sign-card"><Result status="info" title={t.declinedTitle} subTitle={declined.next ? t.moreToSign : t.declinedText} extra={declined.next ? nextButton(declined.next) : back} /></Card>);
  if (finished?.next) return frame(<Card className="ss-sign-card"><Result status="success" title={t.signedOne} subTitle={t.moreToSign} extra={nextButton(finished.next)} /></Card>);
  // On a staff device, or for staff signing from their own sign-in, the link stops working once they sign, so this screen is kept locally.
  if (finished && (finished.inPerson || finished.staff)) {
    return frame(
      <Card className="ss-sign-card">
        {finished.inPerson
          ? <><Result status="success" title={t.doneTitle} subTitle={<><strong>{t.handBack}</strong><br />{t.handBackHelp}</>} /><Unlock t={t} /></>
          : <Result status="success" title={t.doneTitle} extra={onEnd ? <Button size="large" type="primary" onClick={onEnd}>{t.continue}</Button> : <Button size="large" type="primary" href="/documents/signing">{t.backInbox}</Button>} />}
      </Card>,
    );
  }
  if (isLoading) return frame(<div className="ss-center-screen"><Spin size="large" description={t.loading} /></div>);
  if (error || !data) {
    const notFound = error instanceof PublicError && error.status === 404;
    return frame(<Card className="ss-sign-card"><Result status="warning" title={notFound ? t.problemTitle.not_found : say(error, t)} subTitle={notFound ? t.problemText.not_found : undefined} extra={notFound ? undefined : <Button size="large" type="primary" loading={isFetching} onClick={() => void refetch()}>{t.tryAgain}</Button>} /></Card>);
  }
  // A device that was handed over stays locked until staff unlock it, however the signer's part ended.
  const unlock = data.in_person ? <Unlock t={t} /> : null;
  if (data.step === 'problem') {
    const key = data.problem ?? 'not_found';
    return frame(<Card className="ss-sign-card"><Result status={key === 'not_your_turn' ? 'info' : 'warning'} title={t.problemTitle[key] ?? t.problemTitle.not_found} subTitle={<>{t.problemText[key] ?? data.message}<br />{tappable(t.callUs(data.agency.name, formatPhone(data.agency.phone) || null), formatPhone(data.agency.phone))}</>} extra={back} />{unlock}</Card>);
  }
  if (data.step === 'done') {
    return frame(
      <Card className="ss-sign-card">
        <Result status="success" title={data.in_person ? t.doneTitle : !data.completed ? t.signedShort : window.location.pathname.startsWith('/my/') ? t.signedCopy : t.signedDownload} subTitle={data.visit ? (data.completed ? t.visitComplete : t.visitWaiting) : data.in_person ? undefined : window.location.pathname.startsWith('/my/') ? (data.completed ? undefined : t.waitingCopy) : data.completed ? t.doneComplete : t.doneWaiting}
          extra={<>{data.can_download && !data.in_person ? <Button type="primary" size="large" block icon={<Icon name="download" />} loading={downloading} onClick={() => void download()}>{t.download}</Button> : null}{data.can_download && !data.in_person ? <Button size="large" block className="ss-gap-top" icon={<Icon name="print" />} disabled={downloading} onClick={() => void download(true)}>{t.print}</Button> : null}{data.scan && !data.in_person ? <Button size="large" block className="ss-gap-top" icon={<Icon name="file" />} onClick={() => void openScan()}>{t.openScan}</Button> : null}</>} />
        {!data.in_person && data.signer.kind !== 'staff' && data.own_words?.[lang].thanks && <p className="ss-sign-greeting is-thanks">{data.own_words[lang].thanks}</p>}
        {back}{unlock}
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
      </Card>,
    );
  }
  if (data.in_person && !handed) {
    return frame(
      <Card className="ss-sign-card">
        <Result status="info" title={t.handTo(data.signer.name)} subTitle={t.handToHelp} extra={<Button type="primary" size="large" block onClick={() => setHanded(true)}>{t.iAm(data.signer.name)}</Button>} />
      </Card>,
    );
  }
  if (data.step === 'identity') return frame(<Identity token={token} state={data} t={t} onDone={reload} />);
  if (data.wants_paper && !onScreen) {
    return frame(<Card className="ss-sign-card"><Result status="info" title={t.paperAskedTitle} subTitle={<>{t.paperAskedText(data.agency.name)}<br />{tappable(t.callUs(data.agency.name, formatPhone(data.agency.phone) || null), formatPhone(data.agency.phone))}</>} extra={<Button size="large" block loading={returning} onClick={() => void signHere()}>{t.signHereInstead}</Button>} /><Notice of={[problem && { tone: 'bad', title: problem }]} />{back}{unlock}</Card>);
  }
  const askedPaper = () => { setOnScreen(false); reload(); };
  if (data.step === 'consent') return frame(<Consent token={token} state={data} t={t} onDone={reload} onPaper={askedPaper} />);
  if (data.step === 'explain' && data.explanation) return frame(<Explain token={token} state={data} t={t} onDone={reload} onPaper={askedPaper} />);
  return frame(
    <SignStep token={token} state={data} t={t} onPaper={askedPaper} onDeclined={(next) => setDeclined({ next })} onChanged={reload} onPassed={() => setPassed(true)}
      onFinished={(result) => { setFinished({ completed: result.completed, next: result.next ?? null, inPerson: data.in_person, staff: data.signer.kind === 'staff', agency: data.agency }); if (!result.next && !data.in_person && data.signer.kind !== 'staff') reload(); }} />,
    true,
  );
}

/** Back from the outside service that confirmed who the signer is: the answer goes to the server, then the document opens again. */
export function SignIdentityReturn() {
  const navigate = useNavigate();
  const { search } = useLocation();
  const [problem, setProblem] = useState<string | null>(null);
  const [left] = useState(() => { try { return JSON.parse(window.sessionStorage.getItem(RETURN_KEY) ?? 'null') as { state: string; token: string; path: string; lang: Lang } | null; } catch { return null; } });
  const [lang, setLang] = useState<Lang>(left?.lang ?? 'en'); const t = STRINGS[lang];
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return; sent.current = true;
    const given = new URLSearchParams(search); window.sessionStorage.removeItem(RETURN_KEY);
    if (!left || given.get('state') !== left.state) { setProblem(STRINGS[left?.lang ?? 'en'].returnLost); return; }
    const back = () => void navigate(left.path, { replace: true });
    // They turned back there, or the service said no: the same step is offered again.
    if (!given.get('code')) { back(); return; }
    call(left.token, '/identity', left.lang, { state: left.state, code: given.get('code') }).then(back, (e: unknown) => setProblem(say(e, STRINGS[left.lang])));
  }, [left, navigate, search]);
  return (
    <Frame lang={lang} setLang={setLang} t={t}>
      <Card className="ss-sign-card">{problem ? <><Notice of={[{ tone: 'bad', title: problem }]} />{left && <Button type="primary" size="large" block className="ss-gap-top" onClick={() => void navigate(left.path, { replace: true })}>{t.tryAgain}</Button>}</> : <div className="ss-center-block"><Spin /><p role="status">{t.returning}</p></div>}</Card>
    </Frame>
  );
}
