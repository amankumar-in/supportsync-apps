// The page a signer opens from their private link (or is handed on a staff device). No account.
// Everything the signer does here is their own action: nothing is typed, drawn or ticked for them.
import { CheckCircleFilled, DownloadOutlined, EditOutlined, MinusOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Button, Card, Checkbox, ConfigProvider, Grid, Input, Modal, Radio, Result, Segmented, Spin, Tabs, Typography } from 'antd';
import { BrandLogo } from '../../../shell/Brand';
import { leaveQuickly } from '../../../portal/api';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import { API_URL } from '../../../config';
import { buildTheme } from '../../../theme';
import { FormText } from '../../../platform/FormText';
import { ReadAloud } from '../../../platform/ReadAloud';
import { saveBytes } from '../api';
import { PdfPages, type PageInfo } from '../PdfPages';
import { imageFileToPng, SignaturePad } from './SignaturePad';
import { STRINGS, type Lang, type Strings } from './strings';
import '../../../styles/documents.css';
import '../../../styles/documents-sign.css';

interface SignField { id: string; type: 'signature' | 'initials' | 'date' | 'text' | 'checkbox'; page: number; x: number; y: number; w: number; h: number; required: boolean; label: string | null; choice: string | null }
export interface Words { body: string; closing: string | null; questions: Array<{ text: string; answers: string[] }> }
interface PublicState {
  agency: { name: string; phone: string | null; color: string | null; logo: string | null };
  signer: { name: string; kind: string; language: string };
  in_person: boolean;
  step: 'problem' | 'done' | 'identity' | 'consent' | 'staff_explain' | 'explain' | 'sign';
  problem?: string; message?: string | null;
  completed?: boolean; title?: string; can_download?: boolean;
  identity?: { method: string; sent_to: string | null; attempts_left: number };
  explanation?: { summary: string | null; what_it_means: string | null; question: string; options: string[]; tries_left: number } | null;
  fields?: SignField[]; /** The words of the page, when this signer is the only one. */ words?: Words | null; other_signers?: Array<{ name: string; status: string }>;
  /** The agency's own approved agreement text, by language. Null shows the six points. */ terms?: { en: Terms | null; es: Terms | null } | null;
  /** The agreement holds for every document until it is taken back (members), not only for this request. */ lasting?: boolean; sample_opened?: boolean;
  document_language?: 'english' | 'spanish' | null; reading?: string | null; wants_paper?: boolean; packet?: { position: number; of: number } | null;
}
interface Terms { title: string; body: string }
interface Adopted { method: 'draw' | 'type' | 'upload'; image: string | null; typed: string | null; style: number }

class PublicError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) { super(message); }
}

async function call<T>(token: string, path: string, lang: Lang, json?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API_URL}/api/public/sign/${encodeURIComponent(token)}${path}`, json === undefined ? { headers: { 'x-language': lang } } : { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-language': lang }, body: JSON.stringify(json) });
  } catch { throw new PublicError(0, 'offline', ''); }
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new PublicError(response.status, body?.code ?? 'error', body?.message ?? '');
  return body as T;
}
async function bytes(token: string, path: string, lang: Lang): Promise<ArrayBuffer> {
  let response: Response;
  try { response = await fetch(`${API_URL}/api/public/sign/${encodeURIComponent(token)}${path}`, { headers: { 'x-language': lang } }); } catch { throw new PublicError(0, 'offline', ''); }
  if (!response.ok) { const body = await response.json().catch(() => null); throw new PublicError(response.status, body?.code ?? 'error', body?.message ?? ''); }
  return response.arrayBuffer();
}
const documentLanguage = (state: PublicState, t: Strings): Lang => (state.document_language ? (state.document_language === 'spanish' ? 'es' : 'en') : t.lang);
const say = (error: unknown, t: Strings) => (error instanceof PublicError && error.message ? error.message : t.offline);

function Frame({ agency, lang, setLang, t, wide, children }: { agency?: PublicState['agency']; lang: Lang; setLang: (l: Lang) => void; t: Strings; wide?: boolean; children: ReactNode }) {
  return (
    <div className="ss-sign" lang={lang}>
      <header className="ss-sign-head">
        <div className="ss-sign-agency">
          {agency?.logo && <img src={agency.logo} alt="" className="ss-sign-logo" />}
          {agency?.name ? <Typography.Text strong ellipsis>{agency.name}</Typography.Text> : <BrandLogo tone="auto" className="ss-sign-brand" />}
        </div>
        {/* Opened from the member website, it keeps that site's Leave quickly. */}
        {window.location.pathname.startsWith('/my/') && <Button danger type="primary" onClick={() => leaveQuickly()}>{lang === 'es' ? 'Salir rápido' : 'Leave quickly'}</Button>}
        <Segmented<Lang> size="middle" value={lang} onChange={setLang} aria-label={t.language} options={[{ value: 'en', label: t.english }, { value: 'es', label: t.spanish }]} />
      </header>
      <main className={wide ? 'ss-sign-main ss-sign-main-wide' : 'ss-sign-main'}>{children}</main>
      <footer className="ss-sign-foot"><span>{lang === 'es' ? 'Enviado de forma segura con' : 'Sent securely with'}</span><BrandLogo tone="auto" className="ss-sign-foot-logo" /></footer>
    </div>
  );
}

function Identity({ token, state, t, onDone }: { token: string; state: PublicState; t: Strings; onDone: () => void }) {
  const method = state.identity?.method;
  const [month, setMonth] = useState('');
  const [day, setDay] = useState('');
  const [year, setYear] = useState('');
  const [last4, setLast4] = useState('');
  const [code, setCode] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const digits = (value: string, max: number) => value.replace(/\D/g, '').slice(0, max);
  const send = async () => {
    setBusy(true); setProblem(null);
    try { const result = await call<{ sent_to: string | null }>(token, '/code', t.lang, {}); setSentTo(result.sent_to ?? state.identity?.sent_to ?? ''); }
    catch (e) { setProblem(say(e, t)); } finally { setBusy(false); }
  };
  const submit = async () => {
    setBusy(true); setProblem(null);
    try {
      await call(token, '/identity', t.lang, method === 'code' ? { code } : { date_of_birth: `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`, phone_last4: last4 });
      onDone();
    } catch (e) { setProblem(say(e, t)); if (e instanceof PublicError && e.status === 409) onDone(); } finally { setBusy(false); }
  };
  const ready = method === 'code' ? code.length === 6 : month.length >= 1 && day.length >= 1 && year.length === 4 && last4.length === 4;
  return (
    <Card className="ss-sign-card">
      <Typography.Title level={3}>{t.identityTitle}</Typography.Title>
      <Typography.Paragraph>{method === 'code' ? t.identityCode : t.identityDob}</Typography.Paragraph>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" role="alert" />}
      {method === 'code' ? (
        <>
          {sentTo !== null && <Alert type="info" showIcon title={t.codeSentTo(sentTo || state.identity?.sent_to || '')} className="ss-gap-bottom" />}
          <Button size="large" block type={sentTo === null ? 'primary' : 'default'} onClick={() => void send()} loading={busy && sentTo === null}>{sentTo === null ? t.sendCode : t.sendAgain}</Button>
          {sentTo !== null && (
            <label className="ss-sign-label">{t.code}
              <Input size="large" inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(digits(e.target.value, 6))} onPressEnter={() => ready && void submit()} />
            </label>
          )}
        </>
      ) : (
        <>
          <fieldset className="ss-sign-fieldset">
            <legend>{t.dob}</legend>
            <div className="ss-sign-dob">
              <label>{t.month}<Input size="large" inputMode="numeric" placeholder="MM" autoComplete="bday-month" value={month} onChange={(e) => setMonth(digits(e.target.value, 2))} /></label>
              <label>{t.day}<Input size="large" inputMode="numeric" placeholder="DD" autoComplete="bday-day" value={day} onChange={(e) => setDay(digits(e.target.value, 2))} /></label>
              <label>{t.year}<Input size="large" inputMode="numeric" placeholder="YYYY" autoComplete="bday-year" value={year} onChange={(e) => setYear(digits(e.target.value, 4))} /></label>
            </div>
          </fieldset>
          <label className="ss-sign-label">{t.last4}
            <Input size="large" inputMode="numeric" maxLength={4} value={last4} onChange={(e) => setLast4(digits(e.target.value, 4))} onPressEnter={() => ready && void submit()} />
          </label>
        </>
      )}
      {(method !== 'code' || sentTo !== null) && <Button type="primary" size="large" block className="ss-gap-top" disabled={!ready} loading={busy} onClick={() => void submit()}>{t.continue}</Button>}
      {state.identity && state.identity.attempts_left < 5 && <Typography.Paragraph type="secondary" className="ss-gap-top">{t.triesLeft(state.identity.attempts_left)}</Typography.Paragraph>}
    </Card>
  );
}

function Consent({ token, state, t, onDone, onPaper }: { token: string; state: PublicState; t: Strings; onDone: () => void; onPaper: () => void }) {
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState<'agree' | 'paper' | 'sample' | null>(null);
  // The person opens a sample first, to show this device can read a PDF.
  const [sample, setSample] = useState(Boolean(state.sample_opened));
  const openSample = async () => {
    setBusy('sample'); setProblem(null);
    try { saveBytes(await bytes(token, '/sample', t.lang), 'application/pdf', t.sampleName); setSample(true); } catch (e) { setProblem(say(e, t)); } finally { setBusy(null); }
  };
  const [problem, setProblem] = useState<string | null>(null);
  const terms = state.terms?.[t.lang] ?? null;
  const topics = t.consentTopics(Boolean(state.lasting));
  const run = async (which: 'agree' | 'paper', work: () => Promise<unknown>, done: () => void) => {
    setBusy(which); setProblem(null);
    try { await work(); done(); } catch (e) { setProblem(say(e, t)); } finally { setBusy(null); }
  };
  return (
    <Card className="ss-sign-card">
      <Typography.Text type="secondary">{t.askedBy(state.agency.name)}</Typography.Text>
      <Typography.Title level={3}>{terms?.title ?? t.consentTitle}</Typography.Title>
      {state.message && <Alert type="info" title={t.message} description={state.message} className="ss-gap-bottom" />}
      <div className="ss-gap-bottom"><ReadAloud key={t.lang} language={t.lang} start={t.readAloud} stop={t.stopReading} text={terms ? `${terms.title}\n${terms.body}` : [t.consentTitle, ...topics.flat()].join('\n')} /></div>
      {terms ? <FormText text={terms.body} className="ss-sign-terms" /> : (
        <>
          <Typography.Paragraph>{t.consentIntro}</Typography.Paragraph>
          <ol className="ss-sign-topics">{topics.map(([title, text]) => <li key={title}><strong>{title}.</strong> {text}</li>)}</ol>
        </>
      )}
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" role="alert" />}
      <Button size="large" block className="ss-gap-bottom" loading={busy === 'sample'} onClick={() => void openSample()}>{t.openSample}</Button>
      <Checkbox className="ss-sign-check" checked={agree} onChange={(e) => setAgree(e.target.checked)}>{t.consentAgree(Boolean(state.lasting))}</Checkbox>
      <Button type="primary" size="large" block className="ss-gap-top" disabled={!agree || !sample} loading={busy === 'agree'} onClick={() => void run('agree', () => call(token, '/consent', t.lang, { agree: true, language: t.lang }), onDone)}>{t.continue}</Button>
      <Button size="large" block className="ss-gap-top" loading={busy === 'paper'} onClick={() => void run('paper', () => call(token, '/ask', t.lang, { ask: 'paper', language: t.lang }), onPaper)}>{t.consentPaper}</Button>
    </Card>
  );
}

function Explain({ token, state, t, onDone }: { token: string; state: PublicState; t: Strings; onDone: () => void }) {
  const [answer, setAnswer] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const explanation = state.explanation!;
  const submit = async () => {
    if (!answer) return;
    setBusy(true); setProblem(null);
    try {
      const result = await call<{ ok: boolean; staff_explain_needed?: boolean }>(token, '/explain', t.lang, { answer });
      if (result.ok || result.staff_explain_needed) onDone();
      else { setProblem(t.wrongAnswer); setAnswer(null); }
    } catch (e) { setProblem(say(e, t)); } finally { setBusy(false); }
  };
  return (
    <Card className="ss-sign-card">
      <Typography.Title level={3}>{t.explainTitle}</Typography.Title>
      {state.title && <Typography.Paragraph type="secondary">{state.title}</Typography.Paragraph>}
      <div className="ss-gap-bottom"><ReadAloud language={documentLanguage(state, t)} start={t.readAloud} stop={t.stopReading} text={[explanation.summary, explanation.what_it_means, explanation.question, ...explanation.options].filter(Boolean).join('\n')} /></div>
      {explanation.summary && <Typography.Paragraph className="ss-sign-lead">{explanation.summary}</Typography.Paragraph>}
      {explanation.what_it_means && <><Typography.Title level={5}>{t.whatItMeans}</Typography.Title><Typography.Paragraph className="ss-sign-lead">{explanation.what_it_means}</Typography.Paragraph></>}
      <Typography.Title level={5}>{t.checkTitle}</Typography.Title>
      <Typography.Paragraph strong id="ss-sign-question">{explanation.question}</Typography.Paragraph>
      {problem && <Alert type="warning" showIcon title={problem} className="ss-gap-bottom" role="alert" />}
      <Radio.Group className="ss-sign-options" aria-labelledby="ss-sign-question" value={answer} onChange={(e) => setAnswer(e.target.value as string)} options={explanation.options.map((o) => ({ value: o, label: o }))} />
      <Button type="primary" size="large" block className="ss-gap-top" disabled={!answer} loading={busy} onClick={() => void submit()}>{t.answer}</Button>
    </Card>
  );
}

function AdoptSignature({ open, t, current, onClose, onUse }: { open: boolean; t: Strings; current: Adopted | null; onClose: () => void; onUse: (value: Adopted) => void }) {
  const [tab, setTab] = useState<'draw' | 'type' | 'upload'>(current?.method ?? 'draw');
  const [drawn, setDrawn] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const [style, setStyle] = useState(1);
  const [uploaded, setUploaded] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const name = typed.replace(/\s+/g, ' ').trim();
  const ready = tab === 'draw' ? Boolean(drawn) : tab === 'type' ? name.length >= 2 && /\p{L}/u.test(name) : Boolean(uploaded);
  const use = () => onUse(tab === 'draw' ? { method: 'draw', image: drawn, typed: null, style } : tab === 'type' ? { method: 'type', image: null, typed: name, style } : { method: 'upload', image: uploaded, typed: null, style });
  const choose = async (file: File | undefined) => {
    setProblem(null);
    if (!file) return;
    try { setUploaded(await imageFileToPng(file)); } catch { setUploaded(null); setProblem(t.uploadBad); }
  };
  return (
    <Modal open={open} title={t.adoptTitle} onCancel={onClose} destroyOnHidden className="ss-sign-modal" footer={<div className="ss-sign-modal-foot"><Button size="large" onClick={onClose}>{t.cancel}</Button><Button size="large" type="primary" disabled={!ready} onClick={use}>{t.useThis}</Button></div>}>
      <Tabs activeKey={tab} onChange={(key) => setTab(key as typeof tab)} items={[
        { key: 'draw', label: t.draw, children: <><Typography.Paragraph type="secondary">{t.drawHelp}</Typography.Paragraph><SignaturePad onChange={setDrawn} clearLabel={t.clear} label={t.padLabel} /></> },
        { key: 'type', label: t.type, children: (
          <>
            <Typography.Paragraph type="secondary">{t.typeHelp}</Typography.Paragraph>
            <label className="ss-sign-label">{t.fullName}<Input size="large" value={typed} maxLength={120} autoComplete="off" onChange={(e) => setTyped(e.target.value)} /></label>
            {name && (
              <Radio.Group className="ss-sign-styles" aria-label={t.styleLabel} value={style} onChange={(e) => setStyle(e.target.value as number)}>
                {[1, 2, 3].map((n) => <Radio key={n} value={n}><span className={`ss-sign-typed ss-sign-font-${n}`}>{name}</span></Radio>)}
              </Radio.Group>
            )}
            <Typography.Paragraph type="secondary" className="ss-gap-top">{t.typeNote}</Typography.Paragraph>
          </>
        ) },
        { key: 'upload', label: t.upload, children: (
          <>
            <Typography.Paragraph type="secondary">{t.uploadHelp}</Typography.Paragraph>
            <input ref={fileRef} type="file" accept="image/png,image/jpeg" className="ss-sr-only" aria-label={t.chooseFile} onChange={(e) => void choose(e.target.files?.[0])} />
            <Button size="large" block onClick={() => fileRef.current?.click()}>{t.chooseFile}</Button>
            {problem && <Alert type="error" showIcon title={problem} className="ss-gap-top" role="alert" />}
            {uploaded && <div className="ss-sign-upload-preview"><img src={uploaded} alt="" /></div>}
          </>
        ) },
      ]} />
    </Modal>
  );
}

const DEFAULT_LABEL = (t: Strings, type: SignField['type']) => (type === 'signature' ? t.signHere : type === 'initials' ? t.initialsHere : type === 'date' ? t.dateAuto : type === 'checkbox' ? t.tickHere : t.typeHere);

function SignStep({ token, state, t, onFinished, onDeclined, onPaper }: { token: string; state: PublicState; t: Strings; onFinished: (result: { completed: boolean; next: string | null }) => void; onDeclined: (next: string | null) => void; onPaper: () => void }) {
  const fields = useMemo(() => [...(state.fields ?? [])].sort((a, b) => a.page - b.page || a.y - b.y || a.x - b.x), [state.fields]);
  const { data: pdf, error: pdfError, refetch } = useQuery({ queryKey: ['public-sign-doc', token], queryFn: () => bytes(token, '/document', t.lang), retry: false, staleTime: Infinity, gcTime: 0 });
  const [values, setValues] = useState<Record<string, string>>({});
  const [adopted, setAdopted] = useState<Adopted | null>(null);
  const [adoptOpen, setAdoptOpen] = useState(false);
  const [editing, setEditing] = useState<SignField | null>(null);
  const [draft, setDraft] = useState('');
  const [zoom, setZoom] = useState(1);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState('');
  const [focus, setFocus] = useState<string | null>(null);
  const [asking, setAsking] = useState<'paper' | 'call' | null>(null);
  const [called, setCalled] = useState(false);
  const wide = Grid.useBreakpoint().md !== false;
  const [view, setView] = useState<'text' | 'page' | null>(null);
  const written = documentLanguage(state, t);
  // On a phone the printed page is too small to read, so the same words are laid out for the screen.
  const words = state.words && (view ?? (wide ? 'page' : 'text')) === 'text' ? state.words : null;
  const canCall = !state.in_person && state.signer.kind !== 'staff';

  const isDone = (f: SignField) => (f.type === 'date' ? true : f.type === 'signature' ? Boolean(adopted) : f.type === 'checkbox' ? (f.choice ? fields.some((o) => o.choice === f.choice && values[o.id] === 'true') : values[f.id] === 'true') : Boolean(values[f.id]?.trim()));
  const todo = fields.filter((f, i) => f.type !== 'date' && f.required && (!f.choice || fields.findIndex((o) => o.choice === f.choice) === i));
  const doneCount = todo.filter(isDone).length;
  const nextField = todo.find((f) => !isDone(f)) ?? null;

  const open = (f: SignField) => {
    setFocus(f.id);
    if (f.type === 'signature') setAdoptOpen(true);
    else if (f.type === 'checkbox') setValues((v) => ({ ...v, ...Object.fromEntries(f.choice ? fields.filter((o) => o.choice === f.choice).map((o) => [o.id, '']) : []), [f.id]: v[f.id] === 'true' ? '' : 'true' }));
    else if (f.type !== 'date') { setDraft(values[f.id] ?? ''); setEditing(f); }
  };
  const goTo = (f: SignField, andOpen: boolean) => {
    setFocus(f.id);
    document.querySelector(`[data-field="${f.id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
    if (andOpen && f.type !== 'checkbox') setTimeout(() => open(f), 350);
  };
  const finish = async () => {
    if (nextField) { setProblem(t.missing); goTo(nextField, false); return; }
    if (!adopted) { setProblem(t.needSignature); return; }
    setBusy(true); setProblem(null);
    try {
      const result = await call<{ completed: boolean; next: string | null }>(token, '/sign', t.lang, { method: adopted.method, image: adopted.image, typed: adopted.typed, values, language: t.lang });
      onFinished(result);
    } catch (e) { setProblem(say(e, t)); } finally { setBusy(false); }
  };
  const ask = async (what: 'paper' | 'call') => {
    setAsking(what); setProblem(null);
    try { await call(token, '/ask', t.lang, { ask: what, language: t.lang }); if (what === 'call') setCalled(true); else onPaper(); } catch (e) { setProblem(say(e, t)); } finally { setAsking(null); }
  };
  const decline = async () => {
    setBusy(true); setProblem(null);
    try { const result = await call<{ next: string | null }>(token, '/decline', t.lang, { reason }); setDeclining(false); onDeclined(result.next ?? null); } catch (e) { setProblem(say(e, t)); } finally { setBusy(false); }
  };

  const overlay = (page: PageInfo) => fields.filter((f) => f.page === page.number).map((f) => {
    const x = f.x * page.width, y = f.y * page.height, w = f.w * page.width, h = f.h * page.height;
    const done = isDone(f) && f.type !== 'date';
    const label = f.label || DEFAULT_LABEL(t, f.type);
    const size = Math.max(5, Math.min(h * 0.55, 11));
    const interactive = f.type !== 'date';
    return (
      <g key={f.id} data-field={f.id} className={`ss-sign-field ${done ? 'ss-sign-field-done' : f.required && interactive ? 'ss-sign-field-todo' : 'ss-sign-field-idle'} ${focus === f.id ? 'ss-sign-field-focus' : ''}`}
        {...(interactive ? { role: f.type === 'checkbox' ? (f.choice ? 'radio' : 'checkbox') : 'button', 'aria-checked': f.type === 'checkbox' ? values[f.id] === 'true' : undefined, tabIndex: 0, 'aria-label': `${label}${f.required ? '' : ` (${t.optional})`}`, onClick: () => open(f), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(f); } } } : { 'aria-label': label })}>
        {/* A larger invisible target so small boxes are easy to tap. */}
        {interactive && <rect className="ss-sign-field-hit" x={x - 4} y={y - 4} width={w + 8} height={h + 8} />}
        <rect className="ss-sign-field-box" x={x} y={y} width={w} height={h} rx={2} />
        {f.type === 'signature' && adopted?.image && <image href={adopted.image} x={x} y={y} width={w} height={h} preserveAspectRatio="xMinYMid meet" />}
        {f.type === 'signature' && adopted?.typed && <text className={`ss-sign-field-value ss-sign-font-${adopted.style}`} x={x + 2} y={y + h * 0.72} fontSize={Math.min(h * 0.7, 22)} textLength={undefined}>{adopted.typed}</text>}
        {f.type === 'checkbox' && values[f.id] === 'true' && <path className="ss-sign-field-tick" d={`M ${x + w * 0.15} ${y + h * 0.5} L ${x + w * 0.4} ${y + h * 0.8} L ${x + w * 0.85} ${y + h * 0.15}`} />}
        {(f.type === 'text' || f.type === 'initials') && values[f.id] && <text className="ss-sign-field-value" x={x + 2} y={y + h / 2 + size * 0.35} fontSize={size}>{values[f.id]}</text>}
        {!done && f.type !== 'checkbox' && <text className="ss-sign-field-hint" x={x + 3} y={y + h / 2 + size * 0.35} fontSize={size}>{label}</text>}
      </g>
    );
  });

  if (pdfError) return <Card className="ss-sign-card"><Result status="warning" title={say(pdfError, t)} extra={<Button size="large" type="primary" onClick={() => void refetch()}>{t.tryAgain}</Button>} /></Card>;
  return (
    <>
      <div className="ss-sign-doc-head">
        <div className="ss-sign-doc-title">{state.packet && <Typography.Text strong>{t.packet(state.packet.position, state.packet.of)}</Typography.Text>}<Typography.Title level={4} className="ss-tight">{state.title}</Typography.Title><Typography.Text type="secondary">{t.readAndSign}</Typography.Text></div>
        {!words && <div className="ss-sign-zoom">
          <Button icon={<MinusOutlined />} aria-label={t.zoomOut} disabled={zoom <= 1} onClick={() => setZoom((z) => (z === 2 ? 1.5 : 1))} />
          <Button icon={<PlusOutlined />} aria-label={t.zoomIn} disabled={zoom >= 2} onClick={() => setZoom((z) => (z === 1 ? 1.5 : 2))} />
        </div>}
      </div>
      {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" role="alert" closable={{ onClose: () => setProblem(null) }} />}
      {state.document_language && written !== t.lang && !called && <Alert type="info" showIcon title={t.otherLanguage} className="ss-gap-bottom ss-notice-action" action={canCall ? <Button loading={asking === 'call'} onClick={() => void ask('call')}>{t.callInMine}</Button> : undefined} />}
      {called && <Alert type="success" showIcon title={t.callAsked(state.agency.name)} className="ss-gap-bottom" role="status" />}
      <div className="ss-sign-tools">
        {state.reading && <ReadAloud language={written} start={t.readAloud} stop={t.stopReading} text={state.reading} />}
        {state.words && !wide && <Button size="large" onClick={() => setView(words ? 'page' : 'text')}>{words ? t.viewPage : t.viewText}</Button>}
      </div>
      <div className="ss-sign-doc">
        {words ? <DocumentWords title={state.title ?? ''} words={words} fields={fields} values={values} adopted={adopted} focus={focus} onOpen={open} t={t} />
          : pdf ? <PdfPages data={pdf} overlay={overlay} zoom={zoom} pageLabel={t.pageOf} /> : <div className="ss-center-block"><Spin /></div>}
      </div>
      <div className="ss-sign-after">
        {canCall && !called && <Button size="large" loading={asking === 'call'} onClick={() => void ask('call')}>{t.callMe}</Button>}
        {state.signer.kind !== 'staff' && <Button size="large" loading={asking === 'paper'} onClick={() => void ask('paper')}>{t.consentPaper}</Button>}
        <Button size="large" type="text" danger onClick={() => { setReason(''); setDeclining(true); }}>{t.decline}</Button>
      </div>
      <div className="ss-sign-bar" role="region" aria-label={t.readAndSign}>
        <div className="ss-sign-bar-inner">
          <Typography.Text className="ss-sign-progress" aria-live="polite">{doneCount === todo.length && <CheckCircleFilled className="ss-sign-ok" />} {t.required(doneCount, todo.length)}</Typography.Text>
          {adopted && <Button size="large" icon={<EditOutlined />} onClick={() => setAdoptOpen(true)} aria-label={`${t.change}: ${t.adoptTitle}`} />}
          {nextField
            ? <Button type="primary" size="large" className="ss-sign-bar-main" disabled={!pdf} onClick={() => goTo(nextField, true)}>{doneCount === 0 ? t.start : t.next}</Button>
            : <Button type="primary" size="large" className="ss-sign-bar-main" loading={busy} disabled={!pdf} onClick={() => void finish()}>{t.finish}</Button>}
        </div>
        {!nextField && <Typography.Text type="secondary" className="ss-sign-bar-help">{t.finishHelp}</Typography.Text>}
      </div>
      <AdoptSignature open={adoptOpen} t={t} current={adopted} onClose={() => setAdoptOpen(false)} onUse={(value) => { setAdopted(value); setAdoptOpen(false); setProblem(null); }} />
      <Modal open={Boolean(editing)} title={editing?.label || (editing?.type === 'initials' ? t.initialsTitle : t.textTitle)} onCancel={() => setEditing(null)} destroyOnHidden className="ss-sign-modal"
        footer={<div className="ss-sign-modal-foot"><Button size="large" onClick={() => setEditing(null)}>{t.cancel}</Button><Button size="large" type="primary" onClick={() => { if (editing) setValues((v) => ({ ...v, [editing.id]: draft.trim() })); setEditing(null); }}>{t.save}</Button></div>}>
        {editing?.type === 'initials'
          ? <Input size="large" autoFocus maxLength={6} value={draft} aria-label={t.initialsTitle} autoComplete="off" onChange={(e) => setDraft(e.target.value.toUpperCase())} />
          : <Input.TextArea size="large" autoFocus maxLength={500} autoSize={{ minRows: 2, maxRows: 5 }} value={draft} aria-label={editing?.label || t.textTitle} onChange={(e) => setDraft(e.target.value)} />}
      </Modal>
      <Modal open={declining} title={t.declineTitle} onCancel={() => setDeclining(false)} destroyOnHidden className="ss-sign-modal"
        footer={<div className="ss-sign-modal-foot"><Button size="large" onClick={() => setDeclining(false)}>{t.cancel}</Button><Button size="large" danger type="primary" disabled={!reason.trim()} loading={busy} onClick={() => void decline()}>{t.declineConfirm}</Button></div>}>
        <Typography.Paragraph>{t.declineHelp}</Typography.Paragraph>
        <Input.TextArea size="large" autoFocus maxLength={1000} autoSize={{ minRows: 3, maxRows: 6 }} value={reason} aria-label={t.declineReason} placeholder={t.declineReason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </>
  );
}

/** The words of the document laid out for a phone, with each question as a list of answers to tap. */
function DocumentWords({ title, words, fields, values, adopted, focus, onOpen, t }: { title: string; words: Words; fields: SignField[]; values: Record<string, string>; adopted: Adopted | null; focus: string | null; onOpen: (f: SignField) => void; t: Strings }) {
  const inQuestions = new Set(words.questions.map((q) => q.text));
  const others = fields.filter((f) => f.type !== 'date' && !(f.choice && inQuestions.has(f.choice)));
  return (
    <article className="ss-sign-words">
      <h2>{title}</h2>
      <FormText text={words.body} />
      {words.questions.map((q) => {
        const boxes = fields.filter((f) => f.choice === q.text);
        return (
          <fieldset key={q.text} data-field={boxes[0]?.id} className={boxes.some((f) => f.id === focus) ? 'is-focus' : undefined}>
            <legend>{q.text}</legend>
            <Radio.Group value={boxes.find((f) => values[f.id] === 'true')?.id} onChange={(e) => { const f = boxes.find((b) => b.id === e.target.value); if (f) onOpen(f); }}>
              {boxes.map((f) => <Radio key={f.id} value={f.id}>{f.label}</Radio>)}
            </Radio.Group>
          </fieldset>
        );
      })}
      {words.closing && <FormText text={words.closing} />}
      {others.map((f) => (
        <div key={f.id} data-field={f.id} className={`ss-sign-words-field ${focus === f.id ? 'is-focus' : ''}`}>
          {f.type === 'checkbox' ? <Checkbox checked={values[f.id] === 'true'} onChange={() => onOpen(f)}>{f.label || t.tickHere}</Checkbox> : (
            <button type="button" className={(f.type === 'signature' ? adopted : values[f.id]) ? 'is-done' : undefined} onClick={() => onOpen(f)}>
              {f.type === 'signature' && adopted?.image ? <img src={adopted.image} alt={t.signHere} />
                : f.type === 'signature' && adopted?.typed ? <span className={`ss-sign-font-${adopted.style}`}>{adopted.typed}</span>
                  : f.type !== 'signature' && values[f.id] ? values[f.id] : f.label || DEFAULT_LABEL(t, f.type)}
            </button>
          )}
        </div>
      ))}
      {fields.some((f) => f.type === 'date') && <p className="ss-sign-words-date">{t.dateAuto}</p>}
    </article>
  );
}

/** Carried from one document of a set to the next, so nobody chooses their language or takes the device twice. */
interface Carried { lang?: Lang; handed?: boolean; /** Where in the member website to go back to. */ back?: string }

export function PublicSignPage() {
  const { token = '' } = useParams();
  return <SignSession key={token} token={token} />;
}

function SignSession({ token }: { token: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const carried = (location.state ?? {}) as Carried;
  const client = useQueryClient();
  const [chosen, setChosen] = useState<Lang | null>(carried.lang ?? null);
  const { data, error, isLoading, refetch, isFetching } = useQuery({ queryKey: ['public-sign', token], queryFn: () => call<PublicState>(token, '', chosen ?? 'en'), retry: false, refetchOnWindowFocus: false });
  const [handed, setHanded] = useState(carried.handed === true);
  const [finished, setFinished] = useState<{ completed: boolean; next: string | null; inPerson: boolean; staff: boolean; agency: PublicState['agency'] } | null>(null);
  const [declined, setDeclined] = useState<{ next: string | null } | null>(null);
  const [onScreen, setOnScreen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const lang: Lang = chosen ?? (data?.signer.language === 'es' ? 'es' : 'en');
  const t = STRINGS[lang];
  useEffect(() => { document.title = data?.agency.name ? `${data.agency.name}` : 'SupportSync'; }, [data?.agency.name]);
  const reload = () => { void client.invalidateQueries({ queryKey: ['public-sign', token] }); };
  const frame = (children: ReactNode, wide = false, agency = data?.agency ?? finished?.agency) => (
    <ConfigProvider theme={buildTheme(agency?.color ?? undefined, false, false)}>
      <Frame agency={agency} lang={lang} setLang={setChosen} t={t} wide={wide}>{children}</Frame>
    </ConfigProvider>
  );
  const download = async () => {
    setDownloading(true); setProblem(null);
    try { saveBytes(await bytes(token, '/copy', lang), 'application/pdf', t.copyName((data?.title ?? t.documentWord).replace(/[\\/:*?"<>|]/g, '').slice(0, 80))); }
    catch (e) { setProblem(say(e, t)); } finally { setDownloading(false); }
  };

  const openNext = (next: string) => { void navigate(location.pathname.replace(/[^/]+$/, encodeURIComponent(next)), { replace: true, state: { lang, handed: true, back: carried.back } satisfies Carried }); };
  // Opened from the member website: every end of the way leads back to it.
  const back = location.pathname.startsWith('/my/') ? <Button key="back" size="large" block onClick={() => void navigate(carried.back ?? '/my')}>{t.backToApp}</Button> : null;
  const nextButton = (next: string) => <Button type="primary" size="large" block onClick={() => openNext(next)}>{t.nextDocument}</Button>;
  if (declined) return frame(<Card className="ss-sign-card"><Result status="info" title={t.declinedTitle} subTitle={declined.next ? t.moreToSign : t.declinedText} extra={declined.next ? nextButton(declined.next) : back} /></Card>);
  if (finished?.next) return frame(<Card className="ss-sign-card"><Result status="success" title={t.signedOne} subTitle={t.moreToSign} extra={nextButton(finished.next)} /></Card>);
  // On a staff device, or for staff signing from their own sign-in, the link stops working once they sign, so this screen is kept locally.
  if (finished && (finished.inPerson || finished.staff)) {
    return frame(
      <Card className="ss-sign-card">
        {finished.inPerson
          ? <Result status="success" title={t.doneTitle} subTitle={<><strong>{t.handBack}</strong><br />{t.handBackHelp}</>} extra={<Button size="large" href="/documents/signing">{t.staffBack}</Button>} />
          : <Result status="success" title={t.doneTitle} extra={<Button size="large" type="primary" href="/documents/signing">{t.backInbox}</Button>} />}
      </Card>,
    );
  }
  if (isLoading) return frame(<div className="ss-center-screen"><Spin size="large" description={t.loading} /></div>);
  if (error || !data) {
    const notFound = error instanceof PublicError && error.status === 404;
    return frame(<Card className="ss-sign-card"><Result status="warning" title={notFound ? t.problemTitle.not_found : t.offline} subTitle={notFound ? t.problemText.not_found : undefined} extra={notFound ? undefined : <Button size="large" type="primary" loading={isFetching} onClick={() => void refetch()}>{t.tryAgain}</Button>} /></Card>);
  }
  if (data.step === 'problem') {
    const key = data.problem ?? 'not_found';
    return frame(<Card className="ss-sign-card"><Result status={key === 'not_your_turn' ? 'info' : 'warning'} title={t.problemTitle[key] ?? t.problemTitle.not_found} subTitle={<>{t.problemText[key] ?? data.message}<br />{t.callUs(data.agency.name, data.agency.phone)}</>} extra={back} /></Card>);
  }
  if (data.step === 'done') {
    return frame(
      <Card className="ss-sign-card">
        <Result status="success" title={t.doneTitle} subTitle={data.completed ? t.doneComplete : t.doneWaiting}
          extra={data.can_download && !data.in_person ? <Button type="primary" size="large" block icon={<DownloadOutlined />} loading={downloading} onClick={() => void download()}>{t.download}</Button> : undefined} />
        {back}
        {problem && <Alert type="error" showIcon title={problem} role="alert" />}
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
    return frame(<Card className="ss-sign-card"><Result status="info" title={t.paperAskedTitle} subTitle={<>{t.paperAskedText(data.agency.name)}<br />{t.callUs(data.agency.name, data.agency.phone)}</>} extra={<Button size="large" block onClick={() => setOnScreen(true)}>{t.signHereInstead}</Button>} />{back}</Card>);
  }
  const askedPaper = () => { setOnScreen(false); reload(); };
  if (data.step === 'consent') return frame(<Consent token={token} state={data} t={t} onDone={reload} onPaper={askedPaper} />);
  if (data.step === 'staff_explain') {
    return frame(<Card className="ss-sign-card"><Result status="info" title={t.staffExplainTitle} subTitle={<>{t.staffExplainText(data.agency.name)}<br />{t.callUs(data.agency.name, data.agency.phone)}</>} extra={<Button size="large" block loading={isFetching} onClick={reload}>{t.checkAgain}</Button>} /></Card>);
  }
  if (data.step === 'explain' && data.explanation) return frame(<Explain token={token} state={data} t={t} onDone={reload} />);
  return frame(
    <SignStep token={token} state={data} t={t} onPaper={askedPaper} onDeclined={(next) => setDeclined({ next })}
      onFinished={(result) => { setFinished({ completed: result.completed, next: result.next ?? null, inPerson: data.in_person, staff: data.signer.kind === 'staff', agency: data.agency }); if (!result.next && !data.in_person && data.signer.kind !== 'staff') reload(); }} />,
    true,
  );
}
